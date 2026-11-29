import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ACTIVE_TASK_STATUSES,
  EMPTY_ORCA_OVERVIEW,
  hashMessageText,
  type AppSettings,
  type HumanActionPlan,
  type OrcaAgentSummary,
  type OrcaOverview,
  type OrcaSessionTranscript,
  type RunTaskMode,
  type RunnerRpcMethod,
  type RunnerStatus,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
  type Task,
  type TaskEvent,
  type TaskIteration,
  type UiWsMessage,
} from '@tododone/shared';
import type { AppDatabase } from './db.js';
import { analyzeHumanActionViaServer } from './llm.js';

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

interface DismissedQuestionsState {
  sessions: Record<string, string>;
  inbox: Record<string, boolean>;
}

const DISMISSED_KV_KEY = 'dismissed_questions_v1';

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
  private globalLlmBackoffUntil = 0;
  private analysisBusy = false;
  private closed = false;
  private dismissed: DismissedQuestionsState = { sessions: {}, inbox: {} };

  constructor(
    private db: AppDatabase,
    private runnerToken: string,
  ) {
    this.dismissed = this.loadDismissedState();
    this.uiWss = new WebSocketServer({ noServer: true });
    this.runnerWss = new WebSocketServer({ noServer: true });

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
    const fp = agent ? this.getOverviewFingerprint(agent) : '*';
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

  private isSessionDismissed(agent: Pick<OrcaAgentSummary, 'orcaSessionId' | 'state' | 'updatedAt' | 'lastAssistantMessage'>): boolean {
    if (agent.state === 'working') return false;
    const saved = this.dismissed.sessions[agent.orcaSessionId];
    if (!saved) return false;
    return saved === '*' || saved === this.getOverviewFingerprint(agent);
  }

  private getOverviewFingerprint(agent: Pick<OrcaAgentSummary, 'updatedAt' | 'lastAssistantMessage'>): string {
    return hashMessageText(`${agent.updatedAt || 0}:${(agent.lastAssistantMessage ?? '').trim()}`);
  }

  private decorateOverviewWithHumanActions(overview: OrcaOverview): OrcaOverview {
    const visibleInbox = overview.inboxQuestions.filter((q) => !this.dismissed.inbox[q.id]);
    let totalAttention = visibleInbox.length;
    const projects = overview.projects.map((proj) => {
      let projAttention = 0;
      const worktrees = proj.worktrees.map((wt) => {
        const agents = wt.agents.map((agent) => {
          const fp = this.getOverviewFingerprint(agent);

          if (this.isSessionDismissed(agent)) {
            return {
              ...agent,
              needsAttention: false,
              unread: false,
              attentionReason: null,
              humanAction: null,
              extractedQuestion: null,
            };
          }

          const cached = this.humanActionCache.get(agent.orcaSessionId);
          const matchesCache =
            cached &&
            (cached.overviewFingerprint === fp ||
              cached.fullHash === hashMessageText(agent.lastAssistantMessage));

          if (matchesCache && cached && agent.state !== 'working') {
            const plan = cached.plan;
            const needsAttention =
              plan.needsHumanAction || agent.state === 'blocked' || agent.state === 'waiting';
            if (needsAttention) projAttention += 1;
            return {
              ...agent,
              needsAttention,
              attentionReason: plan.needsHumanAction ? plan.headline : agent.attentionReason,
              humanAction: plan,
              extractedQuestion: plan.needsHumanAction
                ? { summary: plan.summary, options: plan.options }
                : agent.extractedQuestion,
            };
          }

          if (agent.needsAttention) projAttention += 1;
          return agent;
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
    const decorated = this.decorateOverviewWithHumanActions(overview);
    this.orcaOverview = decorated;
    this.broadcastUi({ type: 'orca_overview', overview: decorated });
    void this.scheduleHumanActionAnalysis();
  }

  enrichTranscriptWithHumanAction(transcript: OrcaSessionTranscript): OrcaSessionTranscript {
    const cached = this.humanActionCache.get(transcript.orcaSessionId);
    const lastAssistant = [...transcript.entries]
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text);
    const fullHash = hashMessageText(lastAssistant?.text);
    if (cached && cached.fullHash === fullHash) {
      return {
        ...transcript,
        humanAction: cached.plan,
        extractedQuestion: cached.plan.needsHumanAction
          ? { summary: cached.plan.summary, options: cached.plan.options }
          : transcript.extractedQuestion,
      };
    }
    if (transcript.state !== 'working' && lastAssistant?.text) {
      void this.scheduleHumanActionAnalysis(transcript.orcaSessionId);
    }
    return transcript;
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
    const input = {
      projectName: transcript.repo || existingAgent?.repo || 'プロジェクト',
      sessionTitle: transcript.title || existingAgent?.title || null,
      assistantMessage: lastAssistant.text,
      recentUserMessage: lastUser?.text ?? null,
      messageHash: fullHash,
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
    return result.plan;
  }

  private findAgentInOverview(sessionId: string): OrcaAgentSummary | null {
    for (const proj of this.orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (agent.orcaSessionId === sessionId) return agent;
        }
      }
    }
    return null;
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
    try {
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

      const sent = this.sendToRunner({
        type: 'run_task',
        task: next,
        settings,
        mode,
        userFeedback,
      });

      if (sent) {
        this.runnerStatus.activeTaskId = next.id;
        this.broadcastUi({ type: 'runner_status', runner: this.getRunnerStatus() });
        const ev = this.db.addEvent(
          next.id,
          'info',
          'dispatch',
          `TUF01 Runner (${this.runnerStatus.hostname ?? 'worker'}) にジョブを送信しました。`,
        );
        this.emitTaskEvent(ev);
      }
    } finally {
      this.dispatchLock = false;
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
