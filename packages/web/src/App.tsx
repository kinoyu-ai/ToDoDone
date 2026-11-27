import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  FolderGit2,
  Loader2,
  MessageSquare,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  DEFAULT_SETTINGS,
  EMPTY_ORCA_OVERVIEW,
  type AppSettings,
  type CreateTaskInput,
  type OrcaAgentSummary,
  type OrcaOverview,
  type OrcaProjectSummary,
  type OrcaWorktreeSummary,
  type RunnerStatus,
  type Task,
  type TaskDetail as TaskDetailType,
  type UiWsMessage,
} from '@tododone/shared';
import { api, getUiWsUrl } from './api';
import { OrcaSessionPanel, orcaStateBadge } from './components/OrcaSessionPanel';
import { QuickCapture } from './components/QuickCapture';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TaskDetail } from './components/TaskDetail';
import { STATUS_META, formatRelativeTime } from './statusMeta';

type FilterMode = 'all' | 'active' | 'attention' | 'done';

type Selection =
  | { kind: 'task'; taskId: string }
  | { kind: 'orca_session'; sessionId: string; repoId: string }
  | { kind: 'orca_project'; repoId: string }
  | null;

interface UnifiedProjectGroup {
  repoId: string;
  name: string;
  description: string | null;
  orcaProject: OrcaProjectSummary | null;
  tasks: Task[];
  sessions: Array<{ worktree: OrcaWorktreeSummary; agent: OrcaAgentSummary }>;
  activeCount: number;
  attentionCount: number;
  lastActivityAt: number;
}

