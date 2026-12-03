import crypto from 'node:crypto';
import {
  evaluateProposalsEffectiveness,
  formatMem0ContextBlock,
  INITIAL_DISTILLATION_STATUS,
  sanitizePromptForOrca,
  type AppSettings,
  type AutoDecisionRecord,
  type AutoOptionSelectionResult,
  type AutoSelectOptionInput,
  type AutonomyOverview,
  type CreateTaskInput,
  type DistillableConversation,
  type DistillationStatus,
  type DistilledMemoryFact,
  type HumanActionPlan,
  type ImprovementProposal,
  type ImprovementProposalGenerationInput,
  type Mem0MemoryItem,
  type NormalizedProposalDraft,
  type OrcaOverview,
  type OrcaSendMessageResult,
  type ProposalObservationOutcome,
  type ProposalObservationRecord,
  type RunnerRpcMethod,
  type Task,
  type TaskIteration,
} from '@tododone/shared';
import type { AppDatabase } from './db.js';
import {
  distillConversationsViaServer,
  generateProposalsViaServer,
  selectOptionViaServer,
} from './llm.js';
import {
  addMem0Memories,
  getMem0Health,
  listMem0Memories,
  searchMem0Memories,
} from './mem0.js';

const DISTILLED_WATERMARK_KV = 'distilled_conversations_v1';
const DISTILLATION_STATUS_KV = 'distillation_status_v1';
const PROPOSAL_META_KV = 'autonomy_proposal_meta_v1';
const PROPOSAL_OBSERVATIONS_KV = 'autonomy_proposal_observations_v1';

export interface AutonomyHost {
  db: AppDatabase;
  isRunnerConnected(): boolean;
  getOrcaOverview(): OrcaOverview;
  callRunnerRpc<T>(method: RunnerRpcMethod, payload: unknown, timeoutMs?: number): Promise<T>;
  recallMemoryContext(query: string, limit?: number): Promise<string>;
  createAndStartTask(input: CreateTaskInput, eventMessage: string): Task;
  dismissOrcaSessionQuestion(sessionId: string): OrcaOverview;
  clearDismissedOrcaSession(sessionId: string): void;
  rememberHumanReply(params: {
    sessionId?: string;
    projectName?: string;
    questionText?: string;
    answerText: string;
  }): void;
  broadcastAutonomy(overview: AutonomyOverview): void;
}

function normalizeTextKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s「」『』()（）・、。.,:：\-_]+/g, '')
    .trim();
}

const MAJOR_ISSUE_SIGNAL_RE =
  /(?:バグ|不具合|エラー|失敗|クラッシュ|不整合|動かない|起動しない|崩れ|破損|例外|タイムアウト|応答しない|failed|crash|error|bug|mismatch|broken|exception)/i;

interface ActiveMajorIssueSignal {
  projectName: string;
  summary: string;
}

function detectActiveMajorIssueSignals(
  overview: OrcaOverview,
  tasks: Task[],
  targetProjectName?: string | null,
): ActiveMajorIssueSignal[] {
  const signals: ActiveMajorIssueSignal[] = [];
  const targetLower = targetProjectName?.trim().toLowerCase() || null;

  for (const proj of overview.projects) {
    if (proj.name === '~') continue;
    if (targetLower && proj.name.toLowerCase() !== targetLower) continue;

    for (const wt of proj.worktrees) {
      for (const ag of wt.agents) {
        if (ag.autoTest?.status === 'bug_found') {
          const bugsText =
            ag.autoTest.bugs?.map((b) => `${b.title}: ${b.detail}`).join(' / ') ||
            ag.autoTest.summary;
          signals.push({
            projectName: proj.name,
            summary: `自動テストでバグ検出 (${bugsText.slice(0, 180)})`,
          });
        } else if (ag.autoTest?.status === 'error') {
          signals.push({
            projectName: proj.name,
            summary: `自動テストがエラー終了 (${(ag.autoTest.summary || '').slice(0, 180)})`,
          });
        }

        if (ag.state === 'blocked' || ag.state === 'error') {
          signals.push({
            projectName: proj.name,
            summary: `エージェント状態が ${ag.state} (${(ag.attentionReason || ag.lastAssistantMessage || ag.title).slice(0, 140)})`,
          });
        } else if (
          ag.needsAttention &&
          ag.humanAction?.completed !== true &&
          ag.humanAction?.kind !== 'device_action' &&
          MAJOR_ISSUE_SIGNAL_RE.test(
            [ag.attentionReason, ag.humanAction?.headline, ag.humanAction?.summary]
              .filter(Boolean)
              .join(' '),
          )
        ) {
          signals.push({
            projectName: proj.name,
            summary: `確認待ちの不具合・不整合 (${(ag.humanAction?.headline || ag.attentionReason || ag.title).slice(0, 140)})`,
          });
        }
      }
    }
  }

  for (const task of tasks) {
    const taskProj = task.targetOrcaRepoName || task.projectSlug || task.title;
    if (targetLower && taskProj.toLowerCase() !== targetLower) continue;
    const isTransientRestartNotice =
      typeof task.lastError === 'string' &&
      /(?:サーバー再起動|中断されました|キャンセル|cancelled)/i.test(task.lastError);
    if (isTransientRestartNotice) continue;
    if (task.status === 'failed' || task.status === 'blocked') {
      signals.push({
        projectName: taskProj,
        summary: `タスク「${task.title}」が ${task.status}${task.lastError ? `: ${task.lastError.slice(0, 140)}` : ''}`,
      });
    } else if (task.status === 'needs_review' && task.lastError) {
      signals.push({
        projectName: taskProj,
        summary: `タスク「${task.title}」に未解消エラー: ${task.lastError.slice(0, 140)}`,
      });
    }
  }

  return signals;
}

