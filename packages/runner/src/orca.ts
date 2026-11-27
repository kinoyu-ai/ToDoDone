import path from 'node:path';
import type { InstalledAgentInfo } from '@tododone/shared';
import { runProcess } from './exec.js';

const ORCA_BIN = process.env.ORCA_BIN || (process.platform === 'win32' ? 'orca.exe' : 'orca');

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
  const res = await runProcess(ORCA_BIN, fullArgs, { timeoutMs });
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
  const res = await runProcess(ORCA_BIN, ['agent', 'installed'], { timeoutMs: 10_000 });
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
  }>(['repo', 'add', '--path', normalizedPath], 25_000);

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
      params.prompt,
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

/**
 * Best-effort headless browser snapshot via Orca's embedded browser so the local LLM
 * can inspect actual rendered UI controls and text against the specification.
 */
export async function probeUrlWithOrcaBrowser(
  url: string,
  worktreeId?: string | null,
): Promise<string | null> {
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
    const snap = await runProcess(ORCA_BIN, ['snapshot', '--page', pageId], { timeoutMs: 15_000 });
    if (snap.exitCode === 0 && snap.stdout.trim()) {
      return snap.stdout.trim().slice(0, 6000);
    }
    return null;
  } finally {
    await runOrcaJson(['tab', 'close', '--page', pageId], 8_000).catch(() => {
      // ignore close failures
    });
  }
}