const EMPTY_RUNNER: RunnerStatus = {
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

export function App() {
  // Data state
  const [tasks, setTasks] = useState<Task[]>([]);
  const [orcaOverview, setOrcaOverview] = useState<OrcaOverview>(EMPTY_ORCA_OVERVIEW);
  const [selection, setSelection] = useState<Selection>(null);
  const [selectedDetail, setSelectedDetail] = useState<TaskDetailType | null>(null);

  // Unified filters
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');

  // Inline quick-reply drafts for waiting questions (zero-navigation Q&A)
  const [quickReplyDrafts, setQuickReplyDrafts] = useState<Record<string, string>>({});
  const [sendingReplyKey, setSendingReplyKey] = useState<string | null>(null);

  // Shared runtime state
  const [runner, setRunner] = useState<RunnerStatus>(EMPTY_RUNNER);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);
  const [refreshingOrca, setRefreshingOrca] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const selectionRef = useRef<Selection>(null);
  selectionRef.current = selection;

  const hasPendingAutoDetect = useMemo(
    () =>
      settings.autoDetectEnabled &&
      tasks.some((t) => Boolean(t.detectAfter && t.autoWatch && !ACTIVE_TASK_STATUSES.has(t.status))),
    [tasks, settings.autoDetectEnabled],
  );

  useEffect(() => {
    if (!hasPendingAutoDetect) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasPendingAutoDetect]);

  const showToast = useCallback((text: string, kind: 'error' | 'info' = 'info') => {
    setToast({ text, kind });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const loadTaskDetail = useCallback(async (id: string) => {
    try {
      const res = await api.getTask(id);
      setSelectedDetail(res.task);
    } catch {
      setSelectedDetail(null);
    }
  }, []);

  const refreshOrcaOverview = useCallback(async () => {
    setRefreshingOrca(true);
    try {
      const res = await api.refreshOrcaOverview();
      setOrcaOverview(res.overview);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRefreshingOrca(false);
    }
  }, [showToast]);

  // Live WebSocket connection to Hub Server
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(getUiWsUrl());

      ws.onopen = () => setWsConnected(true);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as UiWsMessage;
          switch (msg.type) {
            case 'snapshot': {
              setTasks(msg.tasks);
              setRunner(msg.runner);
              setSettings(msg.settings);
              if (msg.orcaOverview) {
                setOrcaOverview(msg.orcaOverview);
              }
              if (!selectionRef.current) {
                if (msg.tasks.length > 0) {
                  setSelection({ kind: 'task', taskId: msg.tasks[0].id });
                } else if (msg.orcaOverview) {
                  for (const proj of msg.orcaOverview.projects) {
                    const firstAgent = proj.worktrees.flatMap((w) => w.agents)[0];
                    if (firstAgent) {
                      setSelection({
                        kind: 'orca_session',
                        sessionId: firstAgent.orcaSessionId,
                        repoId: proj.repoId,
                      });
                      break;
                    }
                  }
                }
              }
              break;
            }
            case 'task_updated': {
              setTasks((prev) => {
                const idx = prev.findIndex((t) => t.id === msg.task.id);
                if (idx === -1) return [msg.task, ...prev];
                const next = [...prev];
                next[idx] = msg.task;
                return next;
              });
              setSelectedDetail((prev) =>
                prev && prev.id === msg.task.id ? { ...prev, ...msg.task } : prev,
              );
              break;
            }
            case 'task_deleted': {
              setTasks((prev) => prev.filter((t) => t.id !== msg.taskId));
              if (selectionRef.current?.kind === 'task' && selectionRef.current.taskId === msg.taskId) {
                setSelection(null);
                setSelectedDetail(null);
                setMobileShowDetail(false);
              }
              break;
            }
            case 'iteration_updated': {
              setSelectedDetail((prev) => {
                if (!prev || prev.id !== msg.iteration.taskId) return prev;
                const idx = prev.iterations.findIndex((i) => i.id === msg.iteration.id);
                const nextIters =
                  idx === -1
                    ? [...prev.iterations, msg.iteration]
                    : prev.iterations.map((it, i) => (i === idx ? msg.iteration : it));
                return { ...prev, iterations: nextIters };
              });
              break;
            }
            case 'task_event': {
              setSelectedDetail((prev) => {
                if (!prev || prev.id !== msg.event.taskId) return prev;
                if (prev.events.some((e) => e.id === msg.event.id)) return prev;
                return { ...prev, events: [...prev.events, msg.event].slice(-300) };
              });
              break;
            }
            case 'runner_status': {
              setRunner(msg.runner);
              break;
            }
            case 'orca_overview': {
              setOrcaOverview(msg.overview);
              break;
            }
            case 'settings_updated': {
              setSettings(msg.settings);
              break;
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (alive) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      alive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    if (selection?.kind === 'task') {
      void loadTaskDetail(selection.taskId);
    } else {
      setSelectedDetail(null);
    }
  }, [selection, loadTaskDetail]);

  // All Orca sessions needing an answer/attention right now (for top zero-click Q&A strip)
  const attentionSessions = useMemo(() => {
    const list: Array<{ project: OrcaProjectSummary; agent: OrcaAgentSummary }> = [];
    for (const proj of orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (agent.needsAttention && agent.canReply) {
            list.push({ project: proj, agent });
          }
        }
      }
    }
    return list;
  }, [orcaOverview.projects]);

  // Build unified stream:
  // 1) Unassigned/pending memos (fresh memos awaiting auto-triage or new projects not yet registered)
  // 2) Unified project groups (Orca projects merged with ToDoDone tasks matched to each project!)
  // 3) Plain personal memos (memo_only)
  const { pendingMemos, projectGroups, plainMemos, summaryCounts } = useMemo(() => {
    const q = search.trim().toLowerCase();

    const taskMatchesFilter = (t: Task): boolean => {
      if (filter === 'active' && !ACTIVE_TASK_STATUSES.has(t.status) && t.status !== 'blocked') {
        return false;
      }
      if (
        filter === 'attention' &&
        t.status !== 'blocked' &&
        t.status !== 'needs_review' &&
        t.status !== 'failed'
      ) {
        return false;
      }
      if (filter === 'done' && t.status !== 'done') {
        return false;
      }
      if (q) {
        const hay = `${t.title} ${t.memo} ${t.projectSlug ?? ''} ${t.targetOrcaRepoName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const agentMatchesFilter = (proj: OrcaProjectSummary, a: OrcaAgentSummary): boolean => {
      if (filter === 'active' && a.state !== 'working') return false;
      if (filter === 'attention' && !a.needsAttention) return false;
      if (filter === 'done' && a.state !== 'done') return false;
      if (q) {
        const hay = `${proj.name} ${proj.description ?? ''} ${a.title} ${a.agent} ${a.lastAssistantMessage ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const groupMap = new Map<string, UnifiedProjectGroup>();
    for (const proj of orcaOverview.projects) {
      if (proj.name === '~' && proj.totalAgentCount === 0) continue;
      const sessions = proj.worktrees
        .flatMap((wt) => wt.agents.map((agent) => ({ worktree: wt, agent })))
        .filter(({ agent }) => agentMatchesFilter(proj, agent));

      groupMap.set(proj.repoId, {
        repoId: proj.repoId,
        name: proj.name,
        description: proj.description,
        orcaProject: proj,
        tasks: [],
        sessions,
        activeCount: proj.activeAgentCount,
        attentionCount: proj.attentionCount,
        lastActivityAt: proj.lastActivityAt,
      });
    }

    const pending: Task[] = [];
    const plain: Task[] = [];

    for (const task of tasks) {
      if (!taskMatchesFilter(task)) continue;

      if (task.status === 'memo_only' && !task.orcaRepoId) {
        plain.push(task);
        continue;
      }

      if (task.orcaRepoId && groupMap.has(task.orcaRepoId)) {
        const grp = groupMap.get(task.orcaRepoId)!;
        grp.tasks.push(task);
        if (ACTIVE_TASK_STATUSES.has(task.status)) grp.activeCount++;
        if (task.status === 'blocked' || task.status === 'needs_review') grp.attentionCount++;
        grp.lastActivityAt = Math.max(grp.lastActivityAt, Date.parse(task.updatedAt) || 0);
      } else {
        pending.push(task);
      }
    }

    const groups = Array.from(groupMap.values()).filter((g) => {
      if (g.tasks.length > 0 || g.sessions.length > 0) return true;
      if (filter === 'all') {
        if (!q) return true;
        return `${g.name} ${g.description ?? ''}`.toLowerCase().includes(q);
      }
      return false;
    });

    groups.sort((a, b) => {
      if (a.attentionCount !== b.attentionCount) return b.attentionCount - a.attentionCount;
      if (a.activeCount !== b.activeCount) return b.activeCount - a.activeCount;
      return b.lastActivityAt - a.lastActivityAt;
    });

    const activeTasksCount = tasks.filter(
      (t) => ACTIVE_TASK_STATUSES.has(t.status) || t.status === 'blocked',
    ).length;
    const reviewTasksCount = tasks.filter(
      (t) => t.status === 'blocked' || t.status === 'needs_review' || t.status === 'failed',
    ).length;
    const doneTasksCount = tasks.filter((t) => t.status === 'done').length;

    return {
      pendingMemos: pending,
      projectGroups: groups,
      plainMemos: plain,
      summaryCounts: {
        all: tasks.length + orcaOverview.projects.filter((p) => p.name !== '~').length,
        active: activeTasksCount + orcaOverview.activeAgents,
        attention: reviewTasksCount + orcaOverview.attentionCount,
        done: doneTasksCount,
      },
    };
  }, [tasks, orcaOverview, filter, search]);

  const selectedOrcaContext = useMemo(() => {
    if (!selection || selection.kind === 'task') {
      return { project: null, worktree: null, session: null };
    }
    const proj = orcaOverview.projects.find((p) => p.repoId === selection.repoId) ?? null;
    if (selection.kind === 'orca_session') {
      for (const p of orcaOverview.projects) {
        for (const wt of p.worktrees) {
          const found = wt.agents.find((a) => a.orcaSessionId === selection.sessionId);
          if (found) return { project: p, worktree: wt, session: found };
        }
      }
    }
    return { project: proj, worktree: proj?.worktrees[0] ?? null, session: null };
  }, [selection, orcaOverview.projects]);

  const handleCreate = async (input: CreateTaskInput) => {
    try {
      const res = await api.createTask(input);
      setSelection({ kind: 'task', taskId: res.task.id });
      setMobileShowDetail(true);
      showToast(
        res.task.detectAfter && settings.autoDetectEnabled
          ? `メモを追加しました。${settings.autoDetectDelaySeconds}秒後に自動で振り分けて実行します。`
          : 'メモを追加しました。',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleToggleAutoDetect = async () => {
    const next = !settings.autoDetectEnabled;
    try {
      const res = await api.updateSettings({ autoDetectEnabled: next });
      setSettings(res.settings);
      showToast(
        next
          ? '自動検知をオンにしました。メモを書くと自動で振り分けて進めます。'
          : '自動検知を一時停止しました。',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleQuickReplySession = async (agent: OrcaAgentSummary, overrideText?: string) => {
    const key = `session:${agent.orcaSessionId}`;
    const body = (overrideText ?? quickReplyDrafts[key] ?? '').trim();
    if (!body || sendingReplyKey) return;
    setSendingReplyKey(key);
    try {
      await api.replyOrcaSession(agent.orcaSessionId, body, {
        target: agent.replyTarget ?? `orca_session_id:${agent.orcaSessionId}`,
        subject: 'ToDoDoneからの回答',
        type: 'dispatch',
      });
      setQuickReplyDrafts((prev) => ({ ...prev, [key]: '' }));
      showToast(`${agent.repo} へ回答を送信しました。`);
      setTimeout(() => void refreshOrcaOverview(), 1000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSendingReplyKey(null);
    }
  };

  const handleQuickReplyInbox = async (messageId: string) => {
    const key = `inbox:${messageId}`;
    const body = (quickReplyDrafts[key] ?? '').trim();
    if (!body || sendingReplyKey) return;
    setSendingReplyKey(key);
    try {
      await api.replyOrcaInbox(messageId, body);
      setQuickReplyDrafts((prev) => ({ ...prev, [key]: '' }));
      showToast('質問への回答を送信しました。');
      setTimeout(() => void refreshOrcaOverview(), 1000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSendingReplyKey(null);
    }
  };

  const withErrorToast = async (fn: () => Promise<unknown>, successText?: string) => {
    try {
      await fn();
      if (successText) showToast(successText);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const renderTaskRow = (task: Task, compact = false) => {
    const selected = selection?.kind === 'task' && selection.taskId === task.id;
    const meta = STATUS_META[task.status];
    const countdownSec =
      task.detectAfter &&
      task.autoWatch &&
      settings.autoDetectEnabled &&
      !ACTIVE_TASK_STATUSES.has(task.status)
        ? Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))
        : null;

    return (
      <li key={task.id}>
        <button
          type="button"
          onClick={() => {
            setSelection({ kind: 'task', taskId: task.id });
            setMobileShowDetail(true);
          }}
          className={`flex w-full items-start gap-2.5 text-left transition-colors ${
            compact ? 'rounded-md px-2.5 py-2' : 'px-4 py-3'
          } ${selected ? 'bg-[var(--bg-surface)] shadow-2xs' : 'hover:bg-[#ece8df]/70'}`}
        >
          <span className="mt-0.5 shrink-0">
            {task.status === 'done' ? (
              <CheckCircle2 className="h-4 w-4 text-[var(--done)]" strokeWidth={2} />
            ) : (
              <Circle
                className={`h-4 w-4 ${meta.active ? 'animate-status-dot' : ''}`}
                style={{ color: meta.dot }}
                strokeWidth={2}
              />
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`truncate text-[13px] font-medium ${
                  task.status === 'done' ? 'text-[var(--ink-secondary)]' : 'text-[var(--ink-primary)]'
                }`}
              >
                {task.title}
              </span>
              <span className="shrink-0 text-[10.5px] text-[var(--ink-muted)]">
                {formatRelativeTime(task.updatedAt)}
              </span>
            </div>

            <p className="mt-0.5 line-clamp-1 text-[11.5px] text-[var(--ink-secondary)]">
              {task.memo}
            </p>

            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <span
                className="rounded px-1.5 py-0.2 font-medium"
                style={{ backgroundColor: meta.bg, color: meta.fg }}
              >
                {meta.shortLabel}
              </span>
              {countdownSec !== null && (
                <span className="tabular-nums font-medium text-[var(--working)]">
                  あと{countdownSec}秒で自動振り分け
                </span>
              )}
              {task.currentIteration > 0 && (
                <span className="tabular-nums text-[var(--ink-muted)]">
                  Iter {task.currentIteration}/{task.maxIterations}
                </span>
              )}
            </div>
          </div>
        </button>
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Compact Top App Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[12px] font-bold tracking-tight text-white">
              TD
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
              ToDoDone
            </span>
          </div>

          <span className="hidden text-[12px] text-[var(--ink-muted)] md:inline">
            書くだけで自動振り分け・制作・テストまで
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleAutoDetect()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              settings.autoDetectEnabled
                ? 'border-[#b9e1cc] bg-[var(--done-tint)] text-[var(--done)] hover:bg-[#dff2e7]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-muted)] hover:border-[var(--border-strong)]'
            }`}
            title="メモ追加・追記をローカルLLMが自動で検知してOrcaへ振り分ける設定"
          >
            <Radio
              className={`h-3.5 w-3.5 ${settings.autoDetectEnabled ? 'animate-status-dot' : ''}`}
              strokeWidth={2}
            />
            <span>{settings.autoDetectEnabled ? '自動検知 ON' : '自動検知 OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1 text-[12px] transition-colors hover:border-[var(--border-strong)]"
            title="TUF01 Orca Runner 接続状態"
          >
            {runner.connected ? (
              <Wifi className="h-3.5 w-3.5 text-[var(--done)]" strokeWidth={2} />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-[var(--ink-muted)]" strokeWidth={2} />
            )}
            <span className="font-medium text-[var(--ink-primary)]">
              {runner.connected ? runner.hostname ?? 'TUF01' : 'Runner未接続'}
            </span>
            {runner.connected && (
              <span
                className={`hidden text-[11px] sm:inline ${
                  runner.orcaReady ? 'text-[var(--done)]' : 'text-[var(--warn)]'
                }`}
              >
                {runner.orcaReady ? 'Orca OK' : 'Orca停止'}
              </span>
            )}
          </button>

          {!wsConnected && (
            <span className="rounded bg-[var(--warn-tint)] px-2 py-0.5 text-[11px] font-medium text-[var(--warn)]">
              再接続中…
            </span>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">設定</span>
          </button>
        </div>
      </header>

      {/* Main Unified 2-Pane Workspace */}
      <div className="flex min-h-0 flex-1">
        {/* Left Pane: One Unified Memo + Auto-Grouped Projects Stream */}
        <aside
          className={`flex w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] lg:w-[400px] xl:w-[430px] ${
            mobileShowDetail ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <QuickCapture
            settings={settings}
            agents={runner.installedAgents}
            onCreate={handleCreate}
          />

          {/* Compact Filter & Search Bar */}
          <div className="space-y-2 border-b border-[var(--border-subtle)] px-3.5 py-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: 'すべて', count: summaryCounts.all },
                    { id: 'active', label: '進行中', count: summaryCounts.active },
                    { id: 'attention', label: '要確認', count: summaryCounts.attention },
                    { id: 'done', label: 'Done', count: summaryCounts.done },
                  ] as const
                ).map((f) => {
                  const active = filter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilter(f.id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span>{f.label}</span>
                      <span
                        className={`tabular-nums text-[11px] ${
                          f.id === 'attention' && f.count > 0
                            ? 'font-semibold text-[var(--warn)]'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        {f.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => void refreshOrcaOverview()}
                disabled={refreshingOrca || !runner.connected}
                className="rounded p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                title="Orcaプロジェクトと状態を最新化"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingOrca ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="メモ・プロジェクトを検索…"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {/* Zero-Click Inline Q&A Strip (appears automatically whenever Orca asks a question) */}
            {(attentionSessions.length > 0 || orcaOverview.inboxQuestions.length > 0) && (
              <section className="space-y-2 border-b border-[var(--border-subtle)] bg-[var(--warn-tint)]/80 p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--warn)]">
                  <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>Orcaからの質問・確認待ち（そのままEnterで回答）</span>
                </div>

                {orcaOverview.inboxQuestions.map((q) => {
                  const key = `inbox:${q.id}`;
                  return (
                    <div
                      key={q.id}
                      className="space-y-2 rounded-md border border-[#f2d6a7] bg-white p-2.5 text-[12px]"
                    >
                      <div className="font-semibold text-[var(--ink-primary)]">{q.subject}</div>
                      <p className="line-clamp-3 whitespace-pre-wrap text-[var(--ink-secondary)]">
                        {q.body}
                      </p>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={quickReplyDrafts[key] ?? ''}
                          onChange={(e) =>
                            setQuickReplyDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void handleQuickReplyInbox(q.id);
                            }
                          }}
                          placeholder="回答を書いてEnter…"
                          className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[12px] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!(quickReplyDrafts[key] ?? '').trim() || sendingReplyKey === key}
                          onClick={() => void handleQuickReplyInbox(q.id)}
                          className="inline-flex items-center rounded bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                        >
                          {sendingReplyKey === key ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {attentionSessions.map(({ project, agent }) => {
                  const key = `session:${agent.orcaSessionId}`;
                  return (
                    <div
                      key={agent.orcaSessionId}
                      className="space-y-2 rounded-md border border-[#f2d6a7] bg-white p-2.5 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelection({
                              kind: 'orca_session',
                              sessionId: agent.orcaSessionId,
                              repoId: project.repoId,
                            });
                            setMobileShowDetail(true);
                          }}
                          className="flex min-w-0 items-center gap-1.5 text-left font-semibold text-[var(--ink-primary)] hover:underline"
                        >
                          <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--warn)]" />
                          <span className="truncate">{project.name}</span>
                        </button>
                        <span className="shrink-0 text-[11px] font-medium text-[var(--warn)]">
                          {agent.attentionReason}
                        </span>
                      </div>

                      {agent.lastAssistantMessage && (
                        <p className="line-clamp-3 text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                          {agent.lastAssistantMessage}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-1">
                        {['はい、進めて', 'おすすめ案で'].map((quick) => (
                          <button
                            key={quick}
                            type="button"
                            disabled={sendingReplyKey === key}
                            onClick={() => void handleQuickReplySession(agent, quick)}
                            className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
                          >
                            {quick}
                          </button>
                        ))}
                      </div>

                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={quickReplyDrafts[key] ?? ''}
                          onChange={(e) =>
                            setQuickReplyDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void handleQuickReplySession(agent);
                            }
                          }}
                          placeholder="回答を書いてEnter…"
                          className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[12px] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!(quickReplyDrafts[key] ?? '').trim() || sendingReplyKey === key}
                          onClick={() => void handleQuickReplySession(agent)}
                          className="inline-flex items-center rounded bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                        >
                          {sendingReplyKey === key ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}

            {/* 1. Fresh / Pending Memos (awaiting auto-routing or brand new project creation) */}
            {pendingMemos.length > 0 && (
              <section className="border-b border-[var(--border-subtle)]">
                <div className="px-3.5 pt-2.5 pb-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                  メモ・自動振り分け中 ({pendingMemos.length})
                </div>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {pendingMemos.map((task) => renderTaskRow(task, false))}
                </ul>
              </section>
            )}

            {/* 2. Unified Projects (Orca Projects + Auto-Routed ToDoDone Memos Together!) */}
            {projectGroups.length > 0 && (
              <section className="divide-y divide-[var(--border-subtle)]">
                {projectGroups.map((group) => {
                  const isProjSelected =
                    selection?.kind === 'orca_project' && selection.repoId === group.repoId;
                  return (
                    <div key={group.repoId} className="py-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelection(
                            group.sessions[0]
                              ? {
                                  kind: 'orca_session',
                                  sessionId: group.sessions[0].agent.orcaSessionId,
                                  repoId: group.repoId,
                                }
                              : group.tasks[0]
                                ? { kind: 'task', taskId: group.tasks[0].id }
                                : { kind: 'orca_project', repoId: group.repoId },
                          );
                          setMobileShowDetail(true);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left transition-colors ${
                          isProjSelected ? 'bg-[var(--bg-surface)]' : 'hover:bg-[#ece8df]/60'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <FolderGit2
                              className="h-3.5 w-3.5 shrink-0 text-[var(--ink-secondary)]"
                              strokeWidth={1.75}
                            />
                            <span className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
                              {group.name}
                            </span>
                          </div>
                          {group.description && (
                            <p className="mt-0.5 truncate pl-5 text-[11px] text-[var(--ink-muted)]">
                              {group.description}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                          {group.attentionCount > 0 && (
                            <span className="tabular-nums rounded-full bg-[var(--warn-tint)] px-1.5 py-0.2 font-semibold text-[var(--warn)]">
                              要確認 {group.attentionCount}
                            </span>
                          )}
                          {group.activeCount > 0 && (
                            <span className="tabular-nums rounded-full bg-[var(--accent-tint)] px-1.5 py-0.2 font-semibold text-[var(--accent)]">
                              稼働 {group.activeCount}
                            </span>
                          )}
                        </div>
                      </button>

                      {/* Tasks auto-routed to this project */}
                      {group.tasks.length > 0 && (
                        <ul className="mt-0.5 space-y-0.5 px-2">
                          {group.tasks.map((task) => renderTaskRow(task, true))}
                        </ul>
                      )}

                      {/* Live Orca sessions in this project */}
                      {group.sessions.length > 0 && (
                        <ul className="mt-0.5 space-y-0.5 px-2">
                          {group.sessions.map(({ agent }) => {
                            const selected =
                              selection?.kind === 'orca_session' &&
                              selection.sessionId === agent.orcaSessionId;
                            const badge = orcaStateBadge(agent.state);
                            return (
                              <li key={agent.orcaSessionId}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelection({
                                      kind: 'orca_session',
                                      sessionId: agent.orcaSessionId,
                                      repoId: group.repoId,
                                    });
                                    setMobileShowDetail(true);
                                  }}
                                  className={`flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                                    selected
                                      ? 'bg-[var(--bg-surface)] shadow-2xs'
                                      : 'hover:bg-[#ece8df]/70'
                                  }`}
                                >
                                  <MessageSquare
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                    style={{ color: badge.dot }}
                                    strokeWidth={1.75}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-baseline justify-between gap-2">
                                      <span className="truncate text-[12.5px] font-medium text-[var(--ink-primary)]">
                                        {agent.title}
                                      </span>
                                      {agent.updatedAt > 0 && (
                                        <span className="shrink-0 text-[10.5px] text-[var(--ink-muted)]">
                                          {formatRelativeTime(new Date(agent.updatedAt).toISOString())}
                                        </span>
                                      )}
                                    </div>
                                    {agent.lastAssistantMessage && (
                                      <p className="mt-0.5 line-clamp-1 text-[11.5px] text-[var(--ink-secondary)]">
                                        {agent.lastAssistantMessage}
                                      </p>
                                    )}
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                      <span
                                        className="rounded px-1.5 py-0.2 font-medium"
                                        style={{ backgroundColor: badge.bg, color: badge.fg }}
                                      >
                                        {badge.label}
                                      </span>
                                      <span className="font-mono-data text-[var(--ink-muted)]">
                                        {agent.agent}
                                      </span>
                                    </div>
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* 3. Ordinary Personal Memos */}
            {plainMemos.length > 0 && (
              <section className="border-t border-[var(--border-subtle)]">
                <div className="px-3.5 pt-2.5 pb-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                  通常メモ ({plainMemos.length})
                </div>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {plainMemos.map((task) => renderTaskRow(task, false))}
                </ul>
              </section>
            )}

            {pendingMemos.length === 0 && projectGroups.length === 0 && plainMemos.length === 0 && (
              <div className="px-5 py-12 text-center">
                <p className="text-[13.5px] font-medium text-[var(--ink-secondary)]">
                  表示する項目がありません
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--ink-muted)]">
                  上の欄に思いついたことを書くだけで、既存プロジェクトに整合するものは自動でそこに追加され、新しいアイデアはリポジトリ作成から自動で進みます。
                </p>
              </div>
            )}
          </div>
        </aside>

        {/* Right Pane: Automatically adapts to selected Memo Task or Orca Session */}
        <main className={`min-w-0 flex-1 ${mobileShowDetail ? 'block' : 'hidden lg:block'}`}>
          {selection?.kind === 'task' && selectedDetail ? (
            <TaskDetail
              task={selectedDetail}
              agents={runner.installedAgents}
              runnerConnected={runner.connected}
              autoDetectEnabled={settings.autoDetectEnabled}
              nowMs={nowMs}
              onBackMobile={() => setMobileShowDetail(false)}
              onStart={(id, opts) =>
                withErrorToast(() => api.startTask(id, opts), '実行キューに追加しました。')
              }
              onGenerateSpec={(id) =>
                withErrorToast(async () => {
                  await api.generateSpecOnly(id);
                  await loadTaskDetail(id);
                }, '仕様書を作成しました。')
              }
              onSaveSpecMarkdown={(id, markdown) =>
                withErrorToast(async () => {
                  await api.patchTask(id, { specMarkdown: markdown });
                  await loadTaskDetail(id);
                }, '仕様書を保存しました。')
              }
              onSendFeedback={(id, fb) =>
                withErrorToast(
                  () => api.sendFeedback(id, fb),
                  '追加フィードバックを送信しました。',
                )
              }
              onCancel={(id) =>
                withErrorToast(() => api.cancelTask(id), '実行を停止しました。')
              }
              onMarkDone={(id) =>
                withErrorToast(() => api.markDone(id), 'Doneにしました。')
              }
              onDelete={(id) =>
                withErrorToast(() => api.deleteTask(id), 'メモを削除しました。')
              }
              onUpdateConfig={(id, patch) =>
                withErrorToast(() => api.patchTask(id, patch))
              }
              onToast={showToast}
            />
          ) : selectedOrcaContext.session || selectedOrcaContext.project ? (
            <OrcaSessionPanel
              project={selectedOrcaContext.project}
              worktree={selectedOrcaContext.worktree}
              session={selectedOrcaContext.session}
              agents={runner.installedAgents}
              defaultAgent={settings.defaultAgent}
              runnerConnected={runner.connected}
              onBackMobile={() => setMobileShowDetail(false)}
              onSelectSession={(sid) =>
                setSelection({
                  kind: 'orca_session',
                  sessionId: sid,
                  repoId: selectedOrcaContext.project?.repoId ?? '',
                })
              }
              onToast={showToast}
              onRefreshOverview={refreshOrcaOverview}
            />
          ) : (
            <div className="flex h-full items-center justify-center px-8">
              <div className="max-w-md text-center">
                <h2 className="text-[17px] font-semibold text-[var(--ink-primary)]">
                  プロジェクトを選ばず、そのまま書くだけ
                </h2>
                <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--ink-secondary)]">
                  左の入力欄に思いついたことを書いて Enter を押すと、ローカルLLMが既存プロジェクトの概要・会話内容と照合し、整合するプロジェクトがあれば自動でそこへ追加して Orca へ仕様指示を出します。新しいアイデアなら新規フォルダとリポジトリ作成から自動テスト・フィードバックループまで進めます。
                </p>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        runner={runner}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => {
          setSettings(updated);
          showToast('設定を保存しました。');
        }}
      />

      {/* Subtle Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-50 max-w-md rounded-md border px-4 py-2.5 text-[13px] font-medium shadow-lg ${
            toast.kind === 'error'
              ? 'border-[#f3c6c3] bg-[var(--error-tint)] text-[var(--error)]'
              : 'border-[var(--border-strong)] bg-[var(--ink-primary)] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
