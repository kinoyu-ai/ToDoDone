import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractHumanActionHeuristic,
  extractQuestionFromMessage,
  hashMessageText,
  sanitizePromptForOrca,
  type InstalledAgentInfo,
  type OrcaAgentSummary,
  type OrcaInboxQuestion,
  type OrcaOverview,
  type OrcaProjectSummary,
  type OrcaSendMessageResult,
  type OrcaSessionTranscript,
  type OrcaTranscriptEntry,
  type OrcaWorktreeSummary,
} from '@tododone/shared';
import { runProcess } from './exec.js';

const ORCA_BIN = process.env.ORCA_BIN || (process.platform === 'win32' ? 'orca.exe' : 'orca');

// Strip inherited agent-session identity variables so standalone runner CLI calls
// never spoof whichever Orca chat started the runner process.
const CLEAN_ORCA_ENV_OVERRIDES: NodeJS.ProcessEnv = {
  ORCA_AGENT_SESSION_ID: undefined,
  ORCA_AGENT_SESSION_SPAWN_TOKEN: undefined,
  ORCA_SESSION_ID: undefined,
  ORCA_PANE_KEY: undefined,
  ORCA_DISPATCH_ID: undefined,
  ORCA_RUN_ID: undefined,
  ORCA_TASK_ID: undefined,
  ORCA_STRUCTURED_SESSION: undefined,
  ORCA_CHAT_SCRATCH_DIR: undefined,
};

interface OrcaEnvelope<T = unknown> {
  ok?: boolean;
  result?: T;
  error?: { message?: string; code?: string } | string;
}

async function runOrcaJson<T>(
  args: string[],
  timeoutMs = 30_000,
): Promise<{ ok: boolean; result?: T; rawStdout: string; rawStderr: string; errorMessage?: string }> {
  const fullArgs = args.includes('--json') ? args : [...args, '--json'];
  const res = await runProcess(ORCA_BIN, fullArgs, { timeoutMs, env: CLEAN_ORCA_ENV_OVERRIDES });
  const combinedErr = (res.stderr || res.stdout).trim();

  if (!res.stdout.trim()) {
    return {
      ok: false,
      rawStdout: res.stdout,
      rawStderr: res.stderr,
      errorMessage: combinedErr || `orca ${args.slice(0, 2).join(' ')} が空の出力で終了しました (code=${res.exitCode})`,
    };
  }

  try {
    const parsed = JSON.parse(res.stdout) as OrcaEnvelope<T>;
    if (parsed.ok === false) {
      const errMsg =
        typeof parsed.error === 'string'
          ? parsed.error
          : parsed.error?.message || combinedErr || 'Orca CLI returned ok=false';
      return { ok: false, rawStdout: res.stdout, rawStderr: res.stderr, errorMessage: errMsg };
    }
    return {
      ok: res.exitCode === 0 || parsed.ok === true,
      result: parsed.result !== undefined ? parsed.result : (parsed as unknown as T),
      rawStdout: res.stdout,
      rawStderr: res.stderr,
      errorMessage: res.exitCode === 0 ? undefined : combinedErr,
    };
  } catch {
    return {
      ok: res.exitCode === 0,
      rawStdout: res.stdout,
      rawStderr: res.stderr,
      errorMessage: res.exitCode === 0 ? undefined : combinedErr,
    };
  }
}

export async function checkOrcaReady(): Promise<boolean> {
  const res = await runOrcaJson<{
    runtimeReachable?: boolean;
    runtime?: { reachable?: boolean; state?: string };
  }>(['status'], 10_000);
  if (!res.ok) return false;
  if (typeof res.result?.runtime?.reachable === 'boolean') {
    return res.result.runtime.reachable;
  }
  if (typeof res.result?.runtimeReachable === 'boolean') {
    return res.result.runtimeReachable;
  }
  return /runtimeReachable:\s*true/i.test(res.rawStdout);
}

export async function listInstalledOrcaAgents(): Promise<InstalledAgentInfo[]> {
  const res = await runProcess(ORCA_BIN, ['agent', 'installed'], {
    timeoutMs: 10_000,
    env: CLEAN_ORCA_ENV_OVERRIDES,
  });
  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return [
      { id: 'antigravity', label: 'Antigravity', isDefault: true },
      { id: 'claude', label: 'Claude' },
      { id: 'codex', label: 'Codex' },
    ];
  }

  const agents: InstalledAgentInfo[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s+(.+)$/);
    if (!match) continue;
    const id = match[1];
    const rawLabel = match[2].trim();
    const isDefault = /\(default\)/i.test(rawLabel);
    const label = rawLabel.replace(/\s*\(default\)\s*/i, '').trim() || id;
    agents.push({ id, label, isDefault });
  }
  return agents.length > 0
    ? agents
    : [{ id: 'antigravity', label: 'Antigravity', isDefault: true }];
}

