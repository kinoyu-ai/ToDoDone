import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ACTIVE_TASK_STATUSES,
  EMPTY_ORCA_OVERVIEW,
  extractCommandsFromMessage,
  formatMem0ContextBlock,
  hashMessageText,
  mergeExtractedCommands,
  normalizeAutoTestEvaluation,
  sanitizePromptForOrca,
  type AppSettings,
  type AutoDecisionRecord,
  type AutonomyOverview,
  type AutoTestEvaluation,
  type AutoTestResult,
  type CommandExecutionResult,
  type CommandShellKind,
  type CreateTaskInput,
  type DistillationStatus,
  type HumanActionPlan,
  type ImprovementProposal,
  type OrcaAgentSummary,
  type OrcaOverview,
  type OrcaSendMessageResult,
  type OrcaSessionTranscript,
  type ProjectTestabilityInfo,
  type RunTaskMode,
  type RunnerRpcMethod,
  type RunnerStatus,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
  type Task,
  type TaskEvent,
  type TaskIteration,
  type TestReport,
  type UiWsMessage,
} from '@tododone/shared';
import { AutonomyEngine } from './autonomy.js';
import type { AppDatabase } from './db.js';
import {
  analyzeHumanActionViaServer,
  evaluateAutoTestViaServer,
} from './llm.js';
import { addMem0Memories, searchMem0Memories, syncMem0LlmConfig } from './mem0.js';

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const INITIAL_RUNNER_STATUS: RunnerStatus = {
  connected: false,
  runnerId: null,
  hostname: null,
  platform: null,
  orcaReady: false,
  ghReady: false,
  installedAgents: [],
  activeTaskId: null,
  lastHeartbeatAt: null,
};

interface CachedHumanAction {
  overviewFingerprint: string;
  fullHash: string;
  plan: HumanActionPlan;
}

interface CachedAutoTest {
  overviewFingerprint: string;
  fullHash: string;
  result: AutoTestResult;
}

interface DismissedQuestionsState {
  sessions: Record<string, string>;
  inbox: Record<string, boolean>;
}

const DISMISSED_KV_KEY = 'dismissed_questions_v1';
const AUTO_TEST_KV_KEY = 'auto_test_results_v1';
const MAX_AUTO_BUG_REPORTS_PER_TURN = 2;
const AUTO_TEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const AUTO_REPORT_RECENT_WINDOW_MS = 12 * 60 * 60 * 1000;

export class RealtimeHub {
  private uiClients = new Set<WebSocket>();
  private runnerSocket: WebSocket | null = null;
  private runnerStatus: RunnerStatus = { ...INITIAL_RUNNER_STATUS };
  private orcaOverview: OrcaOverview = { ...EMPTY_ORCA_OVERVIEW };
  private pendingRpcs = new Map<string, PendingRpc>();
  private uiWss: WebSocketServer;
  private runnerWss: WebSocketServer;
  private dispatchLock = false;
  private watchTimer: ReturnType<typeof setInterval>;
  private humanActionCache = new Map<string, CachedHumanAction>();
  private humanActionRetryAfter = new Map<string, number>();
  private autoTestCache = new Map<string, CachedAutoTest>();
  private autoTestRetryAfter = new Map<string, number>();
  private autoBugReportState = new Map<string, { lastUserHash: string; count: number }>();
  private sentAutoBugReportHashes = new Set<string>();
  private baselineSessionFingerprints = new Map<string, string>();
  private baselineCaptured = false;
  private globalLlmBackoffUntil = 0;
  private analysisBusy = false;
  private autoTestBusy = false;
  private closed = false;
  private dismissed: DismissedQuestionsState = { sessions: {}, inbox: {} };
  private mem0RecordedKeys = new Set<string>();
  readonly autonomy: AutonomyEngine;

  constructor(
    private db: AppDatabase,
    private runnerToken: string,
  ) {
    this.dismissed = this.loadDismissedState();
    this.loadAutoTestCache();
    void syncMem0LlmConfig(this.db.getSettings());
    this.uiWss = new WebSocketServer({ noServer: true });
    this.runnerWss = new WebSocketServer({ noServer: true });
    this.autonomy = new AutonomyEngine({
      db: this.db,
      isRunnerConnected: () => this.isRunnerConnected(),
      getOrcaOverview: () => this.getOrcaOverview(),
      callRunnerRpc: (method, payload, timeoutMs) => this.callRunnerRpc(method, payload, timeoutMs),
      recallMemoryContext: (query, limit) => this.recallMemoryContext(query, limit),
      createAndStartTask: (input, eventMessage) => {
        const task = this.db.createTask(input);
        const ev = this.db.addEvent(task.id, 'info', 'autonomy', eventMessage);
        this.emitTaskUpdated(task);
        this.emitTaskEvent(ev);
        this.rememberMemoCreated(task);
        if (task.status === 'queued') {
          this.tryDispatchNext();
        }
        return task;
      },
      dismissOrcaSessionQuestion: (sessionId) => this.dismissOrcaSessionQuestion(sessionId),
      clearDismissedOrcaSession: (sessionId) => this.clearDismissedOrcaSession(sessionId),
      rememberHumanReply: (params) => this.rememberHumanReply(params),
      broadcastAutonomy: (autonomy) => this.broadcastUi({ type: 'autonomy_updated', autonomy }),
    });

    // Autopilot memo watcher: periodically picks up newly added / updated memos after debounce
    this.watchTimer = setInterval(() => {
      this.tryDispatchNext();
    }, 2000);

    this.uiWss.on('connection', (ws) => {
      this.uiClients.add(ws);
      const snapshot: UiWsMessage = {
        type: 'snapshot',
        tasks: this.db.listTasks(),
        runner: this.getRunnerStatus(),
        settings: this.db.getSettings(),
        orcaOverview: this.getOrcaOverview(),
        autonomy: this.getAutonomyOverview(),
      };
      this.sendJson(ws, snapshot);

      ws.on('close', () => {
        this.uiClients.delete(ws);
      });
      ws.on('error', () => {
        this.uiClients.delete(ws);
      });
    });

    this.runnerWss.on('connection', (ws) => {
      // Replace any stale runner connection cleanly
      if (this.runnerSocket && this.runnerSocket !== ws) {
        try {
          this.runnerSocket.close(4000, 'Replaced by new runner connection');
        } catch {
          // ignore
        }
      }
      this.runnerSocket = ws;
      this.sendToRunner({ type: 'welcome', serverTime: new Date().toISOString() });

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(String(data)) as RunnerToServerMessage;
          this.handleRunnerMessage(msg);
        } catch (err) {
          console.error('[hub] Invalid runner WS payload:', err);
        }
      });

      ws.on('close', () => {
        if (this.runnerSocket === ws) {
          this.runnerSocket = null;
          this.runnerStatus = {
            ...this.runnerStatus,
            connected: false,
            activeTaskId: null,
          };
          this.rejectAllPendingRpcs('TUF01 Runner が切断されました。');
          this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
        }
      });