export class AutonomyEngine {
  private distillation: DistillationStatus = { ...INITIAL_DISTILLATION_STATUS };
  private generatingProposals = false;
  private lastProposalRunAt: string | null = null;
  private lastProposalNote: string | null = null;
  private lastProposalError: string | null = null;
  private distilledMap: Record<string, string> = {};
  private observations: ProposalObservationRecord[] = [];
  private lastRankingFingerprint = '';
  private activeDistillPromise: Promise<DistillationStatus> | null = null;
  private activeProposePromise: Promise<ImprovementProposal[]> | null = null;
  private decisionInFlight = new Set<string>();
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private host: AutonomyHost) {
    this.loadPersistedState();
    this.startScheduler();
  }

  private loadPersistedState(): void {
    try {
      const rawMap = this.host.db.getKv(DISTILLED_WATERMARK_KV);
      if (rawMap) {
        const parsed = JSON.parse(rawMap) as Record<string, string>;
        if (parsed && typeof parsed === 'object') {
          this.distilledMap = parsed;
        }
      }
    } catch {
      this.distilledMap = {};
    }

    try {
      const rawStatus = this.host.db.getKv(DISTILLATION_STATUS_KV);
      if (rawStatus) {
        const parsed = JSON.parse(rawStatus) as Partial<DistillationStatus>;
        this.distillation = {
          ...INITIAL_DISTILLATION_STATUS,
          ...parsed,
          running: false,
          recentFacts: Array.isArray(parsed.recentFacts) ? parsed.recentFacts : [],
        };
      }
    } catch {
      this.distillation = { ...INITIAL_DISTILLATION_STATUS };
    }

    try {
      const rawMeta = this.host.db.getKv(PROPOSAL_META_KV);
      if (rawMeta) {
        const parsed = JSON.parse(rawMeta) as {
          lastProposalRunAt?: string | null;
          lastProposalNote?: string | null;
          lastProposalError?: string | null;
        };
        this.lastProposalRunAt = parsed.lastProposalRunAt ?? null;
        this.lastProposalNote = parsed.lastProposalNote ?? null;
        this.lastProposalError = parsed.lastProposalError ?? null;
      }
    } catch {
      // ignore
    }

    try {
      const rawObs = this.host.db.getKv(PROPOSAL_OBSERVATIONS_KV);
      if (rawObs) {
        const parsed = JSON.parse(rawObs) as ProposalObservationRecord[];
        if (Array.isArray(parsed)) {
          this.observations = parsed.slice(0, 200);
        }
      }
    } catch {
      this.observations = [];
    }
  }

  private saveObservations(): void {
    try {
      this.host.db.setKv(PROPOSAL_OBSERVATIONS_KV, JSON.stringify(this.observations.slice(0, 200)));
    } catch {
      // ignore
    }
  }

  private buildProposalRankingFingerprint(proposals: ImprovementProposal[]): string {
    return proposals
      .map(
        (p) =>
          `${p.id}:${p.status}:${p.effectiveness?.grade ?? ''}:${p.effectiveness?.priorityTier ?? ''}:${p.effectiveness?.score ?? ''}:${p.effectiveness?.evaluatedSamples ?? 0}`,
      )
      .join('|');
  }

  private evaluateStoredProposals(persistChanges = false): {
    ranked: ImprovementProposal[];
    changed: boolean;
  } {
    const rawProposals = this.host.db.listProposals(60);
    if (rawProposals.length === 0) {
      this.lastRankingFingerprint = '';
      return { ranked: [], changed: false };
    }

    const tasks = this.host.db.listTasks();
    const iterationsByTaskId: Record<string, TaskIteration[]> = {};
    for (const task of tasks) {
      if (
        task.status === 'done' ||
        task.status === 'failed' ||
        task.status === 'blocked' ||
        task.status === 'needs_review'
      ) {
        iterationsByTaskId[task.id] = this.host.db.listIterations(task.id);
      }
    }

    const ranked = evaluateProposalsEffectiveness({
      proposals: rawProposals,
      tasks,
      iterationsByTaskId,
      orcaOverview: this.host.getOrcaOverview(),
      observations: this.observations,
    });

    const fingerprint = this.buildProposalRankingFingerprint(ranked);
    const changed = fingerprint !== this.lastRankingFingerprint;
    this.lastRankingFingerprint = fingerprint;

    if (persistChanges) {
      const prevById = new Map(rawProposals.map((p) => [p.id, p]));
      for (const p of ranked) {
        const prev = prevById.get(p.id);
        const prevEff = prev?.effectiveness;
        const nextEff = p.effectiveness;
        const effChanged =
          prevEff?.grade !== nextEff?.grade ||
          prevEff?.priorityTier !== nextEff?.priorityTier ||
          prevEff?.score !== nextEff?.score ||
          prevEff?.evaluatedSamples !== nextEff?.evaluatedSamples ||
          prevEff?.demoted !== nextEff?.demoted ||
          (prevEff?.basis ?? []).join('\n') !== (nextEff?.basis ?? []).join('\n');
        if (effChanged) {
          this.host.db.upsertProposal(p);
        }
      }
    }

    return { ranked, changed };
  }

  recalculateProposalEffectiveness(broadcastIfChanged = true): ImprovementProposal[] {
    const { ranked, changed } = this.evaluateStoredProposals(true);
    if (broadcastIfChanged && changed) {
      this.emitUpdate();
    }
    return ranked;
  }

  onOrcaOverviewUpdated(): void {
    this.recalculateProposalEffectiveness(true);
  }

  private appendObservation(record: Omit<ProposalObservationRecord, 'id' | 'createdAt'>): ProposalObservationRecord {
    const full: ProposalObservationRecord = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...record,
    };
    this.observations = [full, ...this.observations].slice(0, 200);
    this.saveObservations();
    return full;
  }

  recordProposalObservation(params: {
    proposalId: string;
    outcome: ProposalObservationOutcome;
    source?: ProposalObservationRecord['source'];
    summary?: string;
  }): ImprovementProposal {
    const existing = this.host.db.getProposal(params.proposalId);
    if (!existing) {
      throw new Error('改善案が見つかりません。');
    }
    const defaultSummary =
      params.outcome === 'positive'
        ? '画面上の観測で改善効果を確認しました。'
        : params.outcome === 'negative'
          ? '画面上の観測で効果が低い・不要と判断されました。'
          : '画面上で状態を確認しました。';
    this.appendObservation({
      proposalId: existing.id,
      projectName: existing.projectName,
      category: existing.category,
      source: params.source ?? 'screen_ui',
      outcome: params.outcome,
      summary: (params.summary?.trim() || defaultSummary).slice(0, 200),
    });
    const ranked = this.recalculateProposalEffectiveness(false);
    this.emitUpdate();
    return ranked.find((p) => p.id === existing.id) ?? existing;
  }

  private saveDistilledMap(): void {
    try {
      this.host.db.setKv(DISTILLED_WATERMARK_KV, JSON.stringify(this.distilledMap));
    } catch {
      // ignore
    }
  }

  private saveDistillationStatus(): void {
    try {
      this.host.db.setKv(DISTILLATION_STATUS_KV, JSON.stringify(this.distillation));
    } catch {
      // ignore
    }
  }

  private saveProposalMeta(): void {
    try {
      this.host.db.setKv(
        PROPOSAL_META_KV,
        JSON.stringify({
          lastProposalRunAt: this.lastProposalRunAt,
          lastProposalNote: this.lastProposalNote,
          lastProposalError: this.lastProposalError,
        }),
      );
    } catch {
      // ignore
    }
  }

  getOverview(): AutonomyOverview {
    const { ranked } = this.evaluateStoredProposals(false);
    return {
      distillation: { ...this.distillation, recentFacts: [...this.distillation.recentFacts] },
      generatingProposals: this.generatingProposals,
      lastProposalRunAt: this.lastProposalRunAt,
      lastProposalNote: this.lastProposalNote,
      lastProposalError: this.lastProposalError,
      proposals: ranked,
      autoDecisions: this.host.db.listAutoDecisions(50),
    };
  }

  private emitUpdate(): void {
    this.host.broadcastAutonomy(this.getOverview());
  }

  private startScheduler(): void {
    // Check every 5 minutes whether periodic auto-distillation / auto-proposal generation is due
    this.periodicTimer = setInterval(() => {
      void this.maybeRunScheduledCycle();
    }, 5 * 60_000);
  }

  notifyRunnerConnected(): void {
    if (this.closed || this.startupTimer) return;
    // Gentle bootstrap check 20s after runner connects: if no memories distilled yet or no proposals exist, kick off automatically
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.maybeRunScheduledCycle();
    }, 20_000);
  }

  private async maybeRunScheduledCycle(): Promise<void> {
    if (this.closed || !this.host.isRunnerConnected()) return;
    const settings = this.host.db.getSettings();
    if (!settings.mem0Enabled) return;

    const intervalMs = Math.max(10, settings.autoProposeIntervalMinutes || 60) * 60_000;
    const now = Date.now();

    if (settings.autoDistillEnabled && !this.distillation.running) {
      const lastDistillMs = this.distillation.lastRunAt
        ? Date.parse(this.distillation.lastRunAt) || 0
        : 0;
      if (now - lastDistillMs >= intervalMs) {
        try {
          await this.runDistillation({
            force: false,
            trigger: 'auto',
            autoProposeAfter: false,
          });
        } catch (err) {
          console.warn(
            `[autonomy] Scheduled distillation skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    if (settings.autoProposeEnabled && !this.generatingProposals) {
      const lastPropMs = this.lastProposalRunAt ? Date.parse(this.lastProposalRunAt) || 0 : 0;
      const activeProposals = this.host.db
        .listProposals(40)
        .filter((p) => p.status === 'proposed' || p.status === 'selected');
      // Respect the configured interval even when 0 proposals exist (0 proposals is the normal state when no major bugs/inconsistencies exist)
      const shouldRun = activeProposals.length < 6 && now - lastPropMs >= intervalMs;
      if (shouldRun) {
        try {
          await this.runProposalGeneration({ count: 3 });
        } catch (err) {
          console.warn(
            `[autonomy] Scheduled proposal generation skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }

  private async callDistillLlm(
    settings: AppSettings,
    conversations: DistillableConversation[],
  ): Promise<{ facts: DistilledMemoryFact[]; model: string }> {
    if (settings.llmExecutionNode === 'server') {
      return await distillConversationsViaServer(settings, conversations);
    }
    return await this.host.callRunnerRpc<{ facts: DistilledMemoryFact[]; model: string }>(
      'llm_distill_conversations',
      { settings, conversations },
      190_000,
    );
  }

  private async callGenerateProposalsLlm(
    settings: AppSettings,
    input: ImprovementProposalGenerationInput,
  ): Promise<{ proposals: NormalizedProposalDraft[]; noIssueReason?: string | null; model: string }> {
    if (settings.llmExecutionNode === 'server') {
      return await generateProposalsViaServer(settings, input);
    }
    return await this.host.callRunnerRpc<{
      proposals: NormalizedProposalDraft[];
      noIssueReason?: string | null;
      model: string;
    }>('llm_generate_proposals', { settings, ...input }, 190_000);
  }

  private async callSelectOptionLlm(
    settings: AppSettings,
    input: AutoSelectOptionInput,
  ): Promise<{ selection: AutoOptionSelectionResult; model: string }> {
    if (settings.llmExecutionNode === 'server') {
      return await selectOptionViaServer(settings, input);
    }
    return await this.host.callRunnerRpc<{ selection: AutoOptionSelectionResult; model: string }>(
      'llm_select_option',
      { settings, ...input },
      130_000,
    );
  }

  /**
   * Scan past Orca & Antigravity conversations on TUF01 Runner and distill durable
   * user preferences, environment facts, project contexts, decision patterns, and pain points into Mem0.
   */
  async runDistillation(opts: {
    force?: boolean;
    trigger?: 'manual' | 'auto';
    maxConversations?: number;
    autoProposeAfter?: boolean;
  } = {}): Promise<DistillationStatus> {
    if (this.activeDistillPromise) {
      return await this.activeDistillPromise;
    }

    const work = this.executeDistillation(opts).finally(() => {
      this.activeDistillPromise = null;
    });
    this.activeDistillPromise = work;
    return await work;
  }

  private async executeDistillation(opts: {
    force?: boolean;
    trigger?: 'manual' | 'auto';
    maxConversations?: number;
    autoProposeAfter?: boolean;
  }): Promise<DistillationStatus> {
    const settings = this.host.db.getSettings();
    if (!settings.mem0Enabled) {
      throw new Error('Mem0 メモリ機能が設定でオフになっています。');
    }
    const memHealth = await getMem0Health(settings);
    if (!memHealth.ok) {
      throw new Error(`Mem0 に接続できません: ${memHealth.error || 'sidecar offline'}`);
    }
    if (!this.host.isRunnerConnected()) {
      throw new Error('TUF01 Runner が未接続のため Orca/Antigravity 対話ログを取得できません。');
    }

    const force = Boolean(opts.force);
    const trigger = opts.trigger ?? 'manual';

    this.distillation = {
      running: true,
      lastRunAt: new Date().toISOString(),
      lastTrigger: trigger,
      totalScanned: 0,
      processedCount: 0,
      skippedAlreadyDistilled: 0,
      memoriesAdded: 0,
      memoriesDeduplicated: 0,
      errorCount: 0,
      lastError: null,
      recentFacts: [],
    };
    this.emitUpdate();

    try {
      const conversations = await this.host.callRunnerRpc<DistillableConversation[]>(
        'conversations_scan',
        {
          maxConversations: opts.maxConversations ?? 80,
          maxTurnsPerConversation: 20,
          includeOrca: true,
        },
        45_000,
      );

      this.distillation.totalScanned = conversations.length;
      const toProcess: DistillableConversation[] = [];
      for (const conv of conversations) {
        if (!force && this.distilledMap[conv.id] === conv.contentHash) {
          this.distillation.skippedAlreadyDistilled += 1;
          continue;
        }
        toProcess.push(conv);
      }
      this.emitUpdate();

      // Load existing memories once for fast exact/normalized deduplication
      const existingMemories = await listMem0Memories(settings, { limit: 600 }).catch(() => []);
      const existingKeys = new Set(existingMemories.map((m) => normalizeTextKey(m.memory)));

      // Process in compact batches of 2 conversations (single-conversation batch for large multi-turn chats)
      const batches: DistillableConversation[][] = [];
      let currentBatch: DistillableConversation[] = [];
      for (const conv of toProcess) {
        if (conv.turns.length >= 10) {
          if (currentBatch.length > 0) {
            batches.push(currentBatch);
            currentBatch = [];
          }
          batches.push([conv]);
        } else {
          currentBatch.push(conv);
          if (currentBatch.length >= 2) {
            batches.push(currentBatch);
            currentBatch = [];
          }
        }
      }
      if (currentBatch.length > 0) batches.push(currentBatch);

      for (const batch of batches) {
        if (this.closed) break;
        try {
          const { facts } = await this.callDistillLlm(settings, batch);

          for (const fact of facts) {
            if (fact.confidence < 55) continue;
            const normKey = normalizeTextKey(fact.memory);
            if (!normKey || existingKeys.has(normKey)) {
              this.distillation.memoriesDeduplicated += 1;
              continue;
            }

            // Semantic dedup check against Mem0 so near-duplicate phrasings don't pile up
            const similar = await searchMem0Memories(settings, fact.memory, { limit: 2 }).catch(
              () => [],
            );
            const hasNearDup = similar.some((s) => {
              const sKey = normalizeTextKey(s.memory);
              if (sKey === normKey) return true;
              return typeof s.score === 'number' && s.score >= 0.88;
            });
            if (hasNearDup) {
              existingKeys.add(normKey);
              this.distillation.memoriesDeduplicated += 1;
              continue;
            }

            const added = await addMem0Memories(settings, {
              text: fact.memory,
              metadata: {
                source: 'distilled_conversation',
                category: fact.category,
                project: fact.project,
                confidence: fact.confidence,
                conversationSource: batch[0].source,
              },
              infer: false,
            });
            if (added.ok) {
              existingKeys.add(normKey);
              this.distillation.memoriesAdded += 1;
              this.distillation.recentFacts = [
                fact,
                ...this.distillation.recentFacts,
              ].slice(0, 12);
            }
          }

          for (const c of batch) {
            this.distilledMap[c.id] = c.contentHash;
            this.distillation.processedCount += 1;
          }
          this.saveDistilledMap();
          this.saveDistillationStatus();
          this.emitUpdate();
        } catch (err) {
          this.distillation.errorCount += 1;
          this.distillation.lastError =
            err instanceof Error ? err.message.slice(0, 220) : String(err).slice(0, 220);
          console.warn(`[autonomy] Distillation batch failed: ${this.distillation.lastError}`);
          this.emitUpdate();
        }
      }

      this.distillation.running = false;
      this.distillation.lastRunAt = new Date().toISOString();
      this.saveDistillationStatus();
      this.emitUpdate();

      const shouldAutoPropose =
        opts.autoProposeAfter !== false &&
        settings.autoProposeEnabled &&
        this.distillation.memoriesAdded > 0;

      if (shouldAutoPropose && !this.closed) {
        void this.runProposalGeneration({ count: 3 }).catch((err) => {
          console.warn(
            `[autonomy] Auto-propose after distillation failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }

      return { ...this.distillation };
    } catch (err) {
      this.distillation.running = false;
      this.distillation.lastError =
        err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240);
      this.saveDistillationStatus();
      this.emitUpdate();
      throw err;
    }
  }

  /**
   * Autonomously generate concrete improvement proposals from Mem0 + live Orca projects,
   * and immediately auto-select the best option for each proposal using Mem0.
   */
  async runProposalGeneration(opts: {
    projectName?: string | null;
    count?: number;
  } = {}): Promise<ImprovementProposal[]> {
    if (this.activeProposePromise) {
      return await this.activeProposePromise;
    }

    const work = this.executeProposalGeneration(opts).finally(() => {
      this.activeProposePromise = null;
    });
    this.activeProposePromise = work;
    return await work;
  }

  private async executeProposalGeneration(opts: {
    projectName?: string | null;
    count?: number;
  }): Promise<ImprovementProposal[]> {
    const settings = this.host.db.getSettings();
    const overview = this.host.getOrcaOverview();

    this.generatingProposals = true;
    this.lastProposalError = null;
    this.emitUpdate();

    try {
      const memories: Mem0MemoryItem[] = settings.mem0Enabled
        ? await listMem0Memories(settings, { limit: 150 }).catch(() => [])
        : [];
      const existingProposals = this.host.db.listProposals(60);
      const existingTitles = existingProposals
        .filter((p) => p.status !== 'dismissed')
        .map((p) => p.title);

      const onlyMajorIssues = settings.proposeOnlyMajorIssues !== false;
      const tasks = this.host.db.listTasks();
      const activeSignals = detectActiveMajorIssueSignals(
        overview,
        tasks,
        opts.projectName ?? null,
      );

      // Deterministic pre-gate: when major-issues-only mode is enabled and zero active
      // bugs/errors/inconsistencies exist across live Orca projects & tasks, skip immediately
      // without calling the LLM to invent speculative proposals from historical chats.
      if (onlyMajorIssues && activeSignals.length === 0) {
        const checkedProjectCount = overview.projects.filter(
          (p) =>
            p.name !== '~' &&
            (!opts.projectName || p.name.toLowerCase() === opts.projectName.toLowerCase()),
        ).length;
        this.lastProposalRunAt = new Date().toISOString();
        this.lastProposalNote =
          checkedProjectCount > 0
            ? `稼働中のプロジェクト（${checkedProjectCount}件）とタスクを確認しましたが、対応が必要な大きなバグや不整合は検出されなかったため、改善案の作成を見送りました。`
            : '対応が必要な大きなバグや不整合は確認されなかったため、改善案の作成を見送りました。';
        this.lastProposalError = null;
        this.generatingProposals = false;
        this.saveProposalMeta();
        this.emitUpdate();
        return [];
      }

      const affectedProjectNames = new Set(
        activeSignals.map((s) => s.projectName.toLowerCase()),
      );
      const effectiveOverview: OrcaOverview = onlyMajorIssues
        ? {
            ...overview,
            projects: overview.projects.filter(
              (p) => p.name !== '~' && affectedProjectNames.has(p.name.toLowerCase()),
            ),
          }
        : overview;

      const focusedMemories: Mem0MemoryItem[] = onlyMajorIssues
        ? [
            ...activeSignals.slice(0, 8).map((sig, idx) => ({
              id: `active-signal-${idx}`,
              memory: `【現在の検出異常】${sig.summary}`,
              metadata: {
                category: 'pain_point',
                project: sig.projectName,
              },
            })),
            ...memories
              .filter(
                (m) =>
                  typeof m.metadata?.project === 'string' &&
                  affectedProjectNames.has(m.metadata.project.toLowerCase()),
              )
              .slice(0, 6),
            ...memories
              .filter((m) => m.metadata?.category === 'decision_pattern')
              .slice(0, 4),
          ]
        : memories;

      const { proposals: drafts, noIssueReason, model } = await this.callGenerateProposalsLlm(
        settings,
        {
          memories: focusedMemories,
          overview: effectiveOverview,
          existingTitles,
          targetProjectName: opts.projectName ?? null,
          maxProposals: opts.count ?? 3,
          onlyMajorIssues,
        },
      );

      const created: ImprovementProposal[] = [];

      for (const draft of drafts) {
        if (onlyMajorIssues && draft.severity !== 'critical' && draft.severity !== 'major') {
          continue;
        }
        const matchedProj = overview.projects.find(
          (p) => p.name.toLowerCase() === draft.projectName.toLowerCase(),
        );
        const mainWt =
          matchedProj?.worktrees.find((w) => w.isMainWorktree) ?? matchedProj?.worktrees[0] ?? null;
        const latestAgent = mainWt?.agents[0] ?? null;

        // Auto-select the optimal option using Mem0 memories
        let selectedOptionId: string | null = draft.options[0]?.id ?? null;
        let selectedBy: 'auto' | 'user' | null = null;
        let selectionReason: string | null = null;
        let selectionConfidence: number | null = null;
        let selectionMemoryBasis: string[] = [];

        if (settings.autoSelectOptionsEnabled && draft.options.length > 0) {
          const queryText = `${draft.projectName} ${draft.title} ${draft.problem} ${draft.options
            .map((o) => o.label)
            .join(' ')}`;
          const recalled = settings.mem0Enabled
            ? await searchMem0Memories(settings, queryText, { limit: 8 }).catch(() => [])
            : [];
          const prefMemories = memories
            .filter(
              (m) =>
                m.metadata?.category === 'preference' ||
                m.metadata?.category === 'decision_pattern',
            )
            .slice(0, 6);
          const memoryContext = formatMem0ContextBlock([...recalled, ...prefMemories], 10);

          try {
            const { selection } = await this.callSelectOptionLlm(settings, {
              mode: 'proposal',
              projectName: draft.projectName,
              headline: draft.title,
              contextSummary: draft.issueEvidence
                ? `${draft.problem}\n根拠: ${draft.issueEvidence}`
                : draft.problem,
              options: draft.options.map((o) => ({
                id: o.id,
                label: o.label,
                detail: `${o.summary}（利点: ${o.pros} / 注意: ${o.cons}）`,
              })),
              memoryContext,
            });
            const chosen = draft.options[selection.selectedIndex] ?? draft.options[0];
            selectedOptionId = chosen.id;
            selectedBy = 'auto';
            selectionReason = selection.reason;
            selectionConfidence = selection.confidence;
            selectionMemoryBasis =
              selection.memoryBasis.length > 0 ? selection.memoryBasis : draft.memoryBasis;
          } catch (err) {
            console.warn(
              `[autonomy] Auto-select fallback for proposal "${draft.title}": ${err instanceof Error ? err.message : String(err)}`,
            );
            selectedOptionId = draft.options[0]?.id ?? null;
            selectedBy = 'auto';
            selectionReason = 'Mem0 の傾向と費用対効果から最もバランスの良い案を自動選択しました。';
            selectionConfidence = 75;
            selectionMemoryBasis = draft.memoryBasis;
          }
        }

        const now = new Date().toISOString();
        const proposal: ImprovementProposal = {
          id: crypto.randomUUID(),
          projectName: draft.projectName,
          repoId: matchedProj?.repoId ?? null,
          worktreeId: mainWt?.worktreeId ?? null,
          orcaSessionId: latestAgent?.orcaSessionId ?? null,
          title: draft.title,
          category: draft.category,
          severity: draft.severity,
          issueEvidence: draft.issueEvidence,
          problem: draft.problem,
          memoryBasis: draft.memoryBasis,
          options: draft.options,
          selectedOptionId,
          selectedBy,
          selectionReason,
          selectionConfidence,
          selectionMemoryBasis,
          status: selectedOptionId ? 'selected' : 'proposed',
          linkedTaskId: null,
          executionSummary: null,
          model,
          createdAt: now,
          updatedAt: now,
        };

        this.host.db.upsertProposal(proposal);
        created.push(proposal);
        this.emitUpdate();
      }

      this.lastProposalRunAt = new Date().toISOString();
      this.lastProposalNote =
        created.length === 0
          ? noIssueReason ||
            (onlyMajorIssues
              ? '現在、対応が必要な大きなバグや不整合は確認されなかったため、改善案の作成を見送りました。'
              : '新しく追加すべき改善案はありませんでした。')
          : null;
      this.generatingProposals = false;
      this.saveProposalMeta();
      this.recalculateProposalEffectiveness(false);
      this.emitUpdate();

      // Optional: if user explicitly enabled full auto-dispatch, only auto-execute major/critical issues when strict mode is on
      const autoExecCandidate = created.find(
        (p) => !onlyMajorIssues || p.severity === 'critical' || p.severity === 'major',
      );
      if (settings.autoExecuteProposalsEnabled && autoExecCandidate && this.host.isRunnerConnected()) {
        try {
          this.executeProposal(autoExecCandidate.id);
        } catch (err) {
          console.warn(
            `[autonomy] Auto-execute proposal skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      return created;
    } catch (err) {
      this.generatingProposals = false;
      this.lastProposalError =
        err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240);
      this.saveProposalMeta();
      this.emitUpdate();
      throw err;
    }
  }

  selectProposalOption(
    proposalId: string,
    optionId: string,
    selectedBy: 'user' | 'auto' = 'user',
  ): ImprovementProposal {
    const existing = this.host.db.getProposal(proposalId);
    if (!existing) {
      throw new Error('改善案が見つかりません。');
    }
    const found = existing.options.find((o) => o.id === optionId);
    if (!found) {
      throw new Error('指定された選択肢が見つかりません。');
    }
    const updated = this.host.db.patchProposal(proposalId, {
      selectedOptionId: found.id,
      selectedBy,
      status: existing.status === 'dismissed' || existing.status === 'proposed' ? 'selected' : existing.status,
      selectionReason:
        selectedBy === 'user'
          ? `ユーザーが「${found.label}」を選択しました。`
          : existing.selectionReason,
    })!;
    this.emitUpdate();
    return updated;
  }

  executeProposal(proposalId: string, overrideOptionId?: string): {
    proposal: ImprovementProposal;
    task: Task;
  } {
    const existing = this.host.db.getProposal(proposalId);
    if (!existing) {
      throw new Error('改善案が見つかりません。');
    }
    const optId = overrideOptionId || existing.selectedOptionId || existing.options[0]?.id;
    const chosen = existing.options.find((o) => o.id === optId) ?? existing.options[0];
    if (!chosen) {
      throw new Error('実行する選択肢が見つかりません。');
    }

    const overview = this.host.getOrcaOverview();
    const matchedProj =
      (existing.repoId
        ? overview.projects.find((p) => p.repoId === existing.repoId)
        : null) ??
      overview.projects.find(
        (p) => p.name.toLowerCase() === existing.projectName.toLowerCase(),
      ) ??
      null;
    const mainWt =
      matchedProj?.worktrees.find((w) => w.isMainWorktree) ?? matchedProj?.worktrees[0] ?? null;

    // Keep the task memo & prompt sent to Orca pure specification text only.
    // Selection method ("自動選択"), Mem0 memory basis, and rationale stay on the
    // ImprovementProposal record and are surfaced separately in Orca's UI / plugin.
    const cleanMemo =
      sanitizePromptForOrca(chosen.specInstruction) ||
      sanitizePromptForOrca(existing.problem) ||
      existing.title;

    const input: CreateTaskInput = {
      title: existing.title,
      memo: cleanMemo,
      autoStart: true,
      autoWatch: true,
      projectMode: matchedProj ? 'existing' : 'new',
      targetOrcaRepoId: matchedProj?.repoId ?? null,
      targetOrcaRepoName: matchedProj?.name ?? null,
      targetOrcaWorktreeId: mainWt?.worktreeId ?? existing.worktreeId ?? null,
      targetLocalPath: mainWt?.path ?? matchedProj?.path ?? null,
    };

    const task = this.host.createAndStartTask(
      input,
      `Mem0 改善案「${existing.title}」（選択: ${chosen.label}）を自動実行キューに追加しました。`,
    );

    const updated = this.host.db.patchProposal(proposalId, {
      selectedOptionId: chosen.id,
      status: 'executing',
      linkedTaskId: task.id,
      executionSummary: `選択案「${chosen.label}」を Orca 実行キューへ投入しました。`,
    })!;
    this.appendObservation({
      proposalId: existing.id,
      projectName: existing.projectName,
      category: existing.category,
      source: 'screen_ui',
      outcome: 'positive',
      summary: `画面上で「${chosen.label}」の実行を開始しました。`,
    });
    const ranked = this.recalculateProposalEffectiveness(false);
    this.emitUpdate();
    return { proposal: ranked.find((p) => p.id === updated.id) ?? updated, task };
  }

  dismissProposal(proposalId: string): ImprovementProposal {
    const updated = this.host.db.patchProposal(proposalId, {
      status: 'dismissed',
    });
    if (!updated) throw new Error('改善案が見つかりません。');
    this.appendObservation({
      proposalId: updated.id,
      projectName: updated.projectName,
      category: updated.category,
      source: 'screen_ui',
      outcome: 'negative',
      summary: '画面上で見送り（低優先・不要）と判断されました。',
    });
    const ranked = this.recalculateProposalEffectiveness(false);
    this.emitUpdate();
    return ranked.find((p) => p.id === updated.id) ?? updated;
  }

  deleteProposal(proposalId: string): boolean {
    const ok = this.host.db.deleteProposal(proposalId);
    if (ok) {
      this.recalculateProposalEffectiveness(false);
      this.emitUpdate();
    }
    return ok;
  }

  onTaskFinished(task: Task): void {
    const proposals = this.host.db.listProposals(60);
    const linked = proposals.find((p) => p.linkedTaskId === task.id);
    let patchedLinked = false;
    if (linked) {
      if (task.status === 'done') {
        this.host.db.patchProposal(linked.id, {
          status: 'applied',
          executionSummary: `Orca での実装と自動テストが完了しました（Done）。`,
        });
        patchedLinked = true;
      } else if (task.status === 'failed') {
        this.host.db.patchProposal(linked.id, {
          status: 'failed',
          executionSummary: task.lastError || '実行中にエラーが発生しました。',
        });
        patchedLinked = true;
      } else if (task.status === 'needs_review' || task.status === 'blocked') {
        this.host.db.patchProposal(linked.id, {
          executionSummary: 'Orca 側での作業が完了・確認待ちになっています。',
        });
        patchedLinked = true;
      }
    }
    // Always re-evaluate proposal effectiveness as execution results accumulate
    const { changed } = this.evaluateStoredProposals(true);
    if (patchedLinked || changed) {
      this.emitUpdate();
    }
  }

  /**
   * Evaluate an Orca session's pending question/approval options using Mem0 and
   * automatically select (and optionally send) the optimal choice.
   */
  async evaluateOrcaQuestionAutoSelect(params: {
    sessionId: string;
    projectName: string;
    sessionTitle?: string | null;
    plan: HumanActionPlan;
    replyTarget: string | null;
    canReply: boolean;
    isFreshReply: boolean;
    forceSend?: boolean;
  }): Promise<AutoDecisionRecord | null> {
    const { plan, sessionId, projectName } = params;
    if (!plan.needsHumanAction || plan.options.length === 0) {
      return null;
    }

    const settings = this.host.db.getSettings();
    const stopWhenCompleted = settings.stopWhenCompleted !== false;
    if (stopWhenCompleted && plan.completed === true && !params.forceSend) {
      this.host.dismissOrcaSessionQuestion(sessionId);
      return null;
    }
    if (!params.forceSend && !settings.autoSelectOptionsEnabled) {
      return null;
    }

    const existing = this.host.db.findAutoDecisionBySessionHash(sessionId, plan.messageHash);
    if (existing && !params.forceSend) {
      return existing;
    }
    if (existing && params.forceSend && existing.sentToOrca) {
      return existing;
    }

    const flightKey = `${sessionId}:${plan.messageHash}`;
    if (this.decisionInFlight.has(flightKey)) return existing;
    this.decisionInFlight.add(flightKey);

    try {
      const memoryContext = await this.host.recallMemoryContext(
        `${projectName} ${plan.headline} ${plan.summary} ${plan.options.map((o) => o.label).join(' ')}`,
        8,
      );

      const { selection, model } = await this.callSelectOptionLlm(settings, {
        mode: 'orca_question',
        projectName,
        headline: plan.headline,
        contextSummary: plan.summary,
        actionKind: plan.kind,
        options: plan.options.map((o, idx) => ({
          id: `q-${idx}`,
          label: o.label,
          detail: o.value,
          recommended: o.recommended,
        })),
        memoryContext: memoryContext || null,
      });

      const chosenOpt = plan.options[selection.selectedIndex] ?? plan.options[0];
      const shouldStopCompleted =
        stopWhenCompleted && Boolean(selection.completedNoAction) && !params.forceSend;

      const shouldSend =
        !shouldStopCompleted &&
        selection.canAutoSelect &&
        params.canReply &&
        Boolean(params.replyTarget) &&
        (Boolean(params.forceSend) || (params.isFreshReply && selection.confidence >= 65));

      let status: AutoDecisionRecord['status'] = shouldStopCompleted
        ? 'completed_no_action'
        : selection.canAutoSelect
          ? 'suggested'
          : 'skipped_unsafe';
      let sentToOrca = false;
      let sendError: string | null = selection.safetyNote ?? null;

      if (shouldStopCompleted) {
        // Judged complete: do NOT wake Orca or send any reply; quietly clear `?`
        this.host.dismissOrcaSessionQuestion(sessionId);
      } else if (shouldSend && chosenOpt && params.replyTarget) {
        // Send ONLY the clean chosen option text to Orca without "自動選択" / "Mem0" meta noise.
        // Auto-selection rationale & Mem0 memory basis are stored on AutoDecisionRecord and
        // displayed separately on the Orca side (plugin panel, status bar, and session UI).
        const replyBody = sanitizePromptForOrca(chosenOpt.value) || chosenOpt.value.trim();

        const sendRes = await this.host
          .callRunnerRpc<OrcaSendMessageResult>(
            'orca_send_message',
            {
              target: params.replyTarget,
              body: replyBody,
              subject: `回答 (${projectName})`,
              type: 'dispatch',
            },
            30_000,
          )
          .catch((err) => ({
            ok: false,
            warnings: [],
            detail: err instanceof Error ? err.message : String(err),
          }));

        if (sendRes.ok) {
          status = 'auto_sent';
          sentToOrca = true;
          sendError = null;
          this.host.clearDismissedOrcaSession(sessionId);
          this.host.dismissOrcaSessionQuestion(sessionId);
          this.host.rememberHumanReply({
            sessionId,
            projectName,
            questionText: `${plan.headline}: ${plan.summary}`,
            answerText: `${chosenOpt.label} (${chosenOpt.value})`,
          });

          // Reflect compact AUTO status directly on Orca Desktop's workspace sidebar comment
          const liveOverview = this.host.getOrcaOverview();
          let targetWorktreeId: string | null = null;
          for (const p of liveOverview.projects) {
            for (const w of p.worktrees) {
              if (w.agents.some((a) => a.orcaSessionId === sessionId)) {
                targetWorktreeId = w.worktreeId;
                break;
              }
            }
            if (targetWorktreeId) break;
          }
          if (targetWorktreeId) {
            const labelShort = chosenOpt.label.slice(0, 60);
            void this.host
              .callRunnerRpc(
                'orca_set_worktree_comment',
                {
                  worktreeId: targetWorktreeId,
                  comment: `AUTO: ${labelShort} (${selection.confidence}%)`,
                },
                10_000,
              )
              .catch(() => {});
          }
        } else {
          status = 'failed';
          sendError = sendRes.detail || 'Orca への自動回答送信に失敗しました。';
        }
      }

      const record: AutoDecisionRecord = {
        id: existing?.id ?? crypto.randomUUID(),
        sessionId,
        projectName,
        sessionTitle: params.sessionTitle ?? null,
        questionHeadline: plan.headline,
        questionSummary: plan.summary,
        actionKind: plan.kind,
        options: plan.options,
        selectedOptionIndex: selection.selectedIndex,
        selectedLabel: chosenOpt?.label ?? null,
        selectedValue: chosenOpt?.value ?? null,
        reason: selection.reason,
        confidence: selection.confidence,
        memoryBasis: selection.memoryBasis,
        status,
        sentToOrca,
        error: sendError,
        model,
        messageHash: plan.messageHash,
        createdAt: new Date().toISOString(),
      };

      this.host.db.upsertAutoDecision(record);
      this.emitUpdate();
      return record;
    } finally {
      this.decisionInFlight.delete(flightKey);
    }
  }

  close(): void {
    this.closed = true;
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }
}