export async function registerRepoInOrca(
  localPath: string,
): Promise<{ repoId: string; worktreeId: string }> {
  const normalizedPath = localPath.replace(/\\/g, '/');
  const addRes = await runOrcaJson<{
    repo?: { id?: string };
    id?: string;
    repoId?: string;
    worktree?: { id?: string };
  }>(['repo', 'add', '--path', normalizedPath, '--kind', 'git'], 25_000);

  if (!addRes.ok) {
    throw new Error(`Orcaへのリポジトリ登録に失敗しました: ${addRes.errorMessage}`);
  }

  let repoId = addRes.result?.repo?.id ?? addRes.result?.repoId ?? addRes.result?.id ?? '';

  if (!repoId) {
    const listRes = await runOrcaJson<{
      repos?: Array<{ id: string; path: string }>;
    }>(['repo', 'list'], 15_000);
    const found = listRes.result?.repos?.find(
      (r) => r.path.replace(/\\/g, '/').toLowerCase() === normalizedPath.toLowerCase(),
    );
    if (found) repoId = found.id;
  }

  if (!repoId) {
    throw new Error('Orcaへ登録したリポジトリIDを特定できませんでした。');
  }

  // Wait briefly for Orca to index the main worktree
  let worktreeId = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const wtRes = await runOrcaJson<{
      worktrees?: Array<{ id: string; path: string; isMainWorktree?: boolean }>;
    }>(['worktree', 'list', '--repo', `id:${repoId}`], 15_000);
    const wts = wtRes.result?.worktrees ?? [];
    const main =
      wts.find((w) => w.isMainWorktree) ??
      wts.find((w) => w.path.replace(/\\/g, '/').toLowerCase() === normalizedPath.toLowerCase()) ??
      wts[0];
    if (main?.id) {
      worktreeId = main.id;
      break;
    }
    await new Promise((r) => setTimeout(r, 800));
  }

  if (!worktreeId) {
    worktreeId = `${repoId}::${normalizedPath}`;
  }

  return { repoId, worktreeId };
}

export interface AgentLaunchInfo {
  surface: 'chat' | 'terminal';
  handle: string;
  sessionId: string | null;
}

function extractSessionId(raw: string | undefined | null): string | null {
  if (!raw) return null;
  if (raw.startsWith('orca_session_id:')) {
    return raw.slice('orca_session_id:'.length);
  }
  return null;
}

export async function launchOrcaAgent(params: {
  agent: string;
  worktreeId: string;
  prompt: string;
}): Promise<AgentLaunchInfo> {
  const cleanPrompt = sanitizePromptForOrca(params.prompt) || params.prompt.trim();
  const res = await runOrcaJson<{
    launch?: {
      outcome?: { kind?: string; handle?: string; sessionId?: string };
      sessionId?: string;
    };
    outcome?: { kind?: string; handle?: string; sessionId?: string };
    sessionId?: string;
    agentTerminalHandle?: string;
  }>(
    [
      'agent',
      'launch',
      '--agent',
      params.agent,
      '--worktree',
      `id:${params.worktreeId}`,
      '--prompt',
      cleanPrompt,
    ],
    45_000,
  );

  if (!res.ok) {
    throw new Error(`Orcaエージェント (${params.agent}) の起動に失敗しました: ${res.errorMessage}`);
  }

  const launch = res.result?.launch ?? res.result;
  const outcome = launch?.outcome;
  const kindRaw = outcome?.kind ?? '';
  const surface: 'chat' | 'terminal' = kindRaw === 'terminal' ? 'terminal' : 'chat';
  const handle = outcome?.handle ?? res.result?.agentTerminalHandle ?? '';
  const sessionId =
    extractSessionId(handle) ??
    extractSessionId(outcome?.sessionId) ??
    outcome?.sessionId ??
    launch?.sessionId ??
    null;

  if (!handle && !sessionId) {
    // Fallback lookup from agent list
    const listed = await findLatestAgentInWorktree(params.worktreeId);
    if (listed) {
      return {
        surface: listed.kind === 'terminal' ? 'terminal' : 'chat',
        handle: listed.kind === 'chat' ? `orca_session_id:${listed.orcaSessionId}` : listed.orcaSessionId,
        sessionId: listed.orcaSessionId,
      };
    }
    throw new Error('Orcaエージェントを起動しましたが、セッションハンドルを取得できませんでした。');
  }

  return {
    surface,
    handle: handle || `orca_session_id:${sessionId}`,
    sessionId,
  };
}

export async function sendFeedbackToOrcaAgent(params: {
  agent: string;
  worktreeId: string;
  handle: string | null;
  sessionId: string | null;
  subject: string;
  bodyFilePath: string;
  fallbackPrompt: string;
  onLog?: (msg: string) => void;
}): Promise<AgentLaunchInfo> {
  const target =
    params.handle || (params.sessionId ? `orca_session_id:${params.sessionId}` : null);

  if (target) {
    // Prefer direct `orca agent send` for chat sessions so no agent-mail envelope/subject leaks into the prompt.
    if (target.startsWith('orca_session_id:')) {
      const cleanDirect = sanitizePromptForOrca(params.fallbackPrompt) || params.fallbackPrompt.trim();
      if (cleanDirect.length > 0 && cleanDirect.length <= 16_000) {
        const directRes = await runOrcaJson<{ requestId?: string; messageId?: string; id?: string }>(
          ['agent', 'send', '--id', target, '--text', cleanDirect],
          30_000,
        );
        if (directRes.ok) {
          return {
            surface: 'chat',
            handle: target,
            sessionId: extractSessionId(target) ?? params.sessionId,
          };
        }
      }
    }

    const sendRes = await runOrcaJson<{ messageId?: string; id?: string }>(
      [
        'orchestration',
        'send',
        '--to',
        target,
        '--type',
        'dispatch',
        '--subject',
        params.subject,
        '--body-file',
        path.resolve(params.bodyFilePath),
      ],
      30_000,
    );

    if (sendRes.ok) {
      return {
        surface: target.startsWith('orca_session_id:') ? 'chat' : 'terminal',
        handle: target,
        sessionId: extractSessionId(target) ?? params.sessionId,
      };
    }
    params.onLog?.(
      `既存セッションへの追送に失敗したため、新しいOrcaセッションでフィードバックを継続します (${sendRes.errorMessage ?? 'send failed'})`,
    );
  }

  return await launchOrcaAgent({
    agent: params.agent,
    worktreeId: params.worktreeId,
    prompt: params.fallbackPrompt,
  });
}