      ws.on('error', () => {
        // close event will handle cleanup
      });
    });
  }

  handleUpgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    if (parsedUrl.pathname === '/ws/ui') {
      this.uiWss.handleUpgrade(req, socket, head, (ws) => {
        this.uiWss.emit('connection', ws, req);
      });
      return;
    }

    if (parsedUrl.pathname === '/ws/runner') {
      const authHeader = req.headers.authorization ?? '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const queryToken = parsedUrl.searchParams.get('token') ?? '';
      const token = bearer || queryToken;

      if (!this.tokensEqual(token, this.runnerToken)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      this.runnerWss.handleUpgrade(req, socket, head, (ws) => {
        this.runnerWss.emit('connection', ws, req);
      });
      return;
    }

    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
  }

  private tokensEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  getRunnerStatus(): RunnerStatus {
    return { ...this.runnerStatus };
  }

  getOrcaOverview(): OrcaOverview {
    return this.orcaOverview;
  }

  getAutonomyOverview(): AutonomyOverview {
    return this.autonomy.getOverview();
  }

  async runDistillation(opts?: {
    force?: boolean;
    trigger?: 'manual' | 'auto';
    maxConversations?: number;
    autoProposeAfter?: boolean;
  }): Promise<DistillationStatus> {
    return await this.autonomy.runDistillation(opts);
  }

  async runProposalGeneration(opts?: {
    projectName?: string | null;
    count?: number;
  }): Promise<ImprovementProposal[]> {
    return await this.autonomy.runProposalGeneration(opts);
  }

  selectProposalOption(proposalId: string, optionId: string): ImprovementProposal {
    return this.autonomy.selectProposalOption(proposalId, optionId, 'user');
  }

  executeProposal(proposalId: string, optionId?: string): {
    proposal: ImprovementProposal;
    task: Task;
  } {
    return this.autonomy.executeProposal(proposalId, optionId);
  }

  dismissProposal(proposalId: string): ImprovementProposal {
    return this.autonomy.dismissProposal(proposalId);
  }

  recordProposalObservation(params: {
    proposalId: string;
    outcome: import('@tododone/shared').ProposalObservationOutcome;
    source?: import('@tododone/shared').ProposalObservationRecord['source'];
    summary?: string;
  }): ImprovementProposal {
    return this.autonomy.recordProposalObservation(params);
  }

  deleteProposal(proposalId: string): boolean {
    return this.autonomy.deleteProposal(proposalId);
  }

  async autoSelectSessionOption(
    sessionId: string,
    opts: { sendNow?: boolean } = {},
  ): Promise<AutoDecisionRecord | null> {
    const cleanId = sessionId.startsWith('orca_session_id:')
      ? sessionId.slice('orca_session_id:'.length)
      : sessionId;
    const plan = await this.analyzeSessionHumanAction(cleanId, false);
    if (!plan || !plan.needsHumanAction || plan.options.length === 0) {
      return null;
    }
    const loc = this.findAgentLocationInOverview(cleanId);
    const projectName = loc?.project.name || 'プロジェクト';
    const replyTarget = loc?.agent.replyTarget || `orca_session_id:${cleanId}`;
    const canReply = loc ? loc.agent.canReply : true;
    const fp = loc ? this.getOverviewFingerprint(loc.agent) : plan.messageHash;
    const isFreshReply = this.baselineSessionFingerprints.get(cleanId) !== fp;
    return await this.autonomy.evaluateOrcaQuestionAutoSelect({
      sessionId: cleanId,
      projectName,
      sessionTitle: loc?.agent.title ?? null,
      plan,
      replyTarget,
      canReply,
      isFreshReply,
      forceSend: Boolean(opts.sendNow),
    });
  }

  private loadDismissedState(): DismissedQuestionsState {
    try {
      const raw = this.db.getKv(DISMISSED_KV_KEY);
      if (!raw) return { sessions: {}, inbox: {} };
      const parsed = JSON.parse(raw) as Partial<DismissedQuestionsState>;
      return {
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? { ...parsed.sessions } : {},
        inbox: parsed.inbox && typeof parsed.inbox === 'object' ? { ...parsed.inbox } : {},
      };
    } catch {
      return { sessions: {}, inbox: {} };
    }
  }

  private saveDismissedState(): void {
    try {
      // Trim unbounded growth while preserving most recent entries
      const sEntries = Object.entries(this.dismissed.sessions);
      if (sEntries.length > 300) {
        this.dismissed.sessions = Object.fromEntries(sEntries.slice(-200));
      }
      const iEntries = Object.entries(this.dismissed.inbox);
      if (iEntries.length > 300) {
        this.dismissed.inbox = Object.fromEntries(iEntries.slice(-200));
      }
      this.db.setKv(DISMISSED_KV_KEY, JSON.stringify(this.dismissed));
    } catch {
      // ignore storage errors
    }
  }

  dismissOrcaSessionQuestion(sessionId: string): OrcaOverview {
    const cleanId = sessionId.startsWith('orca_session_id:')
      ? sessionId.slice('orca_session_id:'.length)
      : sessionId;
    const agent = this.findAgentInOverview(cleanId);
    const cachedTest = this.autoTestCache.get(cleanId);
    const isBug = cachedTest?.result.status === 'bug_found';
    const fp = agent ? `${this.getOverviewFingerprint(agent)}${isBug ? ':bug' : ''}` : '*';
    this.dismissed.sessions[cleanId] = fp;
    this.saveDismissedState();
    this.orcaOverview = this.decorateOverviewWithHumanActions(this.orcaOverview);
    this.broadcastUi({ type: 'orca_overview', overview: this.orcaOverview });
    return this.orcaOverview;
  }

  clearDismissedOrcaSession(sessionId: string): void {
    const cleanId = sessionId.startsWith('orca_session_id:')
      ? sessionId.slice('orca_session_id:'.length)
      : sessionId;
    this.baselineSessionFingerprints.delete(cleanId);
    if (this.dismissed.sessions[cleanId]) {
      delete this.dismissed.sessions[cleanId];
      this.saveDismissedState();
    }
  }

  dismissInboxQuestion(messageId: string): OrcaOverview {
    this.dismissed.inbox[messageId] = true;
    this.saveDismissedState();
    this.orcaOverview = this.decorateOverviewWithHumanActions(this.orcaOverview);
    this.broadcastUi({ type: 'orca_overview', overview: this.orcaOverview });
    return this.orcaOverview;
  }

  private isSessionDismissed(
    agent: Pick<OrcaAgentSummary, 'orcaSessionId' | 'state' | 'updatedAt' | 'lastAssistantMessage'>,
    autoTest?: AutoTestResult | null,
  ): boolean {
    if (agent.state === 'working') return false;
    const saved = this.dismissed.sessions[agent.orcaSessionId];
    if (!saved) return false;
    const fp = this.getOverviewFingerprint(agent);
    if (autoTest?.status === 'bug_found') {
      return saved === '*' || saved === `${fp}:bug`;
    }
    return saved === '*' || saved === fp || saved === `${fp}:bug`;
  }

  private getOverviewFingerprint(agent: Pick<OrcaAgentSummary, 'updatedAt' | 'lastAssistantMessage'>): string {
    return hashMessageText(`${agent.updatedAt || 0}:${(agent.lastAssistantMessage ?? '').trim()}`);
  }

  private decorateOverviewWithHumanActions(overview: OrcaOverview): OrcaOverview {
    const settings = this.db.getSettings();
    const stopWhenCompleted = settings.stopWhenCompleted !== false;
    const visibleInbox = overview.inboxQuestions.filter((q) => !this.dismissed.inbox[q.id]);
    let totalAttention = visibleInbox.length;
    const projects = overview.projects.map((proj) => {
      let projAttention = 0;
      const worktrees = proj.worktrees.map((wt) => {
        const agents = wt.agents.map((agent) => {
          const fp = this.getOverviewFingerprint(agent);
          const fallbackCommands = extractCommandsFromMessage(agent.lastAssistantMessage);

          const cachedTest = this.autoTestCache.get(agent.orcaSessionId);
          const matchesTest =
            cachedTest &&
            (cachedTest.overviewFingerprint === fp ||
              cachedTest.fullHash === hashMessageText(agent.lastAssistantMessage) ||
              cachedTest.result.status === 'judging' ||
              cachedTest.result.status === 'running');
          const autoTest = matchesTest && cachedTest && agent.state !== 'working' ? cachedTest.result : null;

          if (this.isSessionDismissed(agent, autoTest)) {
            return {
              ...agent,
              needsAttention: false,
              unread: false,
              attentionReason: null,
              humanAction: null,
              extractedQuestion: null,
              commands: fallbackCommands,
              autoTest,
            };
          }

          const cached = this.humanActionCache.get(agent.orcaSessionId);
          const matchesCache =
            cached &&
            (cached.overviewFingerprint === fp ||
              cached.fullHash === hashMessageText(agent.lastAssistantMessage));

          if (matchesCache && cached && agent.state !== 'working') {
            const plan = cached.plan;
            const mergedCommands = mergeExtractedCommands(plan.commands, fallbackCommands);
            const planWithCommands: HumanActionPlan = {
              ...plan,
              commands: mergedCommands,
            };
            const hasUnreportedBug = autoTest?.status === 'bug_found';
            const isJudgedCompleted =
              stopWhenCompleted &&
              (plan.completed === true || (!plan.needsHumanAction && plan.kind === 'none')) &&
              !plan.needsHumanAction;

            // When judged completed and no bug was found, do NOTHING further (do not keep `?` lit even if Orca state is `waiting`)
            if (isJudgedCompleted && !hasUnreportedBug) {
              return {
                ...agent,
                needsAttention: false,
                unread: false,
                attentionReason: null,
                humanAction: planWithCommands,
                extractedQuestion: null,
                commands: mergedCommands,
                autoTest,
              };
            }

            const needsAttention =
              plan.needsHumanAction ||
              hasUnreportedBug ||
              agent.state === 'blocked' ||
              agent.state === 'waiting';
            if (needsAttention) projAttention += 1;
            return {
              ...agent,
              needsAttention,
              attentionReason: hasUnreportedBug
                ? autoTest.reportedToOrca
                  ? `自動テストでバグ検出 → Orcaへ報告済`
                  : `自動テストでバグ検出（要確認）`
                : plan.needsHumanAction
                  ? plan.headline
                  : agent.attentionReason,
              humanAction: planWithCommands,
              commands: mergedCommands,
              autoTest,
              extractedQuestion: plan.needsHumanAction
                ? { summary: plan.summary, options: plan.options }
                : agent.extractedQuestion,
            };
          }

          const needsAttention = agent.needsAttention || autoTest?.status === 'bug_found';
          if (needsAttention) projAttention += 1;
          return {
            ...agent,
            needsAttention,
            commands: fallbackCommands,
            autoTest,
          };
        });
        return { ...wt, agents };
      });
      totalAttention += projAttention;
      return { ...proj, worktrees, attentionCount: projAttention };
    });

    return {
      ...overview,
      inboxQuestions: visibleInbox,
      projects,
      attentionCount: totalAttention,
    };
  }

  setOrcaOverview(overview: OrcaOverview): void {
    // Capture initial idle replies once on startup so historical chats don't auto-run tests on boot.
    // Any session currently `working` or any NEW reply after startup will trigger the auto-test flow.
    if (!this.baselineCaptured && overview.projects.length > 0) {
      this.baselineCaptured = true;
      for (const proj of overview.projects) {
        for (const wt of proj.worktrees) {
          for (const agent of wt.agents) {
            if (agent.state !== 'working' && agent.lastAssistantMessage?.trim()) {
              this.baselineSessionFingerprints.set(
                agent.orcaSessionId,
                this.getOverviewFingerprint(agent),
              );
            }
          }
        }
      }
    }

    const decorated = this.decorateOverviewWithHumanActions(overview);
    this.orcaOverview = decorated;
    this.broadcastUi({ type: 'orca_overview', overview: decorated });
    this.autonomy.onOrcaOverviewUpdated();
    void this.scheduleHumanActionAnalysis();
    void this.scheduleAutoTestForNewReplies();
  }

  enrichTranscriptWithHumanAction(transcript: OrcaSessionTranscript): OrcaSessionTranscript {
    const cached = this.humanActionCache.get(transcript.orcaSessionId);
    const cachedTest = this.autoTestCache.get(transcript.orcaSessionId);
    const lastAssistant = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text);
    const fullHash = hashMessageText(lastAssistant?.text);
    const extractedCmds = extractCommandsFromMessage(lastAssistant?.text);
    const autoTest =
      cachedTest &&
      (cachedTest.fullHash === fullHash ||
        cachedTest.result.status === 'judging' ||
        cachedTest.result.status === 'running')
        ? cachedTest.result
        : null;
    if (cached && cached.fullHash === fullHash) {
      const mergedCommands = mergeExtractedCommands(cached.plan.commands, extractedCmds);
      const planWithCommands: HumanActionPlan = {
        ...cached.plan,
        commands: mergedCommands,
      };
      return {
        ...transcript,
        humanAction: planWithCommands,
        commands: mergedCommands,
        autoTest,
        extractedQuestion: cached.plan.needsHumanAction
          ? { summary: cached.plan.summary, options: cached.plan.options }
          : null,
      };
    }
    if (transcript.state !== 'working' && lastAssistant?.text) {
      void this.scheduleHumanActionAnalysis(transcript.orcaSessionId);
    }
    return { ...transcript, commands: extractedCmds, autoTest };
  }

  /**
   * Execute a one-touch runnable command from an Orca session reply inside the session's
   * local project/worktree directory on TUF01 Runner.
   */
  async runOrcaSessionCommand(
    sessionId: string,
    opts: { command: string; shell?: CommandShellKind; timeoutSeconds?: number },
  ): Promise<CommandExecutionResult> {
    const cleanId = sessionId.startsWith('orca_session_id:')
      ? sessionId.slice('orca_session_id:'.length)
      : sessionId;
    const command = opts.command.trim();
    if (!command) {
      throw new Error('実行するコマンドが空です。');
    }
    if (command.length > 2000) {
      throw new Error('コマンドが長すぎます（2000文字以内にしてください）。');
    }

    const loc = this.findAgentLocationInOverview(cleanId);
    const settings = this.db.getSettings();
    const cwd = loc?.worktree.path || loc?.project.path || settings.projectsRootDir;
    const timeoutSeconds = Math.max(5, Math.min(300, Math.round(opts.timeoutSeconds ?? 90)));

    return await this.callRunnerRpc<CommandExecutionResult>(
      'project_run_command',
      {
        command,
        cwd,
        shell: opts.shell,
        timeoutSeconds,
      },
      (timeoutSeconds + 15) * 1000,
    );
  }

  async recallMemoryContext(query: string, limit?: number): Promise<string> {
    const settings = this.db.getSettings();
    if (!settings.mem0Enabled || !query.trim()) return '';
    try {
      const items = await searchMem0Memories(settings, query, { limit });
      return formatMem0ContextBlock(items, limit ?? settings.mem0MaxResults ?? 6);
    } catch {
      return '';
    }
  }

  private rememberInBackground(
    dedupeKey: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    metadata?: Record<string, unknown>,
    infer = true,
  ): void {
    const settings = this.db.getSettings();
    if (!settings.mem0Enabled || this.closed) return;
    if (this.mem0RecordedKeys.has(dedupeKey)) return;
    this.mem0RecordedKeys.add(dedupeKey);
    if (this.mem0RecordedKeys.size > 400) {
      const first = this.mem0RecordedKeys.values().next().value;
      if (first) this.mem0RecordedKeys.delete(first);
    }
    void addMem0Memories(settings, { messages, metadata, infer }).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[mem0] background learn skipped: ${msg}`);
    });
  }

  rememberMemoCreated(task: Task): void {
    const project = task.targetOrcaRepoName || task.projectSlug || '新規プロジェクト';
    const text = [
      `プロジェクト「${project}」についてのメモ・要望:`,
      task.title && task.title !== task.memo ? `${task.title} — ${task.memo}` : task.memo,
    ].join('\n');
    this.rememberInBackground(
      `memo:${task.id}:${hashMessageText(task.memo)}`,
      [{ role: 'user', content: text.slice(0, 1200) }],
      { source: 'memo', project, taskId: task.id },
      true,
    );
  }

  rememberHumanReply(params: {
    sessionId?: string;
    projectName?: string;
    questionText?: string;
    answerText: string;
  }): void {
    const answer = params.answerText.trim();
    if (!answer) return;
    const project = params.projectName || 'Orca';
    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    if (params.questionText?.trim()) {
      messages.push({
        role: 'assistant',
        content: `[${project}] ${params.questionText.trim().slice(0, 600)}`,
      });
    }
    messages.push({
      role: 'user',
      content: `[${project}への回答・方針] ${answer.slice(0, 800)}`,
    });
    const key = `reply:${params.sessionId || project}:${hashMessageText(answer)}`;
    this.rememberInBackground(key, messages, { source: 'human_reply', project }, true);
  }

  async analyzeSessionHumanAction(sessionId: string, force = false): Promise<HumanActionPlan | null> {
    if (force) {
      this.humanActionCache.delete(sessionId);
      this.humanActionRetryAfter.delete(sessionId);
      this.globalLlmBackoffUntil = 0;
    }

    const transcript = await this.callRunnerRpc<OrcaSessionTranscript>(
      'orca_read_session',
      { sessionId, limit: 8 },
      25_000,
    );
    const lastAssistant = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text?.trim());
    if (!lastAssistant?.text?.trim()) {
      return null;
    }

    const lastUser = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'user' && e.text?.trim());

    const fullHash = hashMessageText(lastAssistant.text);
    const existingAgent = this.findAgentInOverview(sessionId);
    const overviewFingerprint = existingAgent
      ? this.getOverviewFingerprint(existingAgent)
      : fullHash;

    const cached = this.humanActionCache.get(sessionId);
    if (!force && cached && cached.fullHash === fullHash) {
      cached.overviewFingerprint = overviewFingerprint;
      return cached.plan;
    }

    const settings = this.db.getSettings();
    const projectName = transcript.repo || existingAgent?.repo || 'プロジェクト';
    const memoryContext = await this.recallMemoryContext(
      `${projectName} ${transcript.title || ''} ${lastAssistant.text.slice(0, 500)}`,
    );
    const input = {
      projectName,
      sessionTitle: transcript.title || existingAgent?.title || null,
      assistantMessage: lastAssistant.text,
      recentUserMessage: lastUser?.text ?? null,
      messageHash: fullHash,
      memoryContext: memoryContext || null,
    };

    let result: { plan: HumanActionPlan; model: string };
    if (settings.llmExecutionNode === 'server') {
      result = await analyzeHumanActionViaServer(settings, input);
    } else {
      result = await this.callRunnerRpc<{ plan: HumanActionPlan; model: string }>(
        'llm_analyze_human_action',
        { settings, ...input },
        95_000,
      );
    }

    this.humanActionCache.set(sessionId, {
      overviewFingerprint,
      fullHash,
      plan: result.plan,
    });
    this.humanActionRetryAfter.delete(sessionId);

    this.orcaOverview = this.decorateOverviewWithHumanActions(this.orcaOverview);
    this.broadcastUi({ type: 'orca_overview', overview: this.orcaOverview });

    // Stop completely when judged completed (do not auto-select or ping Orca)
    const judgedCompleted =
      settings.stopWhenCompleted !== false &&
      (result.plan.completed === true || (!result.plan.needsHumanAction && result.plan.kind === 'none'));

    // Automatically select option via Mem0 when Orca asks a non-physical question
    if (
      !judgedCompleted &&
      settings.autoSelectOptionsEnabled &&
      result.plan.needsHumanAction &&
      result.plan.options.length > 0 &&
      transcript.state !== 'working'
    ) {
      const isFreshReply = this.baselineSessionFingerprints.get(sessionId) !== overviewFingerprint;
      const replyTarget = transcript.replyTarget || existingAgent?.replyTarget || null;
      const canReply = Boolean(replyTarget && (transcript.canReply || existingAgent?.canReply));
      void this.autonomy
        .evaluateOrcaQuestionAutoSelect({
          sessionId,
          projectName,
          sessionTitle: transcript.title || existingAgent?.title || null,
          plan: result.plan,
          replyTarget,
          canReply,
          isFreshReply,
          forceSend: false,
        })
        .catch((err) => {
          console.warn(
            `[hub] Auto option selection skipped for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    return result.plan;
  }

  private findAgentLocationInOverview(sessionId: string): {
    project: OrcaOverview['projects'][number];
    worktree: OrcaOverview['projects'][number]['worktrees'][number];
    agent: OrcaAgentSummary;
  } | null {
    for (const proj of this.orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (agent.orcaSessionId === sessionId) {
            return { project: proj, worktree: wt, agent };
          }
        }
      }
    }
    return null;
  }

  private findAgentInOverview(sessionId: string): OrcaAgentSummary | null {
    return this.findAgentLocationInOverview(sessionId)?.agent ?? null;
  }

  private loadAutoTestCache(): void {
    try {
      const raw = this.db.getKv(AUTO_TEST_KV_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, CachedAutoTest>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [sessionId, entry] of Object.entries(parsed)) {
        if (
          entry &&
          typeof entry.overviewFingerprint === 'string' &&
          typeof entry.fullHash === 'string' &&
          entry.result &&
          entry.result.status !== 'judging' &&
          entry.result.status !== 'running'
        ) {
          this.autoTestCache.set(sessionId, entry);
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  private saveAutoTestCache(): void {
    try {
      const entries = [...this.autoTestCache.entries()]
        .filter(([, v]) => v.result.status !== 'judging' && v.result.status !== 'running')
        .sort((a, b) => Date.parse(b[1].result.updatedAt || '') - Date.parse(a[1].result.updatedAt || ''))
        .slice(0, 120);
      this.db.setKv(AUTO_TEST_KV_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // ignore storage errors
    }
  }

  private setSessionAutoTestState(
    sessionId: string,
    overviewFingerprint: string,
    fullHash: string,
    result: AutoTestResult,
  ): void {
    this.autoTestCache.set(sessionId, { overviewFingerprint, fullHash, result });
    if (result.status !== 'judging' && result.status !== 'running') {
      this.saveAutoTestCache();
    }
    this.orcaOverview = this.decorateOverviewWithHumanActions(this.orcaOverview);
    this.broadcastUi({ type: 'orca_overview', overview: this.orcaOverview });
    if (result.status !== 'judging' && result.status !== 'running') {
      this.autonomy.onOrcaOverviewUpdated();
    }
  }

  /**
   * Judge whether automated tests can run on an Orca session's latest reply,
   * execute verification on TUF01 Runner if testable, evaluate results via local LLM,
   * and automatically report discovered bugs back to Orca.
   */
  async runAutoTestFlowForSession(
    sessionId: string,
    opts: { force?: boolean; allowAutoReport?: boolean } = {},
  ): Promise<AutoTestResult> {
    const cleanId = sessionId.startsWith('orca_session_id:')
      ? sessionId.slice('orca_session_id:'.length)
      : sessionId;
    const force = Boolean(opts.force);
    const allowAutoReport = opts.allowAutoReport !== false;

    if (force) {
      this.autoTestCache.delete(cleanId);
      this.autoTestRetryAfter.delete(cleanId);
      this.globalLlmBackoffUntil = 0;
    }

    const loc = this.findAgentLocationInOverview(cleanId);
    const transcript = await this.callRunnerRpc<OrcaSessionTranscript>(
      'orca_read_session',
      { sessionId: cleanId, limit: 12 },
      25_000,
    );
    const lastAssistant = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text?.trim());
    const lastUser = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'user' && e.text?.trim());

    const fullAssistantText = lastAssistant?.text?.trim() ?? loc?.agent.lastAssistantMessage?.trim() ?? '';
    const fullHash = hashMessageText(fullAssistantText);
    const overviewFingerprint = loc ? this.getOverviewFingerprint(loc.agent) : fullHash;

    const existingCached = this.autoTestCache.get(cleanId);
    if (
      !force &&
      existingCached &&
      existingCached.fullHash === fullHash &&
      existingCached.result.status !== 'judging' &&
      existingCached.result.status !== 'running'
    ) {
      existingCached.overviewFingerprint = overviewFingerprint;
      return existingCached.result;
    }

    const projectName = transcript.repo || loc?.project.name || 'プロジェクト';
    const projectDir = loc?.worktree.path || loc?.project.path || '';
    const worktreeId = transcript.worktreeId || loc?.worktree.worktreeId || null;

    if (!fullAssistantText || !projectDir) {
      const skipped: AutoTestResult = {
        status: 'skipped',
        canAutoTest: false,
        judgmentReason: '対象プロジェクトまたは返答本文が見つからないため自動テストをスキップしました。',
        summary: '自動テスト対象外です。',
        bugs: [],
        reportedToOrca: false,
        reportRound: 0,
        commandSummary: [],
        messageHash: fullHash,
        updatedAt: new Date().toISOString(),
      };
      this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, skipped);
      return skipped;
    }

    // Step 1: Inspect runnable tests/checks on TUF01 Runner (no confirmation required)
    this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, {
      status: 'judging',
      canAutoTest: false,
      judgmentReason: 'プロジェクトの自動テスト構成を確認しています...',
      summary: '自動テスト構成を確認中...',
      bugs: [],
      reportedToOrca: false,
      reportRound: 0,
      commandSummary: [],
      messageHash: fullHash,
      updatedAt: new Date().toISOString(),
    });

    const testability = await this.callRunnerRpc<ProjectTestabilityInfo>(
      'project_inspect_testability',
      { projectDir },
      15_000,
    );

    if (!testability.exists || !testability.hasRunnableTests) {
      const skipped: AutoTestResult = {
        status: 'skipped',
        canAutoTest: false,
        judgmentReason: '自動実行できるテスト・ビルド・Web確認構成がないためスキップしました。',
        summary: '自動テスト対象外のプロジェクトです。',
        bugs: [],
        reportedToOrca: false,
        reportRound: 0,
        commandSummary: [],
        messageHash: fullHash,
        updatedAt: new Date().toISOString(),
      };
      this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, skipped);
      return skipped;
    }

    const settings = this.db.getSettings();
    const judgmentReason = `実行可能な検証（${testability.availableChecks.join(', ')}）を検出したため、確認なしで自動テストを実行しました。`;

    // Step 2: Execute automated verification on TUF01 Runner immediately (without human confirmation)
    this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, {
      status: 'running',
      canAutoTest: true,
      judgmentReason,
      summary: `自動テストを実行中... (${testability.availableChecks.join(', ')})`,
      bugs: [],
      reportedToOrca: false,
      reportRound: 0,
      commandSummary: testability.availableChecks,
      messageHash: fullHash,
      updatedAt: new Date().toISOString(),
    });

    const testReport = await this.callRunnerRpc<TestReport>(
      'project_run_verification',
      {
        projectDir,
        timeoutSeconds: settings.testTimeoutSeconds,
        worktreeId,
      },
      Math.max(60, settings.testTimeoutSeconds + 45) * 1000,
    );

    const commandSummary = testReport.commands.map(
      (c) => `${c.label}: ${c.passed ? 'PASS' : 'FAIL'}`,
    );
    if (testReport.runtimeProbe.kind !== 'none') {
      const hasProbeErr = Boolean(
        testReport.runtimeProbe.browserSnapshot?.includes('[ブラウザ コンソールエラー') ||
          testReport.runtimeProbe.notes?.includes('JSコンソールエラーが'),
      );
      commandSummary.push(
        `probe(${testReport.runtimeProbe.kind}): ${
          hasProbeErr
            ? 'JS ERROR'
            : testReport.runtimeProbe.httpStatus
              ? `HTTP ${testReport.runtimeProbe.httpStatus}`
              : 'checked'
        }`,
      );
    }

    // Step 3: Evaluate test output via Local LLM (with deterministic fallback if LLM is temporarily unreachable)
    const memoryContext = await this.recallMemoryContext(
      `${projectName} 自動テスト ${transcript.title || ''} ${fullAssistantText.slice(0, 400)}`,
    );
    const evalInput = {
      projectName,
      sessionTitle: transcript.title || loc?.agent.title || null,
      recentUserMessage: lastUser?.text ?? null,
      assistantMessage: fullAssistantText,
      focusCheck: '',
      testReport,
      memoryContext: memoryContext || null,
    };

    let evalResult: { evaluation: AutoTestEvaluation; model: string };
    try {
      if (settings.llmExecutionNode === 'server') {
        evalResult = await evaluateAutoTestViaServer(settings, evalInput);
      } else {
        evalResult = await this.callRunnerRpc<{ evaluation: AutoTestEvaluation; model: string }>(
          'llm_evaluate_auto_test',
          { settings, ...evalInput },
          155_000,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[hub] Auto-test LLM evaluation fallback for ${cleanId}: ${msg}`);
      evalResult = {
        evaluation: normalizeAutoTestEvaluation({ passed: testReport.overallPassed }, testReport),
        model: 'deterministic-fallback',
      };
    }

    if (evalResult.evaluation.passed) {
      const passedResult: AutoTestResult = {
        status: 'passed',
        canAutoTest: true,
        judgmentReason,
        summary: evalResult.evaluation.summary,
        bugs: [],
        reportForOrca: null,
        reportedToOrca: false,
        reportRound: 0,
        commandSummary,
        model: evalResult.model,
        messageHash: fullHash,
        updatedAt: new Date().toISOString(),
      };
      this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, passedResult);
      return passedResult;
    }

    // Step 4: Bugs found — auto-report back to Orca (within loop safety cap)
    // Anchor the cap to the latest human message (ignoring todoo's own auto-bug reports)
    // so consecutive auto-reports cannot reset the counter and loop indefinitely.
    const lastHumanUser = [...transcript.entries]
      .reverse()
      .find(
        (e) =>
          e.kind === 'message' &&
          e.role === 'user' &&
          Boolean(e.text?.trim()) &&
          !e.text!.includes('todoo 自動テストからのバグ報告') &&
          !this.sentAutoBugReportHashes.has(`${cleanId}:${hashMessageText(e.text)}`),
      );
    const userTurnHash = hashMessageText(lastHumanUser?.text ?? '');
    const prevCounter = this.autoBugReportState.get(cleanId);
    const currentRound =
      prevCounter && prevCounter.lastUserHash === userTurnHash ? prevCounter.count : 0;

    let reportedToOrca = false;
    let nextRound = currentRound;
    const replyTarget = transcript.replyTarget || loc?.agent.replyTarget || null;
    const canReply = Boolean(replyTarget && (transcript.canReply || loc?.agent.canReply));

    if (
      allowAutoReport &&
      canReply &&
      replyTarget &&
      evalResult.evaluation.reportForOrca &&
      (force || currentRound < MAX_AUTO_BUG_REPORTS_PER_TURN)
    ) {
      const cleanReport =
        sanitizePromptForOrca(evalResult.evaluation.reportForOrca) ||
        evalResult.evaluation.reportForOrca.trim();
      const sendRes = await this.callRunnerRpc<OrcaSendMessageResult>(
        'orca_send_message',
        {
          target: replyTarget,
          body: cleanReport,
          subject: `テスト結果の不具合報告 (${projectName})`,
          type: 'dispatch',
        },
        30_000,
      ).catch(() => ({ ok: false, warnings: [], detail: '送信エラー' }));

      if (sendRes.ok) {
        reportedToOrca = true;
        nextRound = currentRound + 1;
        this.sentAutoBugReportHashes.add(`${cleanId}:${hashMessageText(cleanReport)}`);
        if (this.sentAutoBugReportHashes.size > 300) {
          const oldest = this.sentAutoBugReportHashes.values().next().value;
          if (oldest) this.sentAutoBugReportHashes.delete(oldest);
        }
        this.autoBugReportState.set(cleanId, { lastUserHash: userTurnHash, count: nextRound });
        this.clearDismissedOrcaSession(cleanId);
      }
    }

    const bugResult: AutoTestResult = {
      status: 'bug_found',
      canAutoTest: true,
      judgmentReason,
      summary: evalResult.evaluation.summary,
      bugs: evalResult.evaluation.bugs,
      reportForOrca: evalResult.evaluation.reportForOrca,
      reportedToOrca,
      reportRound: nextRound,
      commandSummary,
      model: evalResult.model,
      messageHash: fullHash,
      updatedAt: new Date().toISOString(),
    };
    this.setSessionAutoTestState(cleanId, overviewFingerprint, fullHash, bugResult);
    this.rememberInBackground(
      `autotest-bug:${cleanId}:${fullHash}`,
      [
        {
          role: 'assistant',
          content: `[${projectName} 自動テスト結果] ${evalResult.evaluation.summary} (${commandSummary.join(', ')})`,
        },
      ],
      { source: 'auto_test', project: projectName },
      false,
    );
    return bugResult;
  }

  private async scheduleAutoTestForNewReplies(): Promise<void> {
    if (this.closed || this.autoTestBusy || !this.isRunnerConnected()) return;
    if (this.runnerStatus.activeTaskId) return;
    const now = Date.now();

    // Skip sessions actively owned by a running todoo pipeline task (pipeline runs its own test loop)
    const activeTaskSessions = new Set(
      this.db
        .listTasks()
        .filter((t) => ACTIVE_TASK_STATUSES.has(t.status) && t.orcaSessionId)
        .map((t) => t.orcaSessionId!),
    );

    const candidates: Array<{ agent: OrcaAgentSummary; fingerprint: string; allowAutoReport: boolean }> = [];
    for (const proj of this.orcaOverview.projects) {
      if (proj.name === '~') continue;
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (agent.state === 'working') {
            // Session became active -> clear boot fingerprint so its upcoming reply auto-reports bugs
            this.baselineSessionFingerprints.delete(agent.orcaSessionId);
            continue;
          }
          if (!agent.lastAssistantMessage || !agent.lastAssistantMessage.trim()) continue;
          if (activeTaskSessions.has(agent.orcaSessionId)) continue;

          const fp = this.getOverviewFingerprint(agent);
          const msgHash = hashMessageText(agent.lastAssistantMessage);
          const cached = this.autoTestCache.get(agent.orcaSessionId);
          if (
            cached &&
            (cached.overviewFingerprint === fp || cached.fullHash === msgHash)
          ) {
            continue;
          }

          const retryAt = this.autoTestRetryAfter.get(agent.orcaSessionId) ?? 0;
          if (now < retryAt) continue;

          const isFreshReply = this.baselineSessionFingerprints.get(agent.orcaSessionId) !== fp;
          const updatedAtMs = agent.updatedAt || wt.lastActivityAt || 0;
          const ageMs = updatedAtMs > 0 ? Math.max(0, now - updatedAtMs) : 0;
          // Auto-test every new reply AND any untested session active within the last 7 days without confirmation
          if (!isFreshReply && updatedAtMs > 0 && ageMs > AUTO_TEST_MAX_AGE_MS) continue;

          const allowAutoReport =
            isFreshReply || (updatedAtMs > 0 && ageMs <= AUTO_REPORT_RECENT_WINDOW_MS);
          candidates.push({ agent, fingerprint: fp, allowAutoReport });
        }
      }
    }

    if (candidates.length === 0) return;
    candidates.sort((a, b) => (b.agent.updatedAt || 0) - (a.agent.updatedAt || 0));

    this.autoTestBusy = true;
    try {
      const target = candidates[0];
      try {
        await this.runAutoTestFlowForSession(target.agent.orcaSessionId, {
          force: false,
          allowAutoReport: target.allowAutoReport,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[hub] Auto-test flow failed for ${target.agent.orcaSessionId}: ${msg}`);
        this.autoTestRetryAfter.set(target.agent.orcaSessionId, Date.now() + 90_000);
        this.setSessionAutoTestState(
          target.agent.orcaSessionId,
          target.fingerprint,
          hashMessageText(target.agent.lastAssistantMessage),
          {
            status: 'error',
            canAutoTest: false,
            judgmentReason: `自動テスト処理エラー: ${msg.slice(0, 140)}`,
            summary: `自動テストを実行できませんでした (${msg.slice(0, 120)})`,
            bugs: [],
            reportedToOrca: false,
            reportRound: 0,
            commandSummary: [],
            messageHash: hashMessageText(target.agent.lastAssistantMessage),
            updatedAt: new Date().toISOString(),
          },
        );
      }
    } finally {
      this.autoTestBusy = false;
    }

    if (!this.closed && candidates.length > 1) {
      setTimeout(() => void this.scheduleAutoTestForNewReplies(), 800);
    }
  }

  private async scheduleHumanActionAnalysis(prioritySessionId?: string): Promise<void> {
    if (this.closed || this.analysisBusy || !this.isRunnerConnected()) return;
    if (this.runnerStatus.activeTaskId) return;
    const now = Date.now();
    if (now < this.globalLlmBackoffUntil) return;

    const linkedTaskSessions = new Set(
      this.db
        .listTasks()
        .map((t) => t.orcaSessionId)
        .filter((id): id is string => Boolean(id)),
    );

    const candidates: Array<{ agent: OrcaAgentSummary; fingerprint: string; priority: number }> = [];
    for (const proj of this.orcaOverview.projects) {
      if (proj.name === '~' && proj.totalAgentCount === 0) continue;
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (agent.state === 'working') continue;
          if (!agent.lastAssistantMessage || !agent.lastAssistantMessage.trim()) continue;
          if (this.isSessionDismissed(agent)) continue;
          const isPriority = agent.orcaSessionId === prioritySessionId;
          const isRelevant =
            isPriority ||
            agent.needsAttention ||
            agent.unread ||
            linkedTaskSessions.has(agent.orcaSessionId) ||
            now - (agent.updatedAt || 0) < 12 * 3600_000;
          if (!isRelevant) continue;

          const fingerprint = this.getOverviewFingerprint(agent);
          const cached = this.humanActionCache.get(agent.orcaSessionId);
          if (cached && cached.overviewFingerprint === fingerprint) continue;

          const retryAt = this.humanActionRetryAfter.get(agent.orcaSessionId) ?? 0;
          if (!isPriority && now < retryAt) continue;

          candidates.push({
            agent,
            fingerprint,
            priority: isPriority ? 0 : agent.needsAttention ? 1 : 2,
          });
        }
      }
    }

    if (candidates.length === 0) return;
    candidates.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return (b.agent.updatedAt || 0) - (a.agent.updatedAt || 0);
    });

    this.analysisBusy = true;
    try {
      const target = candidates[0];
      try {
        await this.analyzeSessionHumanAction(target.agent.orcaSessionId, false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[hub] Human action LLM analysis skipped for ${target.agent.orcaSessionId}: ${msg}`);
        this.humanActionRetryAfter.set(target.agent.orcaSessionId, Date.now() + 90_000);
        if (/モデルが見つかりません|fetch failed|ECONNREFUSED|タイムアウト|接続できません|HTTP 401|HTTP 403|API token/i.test(msg)) {
          this.globalLlmBackoffUntil = Date.now() + 60_000;
        }
      }
    } finally {
      this.analysisBusy = false;
    }

    // Continue with next pending candidate if any remain and no backoff triggered
    if (!this.closed && candidates.length > 1 && Date.now() >= this.globalLlmBackoffUntil) {
      setTimeout(() => void this.scheduleHumanActionAnalysis(), 500);
    }
  }

  isRunnerConnected(): boolean {
    return this.runnerSocket !== null && this.runnerSocket.readyState === WebSocket.OPEN;
  }

  broadcastUi(msg: UiWsMessage): void {
    const payload = JSON.stringify(msg);
    for (const client of this.uiClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  emitTaskUpdated(task: Task): void {
    this.broadcastUi({ type: 'task_updated', task });
  }

  emitTaskDeleted(taskId: string): void {
    this.broadcastUi({ type: 'task_deleted', taskId });
  }

  emitIterationUpdated(iteration: TaskIteration): void {
    this.broadcastUi({ type: 'iteration_updated', iteration });
  }

  emitTaskEvent(event: TaskEvent): void {
    this.broadcastUi({ type: 'task_event', event });
  }

  emitSettingsUpdated(settings: AppSettings): void {
    this.broadcastUi({ type: 'settings_updated', settings });
    this.globalLlmBackoffUntil = 0;
    this.humanActionRetryAfter.clear();
    void this.scheduleHumanActionAnalysis();
  }

  private sendJson(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  sendToRunner(msg: ServerToRunnerMessage): boolean {
    if (!this.runnerSocket || this.runnerSocket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.runnerSocket.send(JSON.stringify(msg));
    return true;
  }

  cancelTaskOnRunner(taskId: string): boolean {
    return this.sendToRunner({ type: 'cancel_task', taskId });
  }

  callRunnerRpc<T>(
    method: RunnerRpcMethod,
    payload: unknown,
    timeoutMs = 120_000,
  ): Promise<T> {
    if (!this.isRunnerConnected()) {
      return Promise.reject(new Error('TUF01 Runner が未接続です。Windows PC で Runner を起動してください。'));
    }

    const requestId = crypto.randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(requestId);
        reject(new Error(`Runner RPC (${method}) がタイムアウトしました。`));
      }, timeoutMs);

      this.pendingRpcs.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const ok = this.sendToRunner({
        type: 'rpc_request',
        requestId,
        method,
        payload,
      });

      if (!ok) {
        clearTimeout(timer);
        this.pendingRpcs.delete(requestId);
        reject(new Error('Runner への送信に失敗しました。'));
      }
    });
  }

  private rejectAllPendingRpcs(reason: string): void {
    for (const [id, pending] of this.pendingRpcs) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingRpcs.delete(id);
    }
  }

  tryDispatchNext(): void {
    if (this.dispatchLock) return;
    if (!this.isRunnerConnected()) return;
    if (this.runnerStatus.activeTaskId) return;

    const settings = this.db.getSettings();
    let next = this.db.nextQueuedTask();
    let forcedMode: RunTaskMode | null = null;

    if (!next && settings.autoDetectEnabled) {
      const candidate = this.db.nextAutoDetectTask(new Date().toISOString());
      if (candidate) {
        const isMemoUpdate =
          Boolean(candidate.lastProcessedMemo) &&
          Boolean(candidate.localPath || candidate.orcaWorktreeId) &&
          candidate.memo.trim() !== (candidate.lastProcessedMemo ?? '').trim();

        forcedMode = isMemoUpdate ? 'auto_update' : 'auto_detect';
        next = this.db.patchTask(candidate.id, {
          status: 'queued',
          detectAfter: null,
          lastError: null,
        });
        if (next) {
          this.emitTaskUpdated(next);
          const ev = this.db.addEvent(
            next.id,
            'info',
            'autopilot',
            isMemoUpdate
              ? 'メモへの追記を自動検知しました。ローカルLLMが変更点を仕様化してOrcaへ伝えます。'
              : '新しいメモを自動検知しました。ローカルLLMが内容を読み取り、適切なOrcaプロジェクトへ振り分けます。',
          );
          this.emitTaskEvent(ev);
        }
      }
    }

    if (!next) return;

    this.dispatchLock = true;
    void this.dispatchTaskWithMemory(next, settings, forcedMode).finally(() => {
      this.dispatchLock = false;
    });
  }

  private async dispatchTaskWithMemory(
    next: Task,
    settings: AppSettings,
    forcedMode: RunTaskMode | null,
  ): Promise<void> {
    if (!this.isRunnerConnected() || this.runnerStatus.activeTaskId) return;

    let mode: RunTaskMode = forcedMode ?? 'full';
    let userFeedback: string | undefined;

    if (!forcedMode) {
      if (next.pendingUserFeedback && (next.localPath || next.orcaWorktreeId)) {
        mode = 'continue_feedback';
        userFeedback = next.pendingUserFeedback;
      } else if (next.specOnly && !next.specJson) {
        mode = 'spec_only';
      }
    }

    const memoryContext = await this.recallMemoryContext(
      `${next.targetOrcaRepoName || next.projectSlug || ''} ${next.title} ${next.memo} ${userFeedback || ''}`,
    );

    if (!this.isRunnerConnected() || this.runnerStatus.activeTaskId) return;

    const sent = this.sendToRunner({
      type: 'run_task',
      task: next,
      settings,
      mode,
      userFeedback,
      memoryContext: memoryContext || null,
    });

    if (sent) {
      this.runnerStatus.activeTaskId = next.id;
      this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
      const ev = this.db.addEvent(
        next.id,
        'info',
        'dispatch',
        memoryContext
          ? `TUF01 Runner (${this.runnerStatus.hostname ?? 'worker'}) にジョブを送信しました（Mem0 の記憶を参照）。`
          : `TUF01 Runner (${this.runnerStatus.hostname ?? 'worker'}) にジョブを送信しました。`,
      );
      this.emitTaskEvent(ev);
    }
  }

  private handleRunnerMessage(msg: RunnerToServerMessage): void {
    switch (msg.type) {
      case 'hello': {
        this.runnerStatus = {
          connected: true,
          runnerId: msg.runnerId,
          hostname: msg.hostname,
          platform: msg.platform,
          orcaReady: msg.orcaReady,
          ghReady: msg.ghReady,
          installedAgents: msg.installedAgents,
          activeTaskId: msg.activeTaskId,
          lastHeartbeatAt: new Date().toISOString(),
        };
        this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
        if (msg.orcaOverview) {
          this.setOrcaOverview(msg.orcaOverview);
        }
        this.autonomy.notifyRunnerConnected();
        this.tryDispatchNext();
        break;
      }
      case 'heartbeat': {
        this.runnerStatus = {
          ...this.runnerStatus,
          connected: true,
          orcaReady: msg.orcaReady,
          ghReady: msg.ghReady,
          installedAgents: msg.installedAgents,
          activeTaskId: msg.activeTaskId,
          lastHeartbeatAt: new Date().toISOString(),
        };
        this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
        if (msg.orcaOverview) {
          this.setOrcaOverview(msg.orcaOverview);
        }
        if (!msg.activeTaskId) {
          this.tryDispatchNext();
        }
        break;
      }
      case 'orca_overview': {
        this.setOrcaOverview(msg.overview);
        break;
      }
      case 'task_patch': {
        const updated = this.db.patchTask(msg.taskId, msg.patch);
        if (updated) {
          this.emitTaskUpdated(updated);
        }
        break;
      }
      case 'task_event': {
        const ev = this.db.addEvent(msg.taskId, msg.level, msg.phase, msg.message);
        this.emitTaskEvent(ev);
        break;
      }
      case 'iteration_upsert': {
        const saved = this.db.upsertIteration(msg.iteration);
        this.emitIterationUpdated(saved);
        if (saved.testReport || saved.feedback) {
          this.autonomy.recalculateProposalEffectiveness(true);
        }
        break;
      }
      case 'task_finished': {
        const patch: Partial<Task> = {
          status: msg.finalStatus,
          pendingUserFeedback: null,
        };
        if (msg.error !== undefined) {
          patch.lastError = msg.error;
        }
        const updated = this.db.patchTask(msg.taskId, patch);
        if (updated) {
          this.emitTaskUpdated(updated);
          this.autonomy.onTaskFinished(updated);
        }
        if (this.runnerStatus.activeTaskId === msg.taskId) {
          this.runnerStatus.activeTaskId = null;
          this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
        }
        // Check if another task is waiting in queue
        setTimeout(() => this.tryDispatchNext(), 300);
        break;
      }
      case 'rpc_response': {
        const pending = this.pendingRpcs.get(msg.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(msg.requestId);
        if (msg.ok) {
          pending.resolve(msg.result);
        } else {
          pending.reject(new Error(msg.error || 'Runner RPC failed'));
        }
        break;
      }
    }
  }

  /**
   * Recover tasks that were left in mid-flight active states across a server restart.
   */
  recoverStaleActiveTasks(): void {
    const tasks = this.db.listTasks();
    for (const task of tasks) {
      if (ACTIVE_TASK_STATUSES.has(task.status) && task.status !== 'queued') {
        this.db.patchTask(task.id, {
          status: 'needs_review',
          lastError: 'サーバー再起動により進行中ジョブが中断されました。再開ボタンから再実行できます。',
        });
      }
    }
  }

  close(): void {
    this.closed = true;
    clearInterval(this.watchTimer);
    this.autonomy.close();
    this.rejectAllPendingRpcs('サーバー終了');
    for (const client of this.uiClients) {
      try {
        client.terminate();
      } catch {
        // ignore
      }
    }
    this.uiClients.clear();
    if (this.runnerSocket) {
      try {
        this.runnerSocket.terminate();
      } catch {
        // ignore
      }
      this.runnerSocket = null;
    }
    this.uiWss.close();
    this.runnerWss.close();
  }
}