interface OrcaAgentRow {
  orcaSessionId: string;
  kind: 'chat' | 'terminal';
  agent: string;
  state: 'working' | 'blocked' | 'waiting' | 'done' | string;
  worktreeId: string;
  workspace?: string;
  repo?: string;
  title?: string;
  paneKey?: string;
  lastAssistantMessage?: string | null;
  updatedAt?: number;
}

export async function findLatestAgentInWorktree(worktreeId: string): Promise<OrcaAgentRow | null> {
  const res = await runOrcaJson<{ agents?: OrcaAgentRow[] }>(
    ['agent', 'list', '--worktree', `id:${worktreeId}`],
    15_000,
  );
  const list = res.result?.agents ?? [];
  if (list.length === 0) return null;
  list.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return list[0];
}

export async function getAgentState(sessionId: string): Promise<OrcaAgentRow | null> {
  const fullId = sessionId.startsWith('orca_session_id:') ? sessionId : `orca_session_id:${sessionId}`;
  const res = await runOrcaJson<{ places?: OrcaAgentRow[] }>(['agent', 'show', fullId], 15_000);
  if (!res.ok) return null;
  return res.result?.places?.[0] ?? null;
}

export async function readAgentSummary(sessionId: string): Promise<string | null> {
  const fullId = sessionId.startsWith('orca_session_id:') ? sessionId : `orca_session_id:${sessionId}`;
  const res = await runOrcaJson<{
    entries?: Array<{
      kind?: string;
      role?: string;
      text?: string;
      content?: string;
      message?: string;
    }>;
  }>(['agent', 'read', fullId, '--limit', '15'], 15_000);

  if (!res.ok || !Array.isArray(res.result?.entries)) {
    return null;
  }

  // Extract latest assistant / text entries
  const texts: string[] = [];
  for (const entry of res.result.entries) {
    const isAssistant =
      entry.role === 'assistant' ||
      entry.kind === 'assistant' ||
      entry.kind === 'message' ||
      entry.kind === 'text';
    const body = entry.text ?? entry.content ?? entry.message ?? '';
    if (isAssistant && typeof body === 'string' && body.trim()) {
      texts.push(body.trim());
    }
  }
  if (texts.length === 0) return null;
  return texts.slice(-2).join('\n\n').slice(0, 4000);
}

export async function updateWorktreeComment(worktreeId: string, comment: string, status?: string): Promise<void> {
  const args = ['worktree', 'set', '--worktree', `id:${worktreeId}`, '--comment', comment.slice(0, 140)];
  if (status) {
    args.push('--workspace-status', status);
  }
  await runOrcaJson(args, 10_000).catch(() => {
    // Best-effort status sync to Orca sidebar
  });
}

export interface WaitTurnResult {
  completed: boolean;
  cancelled: boolean;
  timedOut: boolean;
  sessionId: string | null;
  summary: string | null;
}

export async function waitForAgentTurnComplete(params: {
  worktreeId: string;
  sessionId: string | null;
  handle: string;
  surface: 'chat' | 'terminal';
  baselineUpdatedAt: number;
  timeoutMs: number;
  isCancelled: () => boolean;
  onBlockedChange?: (blocked: boolean) => void;
  onLog?: (msg: string) => void;
}): Promise<WaitTurnResult> {
  const started = Date.now();
  let sessionId = params.sessionId;
  let sawWorking = false;
  let sawProgress = false;
  let stableDoneCount = 0;
  let blockedReported = false;
  let lastLoggedState = '';

  while (Date.now() - started < params.timeoutMs) {
    if (params.isCancelled()) {
      return { completed: false, cancelled: true, timedOut: false, sessionId, summary: null };
    }

    if (!sessionId) {
      const latest = await findLatestAgentInWorktree(params.worktreeId);
      if (latest?.orcaSessionId) {
        sessionId = latest.orcaSessionId;
      }
    }

    if (sessionId) {
      const place = await getAgentState(sessionId);
      if (place) {
        const state = place.state;
        const updatedAt = place.updatedAt ?? 0;

        if (state !== lastLoggedState) {
          lastLoggedState = state;
          params.onLog?.(`Orcaエージェント状態: ${state}`);
        }

        if (updatedAt > params.baselineUpdatedAt) {
          sawProgress = true;
        }

        if (state === 'working') {
          sawWorking = true;
          stableDoneCount = 0;
          if (blockedReported) {
            blockedReported = false;
            params.onBlockedChange?.(false);
          }
        } else if (state === 'blocked') {
          stableDoneCount = 0;
          if (!blockedReported) {
            blockedReported = true;
            params.onBlockedChange?.(true);
            params.onLog?.('Orcaエージェントが確認・入力待ち (blocked) です。Orca上で確認してください。');
          }
        } else if (state === 'done' || state === 'waiting') {
          if (blockedReported) {
            blockedReported = false;
            params.onBlockedChange?.(false);
          }
          const elapsed = Date.now() - started;
          if (sawWorking || sawProgress || elapsed > 30_000) {
            stableDoneCount++;
            // Require two consecutive non-working checks to avoid catching brief inter-tool gaps
            if (stableDoneCount >= 2) {
              const transcript = await readAgentSummary(sessionId);
              const summary = transcript || place.lastAssistantMessage || null;
              return {
                completed: true,
                cancelled: false,
                timedOut: false,
                sessionId,
                summary,
              };
            }
          }
        }
      }
    } else if (params.surface === 'terminal' && params.handle.startsWith('term_')) {
      // Fallback for terminal agents before they report an Orca session ID
      const waitRes = await runOrcaJson<{ matched?: boolean }>(
        ['terminal', 'wait', '--terminal', params.handle, '--for', 'tui-idle', '--timeout-ms', '15000'],
        20_000,
      );
      if (waitRes.ok && waitRes.result?.matched && Date.now() - started > 20_000) {
        const readRes = await runOrcaJson<{ content?: string; screen?: string }>(
          ['terminal', 'read', '--terminal', params.handle, '--screen'],
          10_000,
        );
        const screenText = readRes.result?.screen ?? readRes.result?.content ?? null;
        return {
          completed: true,
          cancelled: false,
          timedOut: false,
          sessionId: null,
          summary: screenText ? screenText.slice(-3000) : null,
        };
      }
    }

    await new Promise((r) => setTimeout(r, 4000));
  }

  return { completed: false, cancelled: false, timedOut: true, sessionId, summary: null };
}

export interface OrcaBrowserProbe {
  snapshot: string | null;
  consoleErrors: string[];
}

/**
 * Best-effort headless browser snapshot + JS console error check via Orca's embedded browser
 * so the local LLM can inspect actual rendered UI controls, text, and runtime errors.
 */
export async function probeUrlWithOrcaBrowser(
  url: string,
  worktreeId?: string | null,
): Promise<OrcaBrowserProbe | null> {
  const createArgs = ['tab', 'create', '--url', url];
  if (worktreeId) {
    createArgs.push('--worktree', `id:${worktreeId}`);
  }
  const created = await runOrcaJson<{ browserPageId?: string; pageId?: string; id?: string }>(
    createArgs,
    15_000,
  );
  if (!created.ok) return null;

  const pageId = created.result?.browserPageId ?? created.result?.pageId ?? created.result?.id;
  if (!pageId) return null;

  try {
    await runOrcaJson(['wait', '--page', pageId, '--timeout', '3500'], 10_000);
    const snap = await runProcess(ORCA_BIN, ['snapshot', '--page', pageId], {
      timeoutMs: 15_000,
      env: CLEAN_ORCA_ENV_OVERRIDES,
    });
    const consoleRes = await runOrcaJson<{
      entries?: Array<{ level?: string; type?: string; text?: string; message?: string }>;
    }>(['console', '--page', pageId], 10_000).catch(() => ({ ok: false as const, result: undefined }));

    const consoleErrors: string[] = [];
    const entries = Array.isArray(consoleRes.result?.entries) ? consoleRes.result!.entries! : [];
    for (const entry of entries) {
      const lvl = String(entry.level ?? entry.type ?? '').toLowerCase();
      if (lvl === 'error' || lvl === 'pageerror' || lvl === 'exception') {
        const msg = String(entry.text ?? entry.message ?? '').trim();
        if (msg) consoleErrors.push(msg.slice(0, 300));
      }
      if (consoleErrors.length >= 8) break;
    }

    const snapshot = snap.exitCode === 0 && snap.stdout.trim() ? snap.stdout.trim().slice(0, 6000) : null;
    if (!snapshot && consoleErrors.length === 0) return null;
    return { snapshot, consoleErrors };
  } finally {
    await runOrcaJson(['tab', 'close', '--page', pageId], 8_000).catch(() => {
      // ignore close failures
    });
  }
}

// ------------------------------------------------------------------
// Live Orca Projects, Sessions, Transcript & Interactive Q&A Reply
// ------------------------------------------------------------------

interface RawOrcaRepo {
  id: string;
  path: string;
  displayName?: string;
  kind?: 'git' | 'folder';
  gitRemoteIdentity?: { remoteUrl?: string | null };
}

interface RawWorktreePsAgent {
  paneKey?: string | null;
  address?: string | null;
  orcaSessionId?: string | null;
  state?: string;
  agentType?: string;
  prompt?: string | null;
  taskTitle?: string | null;
  displayName?: string | null;
  conversationName?: string | null;
  lastAssistantMessage?: string | null;
  updatedAt?: number;
  activity?: {
    status?: string;
    unread?: boolean;
    title?: string | null;
    sortAt?: number;
  };
}

interface RawWorktreePsRow {
  worktreeId: string;
  repoId: string;
  repo: string;
  path: string;
  branch?: string | null;
  displayName?: string;
  workspaceStatus?: string;
  comment?: string;
  isMainWorktree?: boolean;
  isActive?: boolean;
  isArchived?: boolean;
  unread?: boolean;
  lastActivityAt?: number;
  agents?: RawWorktreePsAgent[];
}

interface RawTerminalRow {
  handle?: string;
  id?: string;
  tabId?: string;
  leafId?: string;
  worktreeId?: string;
}

interface RawInboxMessage {
  id?: string;
  messageId?: string;
  type?: string;
  subject?: string;
  body?: string;
  from?: string | null;
  to?: string | null;
  createdAt?: string;
  repliedAt?: string | null;
}

function looksLikeQuestion(text: string | null | undefined): boolean {
  if (!text) return false;
  const tail = text.trim().slice(-240);
  return /[？?]\s*$|でしょうか|いかがでしょう|教えてください|どちら(?:に|が)|選んで|確認してください|よろしいですか/.test(
    tail,
  );
}

function normalizeBranch(branch: string | null | undefined): string | null {
  if (!branch) return null;
  return branch.replace(/^refs\/heads\//, '');
}

function buildTerminalHandleMap(terminals: RawTerminalRow[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of terminals) {
    const handle = t.handle ?? t.id;
    if (handle && t.tabId && t.leafId) {
      map.set(`${t.tabId}:${t.leafId}`, handle);
    }
  }
  return map;
}

const projectDescCache = new Map<string, { value: string | null; cachedAt: number }>();

function readProjectBriefDescription(projectPath: string): string | null {
  const now = Date.now();
  const cached = projectDescCache.get(projectPath);
  if (cached && now - cached.cachedAt < 5 * 60_000) {
    return cached.value;
  }

  let summary: string | null = null;
  try {
    if (fs.existsSync(projectPath) && fs.statSync(projectPath).isDirectory()) {
      // 1. Prefer SPEC.md (for ToDoDone projects) or README.md
      for (const file of ['SPEC.md', 'README.md', 'readme.md']) {
        const p = path.join(projectPath, file);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          const text = fs.readFileSync(p, 'utf8').slice(0, 1500);
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.replace(/^[#>*\-\s`]+/, '').trim())
            .filter((l) => l.length >= 4 && !/^https?:\/\//.test(l) && !/^\[!\[/.test(l));
          if (lines.length > 0) {
            summary = lines.slice(0, 4).join(' / ').slice(0, 320);
            break;
          }
        }
      }

      // 2. Fallback to package.json description
      if (!summary) {
        const pkgPath = path.join(projectPath, 'package.json');
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { description?: string };
          if (typeof pkg.description === 'string' && pkg.description.trim()) {
            summary = pkg.description.trim().slice(0, 300);
          }
        }
      }
    }
  } catch {
    // ignore unreadable dirs
  }

  projectDescCache.set(projectPath, { value: summary, cachedAt: now });
  return summary;
}

export async function getOrcaOverview(): Promise<OrcaOverview> {
  const [repoRes, psRes, agentListRes, termRes, inboxRes] = await Promise.all([
    runOrcaJson<{ repos?: RawOrcaRepo[] }>(['repo', 'list'], 15_000),
    runOrcaJson<{ worktrees?: RawWorktreePsRow[] }>(['worktree', 'ps', '--limit', '100'], 15_000),
    runOrcaJson<{ agents?: OrcaAgentRow[] }>(['agent', 'list'], 15_000),
    runOrcaJson<{ terminals?: RawTerminalRow[] }>(['terminal', 'list'], 12_000),
    runOrcaJson<{ messages?: RawInboxMessage[] }>(['orchestration', 'inbox', '--limit', '50'], 12_000),
  ]);

  const repos = repoRes.result?.repos ?? [];
  const rawWorktrees = (psRes.result?.worktrees ?? []).filter((w) => !w.isArchived);
  const rawAgentsList = agentListRes.result?.agents ?? [];
  const termHandleByPane = buildTerminalHandleMap(termRes.result?.terminals ?? []);

  // Build quick lookup from `agent list` by orcaSessionId
  const agentListById = new Map<string, OrcaAgentRow>();
  for (const row of rawAgentsList) {
    if (row.orcaSessionId) {
      agentListById.set(row.orcaSessionId, row);
    }
  }

  const projectsById = new Map<string, OrcaProjectSummary>();
  for (const r of repos) {
    const name = r.displayName || path.basename(r.path) || r.path;
    projectsById.set(r.id, {
      repoId: r.id,
      name,
      path: r.path,
      kind: r.kind === 'folder' ? 'folder' : 'git',
      description: name === '~' ? null : readProjectBriefDescription(r.path),
      remoteUrl: r.gitRemoteIdentity?.remoteUrl ?? null,
      worktrees: [],
      activeAgentCount: 0,
      attentionCount: 0,
      totalAgentCount: 0,
      lastActivityAt: 0,
    });
  }

  const seenSessionIds = new Set<string>();

  const makeAgentSummary = (params: {
    orcaSessionId: string;
    kind: 'chat' | 'terminal';
    agent: string;
    state: string;
    worktreeId: string;
    repoId: string;
    repo: string;
    workspace: string;
    title: string;
    lastPrompt: string | null;
    lastAssistantMessage: string | null;
    paneKey?: string | null;
    address?: string | null;
    unread: boolean;
    updatedAt: number;
  }): OrcaAgentSummary => {
    let replyTarget: string | null = null;
    if (params.kind === 'chat') {
      replyTarget =
        params.address && params.address.startsWith('orca_session_id:')
          ? params.address
          : `orca_session_id:${params.orcaSessionId}`;
    } else if (params.paneKey && termHandleByPane.has(params.paneKey)) {
      replyTarget = termHandleByPane.get(params.paneKey)!;
    } else if (params.address && params.address.startsWith('term_')) {
      replyTarget = params.address;
    }

    let needsAttention = false;
    let attentionReason: string | null = null;
    if (params.state === 'blocked') {
      needsAttention = true;
      attentionReason = '確認・入力待ち (blocked)';
    } else if (params.state === 'waiting') {
      needsAttention = true;
      attentionReason = '回答待ち (waiting)';
    } else if (params.unread) {
      needsAttention = true;
      attentionReason = '未読メッセージ';
    } else if (params.state === 'done' && looksLikeQuestion(params.lastAssistantMessage)) {
      needsAttention = true;
      attentionReason = '質問・確認事項あり';
    }

    const heuristicAction =
      params.state !== 'working'
        ? extractHumanActionHeuristic(params.lastAssistantMessage, hashMessageText(params.lastAssistantMessage))
        : null;

    if (heuristicAction?.completed && !heuristicAction.needsHumanAction && params.state !== 'blocked') {
      needsAttention = false;
      attentionReason = null;
    } else if (!needsAttention && heuristicAction?.needsHumanAction) {
      needsAttention = true;
      attentionReason = heuristicAction.headline;
    }

    const extractedQuestion = needsAttention
      ? extractQuestionFromMessage(params.lastAssistantMessage)
      : null;

    return {
      orcaSessionId: params.orcaSessionId,
      kind: params.kind,
      agent: params.agent,
      state: params.state,
      worktreeId: params.worktreeId,
      repoId: params.repoId,
      repo: params.repo,
      workspace: params.workspace,
      title: params.title,
      lastPrompt: params.lastPrompt,
      lastAssistantMessage: params.lastAssistantMessage,
      replyTarget,
      canReply: Boolean(replyTarget),
      needsAttention,
      attentionReason,
      extractedQuestion,
      humanAction: heuristicAction,
      unread: params.unread,
      updatedAt: params.updatedAt,
    };
  };

  for (const wt of rawWorktrees) {
    let proj = projectsById.get(wt.repoId);
    if (!proj) {
      proj = {
        repoId: wt.repoId,
        name: wt.repo || path.basename(wt.path),
        path: wt.path,
        kind: 'git',
        description: readProjectBriefDescription(wt.path),
        remoteUrl: null,
        worktrees: [],
        activeAgentCount: 0,
        attentionCount: 0,
        totalAgentCount: 0,
        lastActivityAt: 0,
      };
      projectsById.set(wt.repoId, proj);
    }

    const agents: OrcaAgentSummary[] = [];
    for (const a of wt.agents ?? []) {
      const sid = a.orcaSessionId;
      if (!sid) continue;
      seenSessionIds.add(sid);
      const fromList = agentListById.get(sid);
      const kind: 'chat' | 'terminal' =
        fromList?.kind === 'terminal' || (a.address && a.address.startsWith('term_'))
          ? 'terminal'
          : 'chat';
      const title =
        a.displayName ||
        a.taskTitle ||
        a.conversationName ||
        a.activity?.title ||
        fromList?.lastAssistantMessage?.slice(0, 60) ||
        a.prompt?.slice(0, 60) ||
        `${a.agentType || 'agent'} セッション`;

      const summary = makeAgentSummary({
        orcaSessionId: sid,
        kind,
        agent: a.agentType || fromList?.agent || 'agent',
        state: a.state || fromList?.state || 'done',
        worktreeId: wt.worktreeId,
        repoId: wt.repoId,
        repo: proj.name,
        workspace: wt.displayName || normalizeBranch(wt.branch) || 'main',
        title,
        lastPrompt: a.prompt ?? null,
        lastAssistantMessage: a.lastAssistantMessage ?? fromList?.lastAssistantMessage ?? null,
        paneKey: a.paneKey ?? null,
        address: a.address ?? null,
        unread: Boolean(a.activity?.unread || wt.unread),
        updatedAt: a.updatedAt ?? a.activity?.sortAt ?? fromList?.updatedAt ?? wt.lastActivityAt ?? 0,
      });
      agents.push(summary);
    }

    // Add any agent from `agent list` belonging to this worktree not already in `worktree ps`
    for (const extra of rawAgentsList) {
      if (extra.worktreeId === wt.worktreeId && !seenSessionIds.has(extra.orcaSessionId)) {
        seenSessionIds.add(extra.orcaSessionId);
        agents.push(
          makeAgentSummary({
            orcaSessionId: extra.orcaSessionId,
            kind: extra.kind,
            agent: extra.agent,
            state: extra.state,
            worktreeId: wt.worktreeId,
            repoId: wt.repoId,
            repo: proj.name,
            workspace: extra.workspace || wt.displayName || 'main',
            title: (extra as { title?: string }).title || `${extra.agent} セッション`,
            lastPrompt: null,
            lastAssistantMessage: extra.lastAssistantMessage ?? null,
            paneKey: (extra as { paneKey?: string }).paneKey ?? null,
            address: extra.kind === 'chat' ? `orca_session_id:${extra.orcaSessionId}` : null,
            unread: false,
            updatedAt: extra.updatedAt ?? 0,
          }),
        );
      }
    }

    agents.sort((a, b) => {
      const score = (x: OrcaAgentSummary) =>
        x.state === 'blocked' || x.state === 'waiting'
          ? 3
          : x.state === 'working'
            ? 2
            : x.needsAttention
              ? 1
              : 0;
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
    });

    const wtSummary: OrcaWorktreeSummary = {
      worktreeId: wt.worktreeId,
      repoId: wt.repoId,
      repo: proj.name,
      path: wt.path,
      branch: normalizeBranch(wt.branch),
      displayName: wt.displayName || normalizeBranch(wt.branch) || path.basename(wt.path),
      workspaceStatus: wt.workspaceStatus || 'in-progress',
      comment: wt.comment || '',
      isMainWorktree: Boolean(wt.isMainWorktree),
      isActive: Boolean(wt.isActive),
      unread: Boolean(wt.unread),
      lastActivityAt: Math.max(
        wt.lastActivityAt ?? 0,
        ...agents.map((a) => a.updatedAt),
      ),
      agents,
    };

    proj.worktrees.push(wtSummary);
    proj.totalAgentCount += agents.length;
    proj.activeAgentCount += agents.filter((a) => a.state === 'working').length;
    proj.attentionCount += agents.filter((a) => a.needsAttention).length;
    proj.lastActivityAt = Math.max(proj.lastActivityAt, wtSummary.lastActivityAt);
  }

  const projects = Array.from(projectsById.values());
  for (const proj of projects) {
    proj.worktrees.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  }
  projects.sort((a, b) => {
    if (a.attentionCount !== b.attentionCount) return b.attentionCount - a.attentionCount;
    if (a.activeAgentCount !== b.activeAgentCount) return b.activeAgentCount - a.activeAgentCount;
    if (a.lastActivityAt !== b.lastActivityAt) return b.lastActivityAt - a.lastActivityAt;
    return a.name.localeCompare(b.name);
  });

  const inboxQuestions: OrcaInboxQuestion[] = (inboxRes.result?.messages ?? [])
    .filter((m) => m.type === 'question' && !m.repliedAt)
    .map((m) => ({
      id: m.id ?? m.messageId ?? '',
      type: m.type ?? 'question',
      subject: m.subject ?? '(件名なし)',
      body: m.body ?? '',
      from: m.from ?? null,
      to: m.to ?? null,
      createdAt: m.createdAt ?? new Date().toISOString(),
    }))
    .filter((m) => m.id.length > 0);

  const activeAgents = projects.reduce((acc, p) => acc + p.activeAgentCount, 0);
  const attentionCount =
    projects.reduce((acc, p) => acc + p.attentionCount, 0) + inboxQuestions.length;

  return {
    projects,
    inboxQuestions,
    totalProjects: projects.length,
    activeAgents,
    attentionCount,
    updatedAt: new Date().toISOString(),
  };
}

export async function readOrcaSessionTranscript(
  sessionId: string,
  limit = 40,
): Promise<OrcaSessionTranscript> {
  const cleanId = sessionId.startsWith('orca_session_id:')
    ? sessionId.slice('orca_session_id:'.length)
    : sessionId;
  const fullId = `orca_session_id:${cleanId}`;
  const clampedLimit = Math.max(5, Math.min(100, limit));

  const [readRes, showRes, termRes] = await Promise.all([
    runOrcaJson<{
      orcaSessionId?: string;
      kind?: 'chat' | 'terminal';
      agent?: string;
      state?: string;
      limited?: boolean;
      entries?: Array<{
        kind?: string;
        role?: string;
        text?: string;
        content?: string;
        message?: string;
        name?: string;
        state?: string;
      }>;
    }>(['agent', 'read', fullId, '--limit', String(clampedLimit)], 15_000),
    runOrcaJson<{
      kind?: 'chat' | 'terminal';
      places?: Array<OrcaAgentRow & { title?: string; paneKey?: string }>;
    }>(['agent', 'show', fullId], 15_000),
    runOrcaJson<{ terminals?: RawTerminalRow[] }>(['terminal', 'list'], 10_000),
  ]);

  if (!readRes.ok) {
    throw new Error(`Orcaセッションの読み取りに失敗しました: ${readRes.errorMessage}`);
  }

  const place = showRes.result?.places?.[0];
  const kind: 'chat' | 'terminal' =
    readRes.result?.kind === 'terminal' || place?.kind === 'terminal' ? 'terminal' : 'chat';

  const termHandleByPane = buildTerminalHandleMap(termRes.result?.terminals ?? []);
  let replyTarget: string | null = null;
  if (kind === 'chat') {
    replyTarget = fullId;
  } else if (place?.paneKey && termHandleByPane.has(place.paneKey)) {
    replyTarget = termHandleByPane.get(place.paneKey)!;
  }

  const rawEntries = readRes.result?.entries ?? [];
  const entries: OrcaTranscriptEntry[] = rawEntries.map((entry, index) => {
    if (entry.kind === 'tool') {
      return {
        index,
        kind: 'tool',
        toolName: entry.name || 'tool',
        toolState: entry.state || 'completed',
      };
    }
    const text = entry.text ?? entry.content ?? entry.message ?? '';
    if (entry.kind === 'message' || entry.role || text) {
      return {
        index,
        kind: 'message',
        role: entry.role || (entry.kind === 'assistant' ? 'assistant' : 'assistant'),
        text: String(text),
      };
    }
    return {
      index,
      kind: 'other',
      text: JSON.stringify(entry),
    };
  });

  const lastAssistantEntry = [...entries]
    .reverse()
    .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text);
  const extractedQuestion = extractQuestionFromMessage(lastAssistantEntry?.text);
  const humanAction = extractHumanActionHeuristic(
    lastAssistantEntry?.text,
    hashMessageText(lastAssistantEntry?.text),
  );

  return {
    orcaSessionId: cleanId,
    kind,
    agent: readRes.result?.agent || place?.agent || 'agent',
    state: place?.state || readRes.result?.state || 'done',
    worktreeId: place?.worktreeId ?? null,
    repo: place?.repo ?? null,
    workspace: place?.workspace ?? null,
    title: place?.title ?? null,
    replyTarget,
    canReply: Boolean(replyTarget),
    extractedQuestion,
    humanAction,
    entries,
    limited: Boolean(readRes.result?.limited),
    updatedAt: place?.updatedAt ?? null,
  };
}

export async function sendMessageToOrcaSession(params: {
  target: string;
  body: string;
  subject?: string;
  type?: 'dispatch' | 'question' | 'status';
}): Promise<OrcaSendMessageResult> {
  const cleanBody = sanitizePromptForOrca(params.body) || params.body.trim();

  // For Orca chat sessions, prefer `orca agent send` so the agent receives ONLY the clean
  // prompt text without inter-agent mail headers ("From:", "Subject:", "[Reply: ...]").
  if (params.target.startsWith('orca_session_id:') && cleanBody.length > 0 && cleanBody.length <= 16_000) {
    const directRes = await runOrcaJson<{
      requestId?: string;
      messageId?: string;
      id?: string;
      status?: string;
      warnings?: string[];
      detail?: string;
    }>(['agent', 'send', '--id', params.target, '--text', cleanBody], 25_000);

    if (directRes.ok) {
      return {
        ok: true,
        messageId: directRes.result?.requestId ?? directRes.result?.messageId ?? directRes.result?.id ?? null,
        warnings: Array.isArray(directRes.result?.warnings) ? directRes.result!.warnings! : [],
        detail: directRes.result?.detail ?? directRes.result?.status,
      };
    }
  }

  const tmpFile = path.join(os.tmpdir(), `tododone-reply-${crypto.randomUUID()}.md`);
  fs.writeFileSync(tmpFile, cleanBody, 'utf8');
  try {
    const args = [
      'orchestration',
      'send',
      '--to',
      params.target,
      '--subject',
      params.subject?.trim() || '回答・メッセージ',
      '--body-file',
      tmpFile,
    ];
    if (params.type && params.type !== 'status') {
      args.push('--type', params.type);
    }

    const res = await runOrcaJson<{
      messageId?: string;
      id?: string;
      warnings?: string[];
      receipt?: { detail?: string; warnings?: string[] };
    }>(args, 25_000);

    if (!res.ok) {
      return {
        ok: false,
        warnings: [],
        detail: res.errorMessage || 'メッセージ送信に失敗しました。',
      };
    }

    const warnings = [
      ...(Array.isArray(res.result?.warnings) ? res.result!.warnings! : []),
      ...(Array.isArray(res.result?.receipt?.warnings) ? res.result!.receipt!.warnings! : []),
    ];

    return {
      ok: true,
      messageId: res.result?.messageId ?? res.result?.id ?? null,
      warnings,
      detail: res.result?.receipt?.detail,
    };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore temp cleanup error
    }
  }
}

export async function replyToOrcaInboxMessage(params: {
  messageId: string;
  body: string;
}): Promise<OrcaSendMessageResult> {
  const tmpFile = path.join(os.tmpdir(), `tododone-inbox-reply-${crypto.randomUUID()}.md`);
  fs.writeFileSync(tmpFile, params.body, 'utf8');
  try {
    const res = await runOrcaJson<{ messageId?: string; id?: string; warnings?: string[] }>(
      ['orchestration', 'reply', '--id', params.messageId, '--body-file', tmpFile],
      25_000,
    );
    if (!res.ok) {
      return {
        ok: false,
        warnings: [],
        detail: res.errorMessage || 'インボックスへの返信に失敗しました。',
      };
    }
    return {
      ok: true,
      messageId: res.result?.messageId ?? res.result?.id ?? null,
      warnings: Array.isArray(res.result?.warnings) ? res.result!.warnings! : [],
    };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
}
