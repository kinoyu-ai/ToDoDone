import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  FolderGit2,
  ListTodo,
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

type ViewMode = 'memos' | 'orca';
type MemoFilterMode = 'all' | 'active' | 'review' | 'done';
type OrcaFilterMode = 'all' | 'attention' | 'working';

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
  const [viewMode, setViewMode] = useState<ViewMode>('memos');

  // ToDoDone Memos state
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<TaskDetailType | null>(null);
  const [memoFilter, setMemoFilter] = useState<MemoFilterMode>('all');
  const [memoSearch, setMemoSearch] = useState('');

  // Live Orca Projects & Q&A state
  const [orcaOverview, setOrcaOverview] = useState<OrcaOverview>(EMPTY_ORCA_OVERVIEW);
  const [orcaFilter, setOrcaFilter] = useState<OrcaFilterMode>('all');
  const [orcaSearch, setOrcaSearch] = useState('');
  const [selectedOrcaSessionId, setSelectedOrcaSessionId] = useState<string | null>(null);
  const [selectedOrcaRepoId, setSelectedOrcaRepoId] = useState<string | null>(null);
  const [refreshingOrca, setRefreshingOrca] = useState(false);
  const [inboxDrafts, setInboxDrafts] = useState<Record<string, string>>({});
  const [sendingInboxId, setSendingInboxId] = useState<string | null>(null);

  // Shared runtime state
  const [runner, setRunner] = useState<RunnerStatus>(EMPTY_RUNNER);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  const selectedTaskIdRef = useRef<string | null>(null);
  selectedTaskIdRef.current = selectedTaskId;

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
              if (!selectedTaskIdRef.current && msg.tasks.length > 0) {
                setSelectedTaskId(msg.tasks[0].id);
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
              if (selectedTaskIdRef.current === msg.taskId) {
                setSelectedTaskId(null);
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
    if (selectedTaskId) {
      void loadTaskDetail(selectedTaskId);
    } else {
      setSelectedDetail(null);
    }
  }, [selectedTaskId, loadTaskDetail]);

  // Auto-select first interesting Orca session when switching to Orca view
  useEffect(() => {
    if (viewMode !== 'orca') return;
    if (selectedOrcaSessionId || selectedOrcaRepoId) return;
    for (const proj of orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        if (wt.agents.length > 0) {
          setSelectedOrcaSessionId(wt.agents[0].orcaSessionId);
          setSelectedOrcaRepoId(proj.repoId);
          return;
        }
      }
    }
    if (orcaOverview.projects.length > 0) {
      setSelectedOrcaRepoId(orcaOverview.projects[0].repoId);
    }
  }, [viewMode, orcaOverview, selectedOrcaSessionId, selectedOrcaRepoId]);

  const memoCounts = useMemo(() => {
    let active = 0;
    let review = 0;
    let done = 0;
    for (const t of tasks) {
      if (ACTIVE_TASK_STATUSES.has(t.status) || t.status === 'blocked') active++;
      else if (t.status === 'needs_review' || t.status === 'failed') review++;
      else if (t.status === 'done') done++;
    }
    return { all: tasks.length, active, review, done };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = memoSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (memoFilter === 'active' && !ACTIVE_TASK_STATUSES.has(t.status) && t.status !== 'blocked') {
        return false;
      }
      if (memoFilter === 'review' && t.status !== 'needs_review' && t.status !== 'failed') {
        return false;
      }
      if (memoFilter === 'done' && t.status !== 'done') {
        return false;
      }
      if (q) {
        const hay = `${t.title} ${t.memo} ${t.projectSlug ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, memoFilter, memoSearch]);

  const filteredOrcaProjects = useMemo(() => {
    const q = orcaSearch.trim().toLowerCase();
    const out: Array<{
      project: OrcaProjectSummary;
      sessions: Array<{ worktree: OrcaWorktreeSummary; agent: OrcaAgentSummary }>;
    }> = [];

    for (const proj of orcaOverview.projects) {
      const allSessions: Array<{ worktree: OrcaWorktreeSummary; agent: OrcaAgentSummary }> = [];
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (orcaFilter === 'attention' && !agent.needsAttention) continue;
          if (orcaFilter === 'working' && agent.state !== 'working') continue;
          if (q) {
            const hay = `${proj.name} ${proj.path} ${wt.displayName} ${agent.title} ${agent.agent} ${agent.lastAssistantMessage ?? ''}`.toLowerCase();
            if (!hay.includes(q)) continue;
          }
          allSessions.push({ worktree: wt, agent });
        }
      }

      const projMatchesQuery =
        !q || `${proj.name} ${proj.path}`.toLowerCase().includes(q);

      if (allSessions.length > 0 || (orcaFilter === 'all' && projMatchesQuery)) {
        out.push({ project: proj, sessions: allSessions });
      }
    }
    return out;
  }, [orcaOverview.projects, orcaFilter, orcaSearch]);

  const selectedOrcaContext = useMemo(() => {
    if (selectedOrcaSessionId) {
      for (const proj of orcaOverview.projects) {
        for (const wt of proj.worktrees) {
          const found = wt.agents.find((a) => a.orcaSessionId === selectedOrcaSessionId);
          if (found) return { project: proj, worktree: wt, session: found };
        }
      }
    }
    if (selectedOrcaRepoId) {
      const proj = orcaOverview.projects.find((p) => p.repoId === selectedOrcaRepoId) ?? null;
      return { project: proj, worktree: proj?.worktrees[0] ?? null, session: null };
    }
    return { project: null, worktree: null, session: null };
  }, [orcaOverview.projects, selectedOrcaSessionId, selectedOrcaRepoId]);

  const handleCreate = async (input: CreateTaskInput) => {
    try {
      const res = await api.createTask(input);
      setSelectedTaskId(res.task.id);
      setMobileShowDetail(true);
      showToast(
        res.task.detectAfter && settings.autoDetectEnabled
          ? `メモを追加しました。約${settings.autoDetectDelaySeconds}秒後にローカルLLMが自動検知します。`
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
          ? 'ローカルLLMの自動検知をオンにしました。'
          : 'ローカルLLMの自動検知を一時停止しました。',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReplyInbox = async (messageId: string) => {
    const body = (inboxDrafts[messageId] ?? '').trim();
    if (!body || sendingInboxId) return;
    setSendingInboxId(messageId);
    try {
      await api.replyOrcaInbox(messageId, body);
      setInboxDrafts((prev) => ({ ...prev, [messageId]: '' }));
      showToast('質問への回答を送信しました。');
      await refreshOrcaOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSendingInboxId(null);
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
            書いて、仕様化して、Orcaで作ってテストまで
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Autopilot Auto-Detect Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleAutoDetect()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
              settings.autoDetectEnabled
                ? 'border-[#b9e1cc] bg-[var(--done-tint)] text-[var(--done)] hover:bg-[#dff2e7]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-muted)] hover:border-[var(--border-strong)]'
            }`}
            title="メモ追加・追記をローカルLLMが自動で検知してOrcaへ指示する設定を切り替え"
          >
            <Radio
              className={`h-3.5 w-3.5 ${settings.autoDetectEnabled ? 'animate-status-dot' : ''}`}
              strokeWidth={2}
            />
            <span>{settings.autoDetectEnabled ? '自動検知 ON' : '自動検知 OFF'}</span>
          </button>

          {/* Quick jump pill when any Orca project has a pending question / waiting state */}
          {orcaOverview.attentionCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setViewMode('orca');
                setOrcaFilter('attention');
                setMobileShowDetail(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#f2d6a7] bg-[var(--warn-tint)] px-2.5 py-1 text-[12px] font-medium text-[var(--warn)] hover:bg-[#fceccd]"
            >
              <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
              <span className="tabular-nums">質問・確認 {orcaOverview.attentionCount}</span>
            </button>
          )}

          {/* TUF01 Runner Status Pill */}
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

      {/* Main 2-Pane Split */}
      <div className="flex min-h-0 flex-1">
        {/* Left Pane */}
        <aside
          className={`flex w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] lg:w-[390px] xl:w-[420px] ${
            mobileShowDetail ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Mode Switcher: ToDo Memos vs Live Orca Projects */}
          <div className="grid grid-cols-2 gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2">
            <button
              type="button"
              onClick={() => setViewMode('memos')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                viewMode === 'memos'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <ListTodo className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>ToDoメモ</span>
              <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">{tasks.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('orca')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                viewMode === 'orca'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <FolderGit2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Orcaプロジェクト</span>
              {orcaOverview.attentionCount > 0 ? (
                <span className="tabular-nums rounded-full bg-[var(--warn-tint)] px-1.5 py-0.2 text-[11px] font-semibold text-[var(--warn)]">
                  {orcaOverview.attentionCount}
                </span>
              ) : (
                <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">
                  {orcaOverview.totalProjects}
                </span>
              )}
            </button>
          </div>

          {viewMode === 'memos' ? (
            <>
              <QuickCapture
                settings={settings}
                agents={runner.installedAgents}
                onCreate={handleCreate}
              />

              {/* Memo Filters & Search */}
              <div className="space-y-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: 'すべて', count: memoCounts.all },
                      { id: 'active', label: '進行中', count: memoCounts.active },
                      { id: 'review', label: '要確認', count: memoCounts.review },
                      { id: 'done', label: 'Done', count: memoCounts.done },
                    ] as const
                  ).map((f) => {
                    const active = memoFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setMemoFilter(f.id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs'
                            : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <span>{f.label}</span>
                        <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">{f.count}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  <input
                    type="text"
                    value={memoSearch}
                    onChange={(e) => setMemoSearch(e.target.value)}
                    placeholder="メモを検索…"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              {/* Memo List */}
              <div className="flex-1 overflow-y-auto">
                {filteredTasks.length === 0 ? (
                  <div className="px-5 py-12 text-center">
                    <p className="text-[13.5px] font-medium text-[var(--ink-secondary)]">
                      {tasks.length === 0 ? 'まだメモがありません' : '条件に一致するメモがありません'}
                    </p>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--ink-muted)]">
                      {tasks.length === 0
                        ? '上の欄に「作りたいもの」を思いついたまま書くと、ローカルLLMが仕様書を作り、リポジトリ作成からOrca実装・自動テストまで進めます。'
                        : '検索キーワードやフィルターを変えてみてください。'}
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {filteredTasks.map((task) => {
                      const selected = task.id === selectedTaskId;
                      const meta = STATUS_META[task.status];
                      return (
                        <li key={task.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTaskId(task.id);
                              setMobileShowDetail(true);
                            }}
                            className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${
                              selected ? 'bg-[var(--bg-surface)]' : 'hover:bg-[#ece8df]/70'
                            }`}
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
                                  className={`truncate text-[13.5px] font-medium ${
                                    task.status === 'done'
                                      ? 'text-[var(--ink-secondary)]'
                                      : 'text-[var(--ink-primary)]'
                                  }`}
                                >
                                  {task.title}
                                </span>
                                <span className="shrink-0 text-[11px] text-[var(--ink-muted)]">
                                  {formatRelativeTime(task.updatedAt)}
                                </span>
                              </div>

                              <p className="mt-0.5 line-clamp-1 text-[12px] text-[var(--ink-secondary)]">
                                {task.memo}
                              </p>

                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                                <span
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.2 font-medium"
                                  style={{ backgroundColor: meta.bg, color: meta.fg }}
                                >
                                  {meta.shortLabel}
                                </span>
                                {task.detectAfter &&
                                  task.autoWatch &&
                                  settings.autoDetectEnabled &&
                                  !ACTIVE_TASK_STATUSES.has(task.status) && (
                                    <span className="tabular-nums font-medium text-[var(--working)]">
                                      自動検知 あと
                                      {Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))}秒
                                    </span>
                                  )}
                                <span className="font-mono-data text-[var(--ink-muted)]">
                                  {task.agent}
                                </span>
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
                    })}
                  </ul>
                )}
              </div>
            </>
          ) : (
            /* Live Orca Projects & Q&A List */
            <>
              <div className="space-y-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'all', label: 'すべて', count: orcaOverview.totalProjects },
                        { id: 'attention', label: '質問・確認', count: orcaOverview.attentionCount },
                        { id: 'working', label: '稼働中', count: orcaOverview.activeAgents },
                      ] as const
                    ).map((f) => {
                      const active = orcaFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setOrcaFilter(f.id)}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xs'
                              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <span>{f.label}</span>
                          <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">{f.count}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => void refreshOrcaOverview()}
                    disabled={refreshingOrca || !runner.connected}
                    className="rounded p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                    title="Orcaプロジェクト一覧を最新化"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingOrca ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  <input
                    type="text"
                    value={orcaSearch}
                    onChange={(e) => setOrcaSearch(e.target.value)}
                    placeholder="プロジェクトや会話を検索…"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {/* Pending Orca Orchestration Inbox Questions (if any) */}
                {orcaOverview.inboxQuestions.length > 0 && (
                  <div className="border-b border-[var(--border-subtle)] bg-[var(--warn-tint)]/70 p-3 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--warn)]">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>未回答のOrca質問メール ({orcaOverview.inboxQuestions.length})</span>
                    </div>
                    {orcaOverview.inboxQuestions.map((q) => (
                      <div
                        key={q.id}
                        className="rounded-md border border-[#f2d6a7] bg-white p-2.5 text-[12px] space-y-2"
                      >
                        <div className="font-semibold text-[var(--ink-primary)]">{q.subject}</div>
                        <p className="whitespace-pre-wrap text-[var(--ink-secondary)]">{q.body}</p>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={inboxDrafts[q.id] ?? ''}
                            onChange={(e) =>
                              setInboxDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                            }
                            placeholder="回答を入力…"
                            className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px]"
                          />
                          <button
                            type="button"
                            disabled={!(inboxDrafts[q.id] ?? '').trim() || sendingInboxId === q.id}
                            onClick={() => void handleReplyInbox(q.id)}
                            className="inline-flex items-center gap-1 rounded bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                          >
                            {sendingInboxId === q.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Send className="h-3 w-3" />
                            )}
                            回答
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!runner.connected ? (
                  <div className="px-5 py-12 text-center text-[13px] text-[var(--ink-secondary)]">
                    TUF01 Runner がオフラインのため、Orcaプロジェクト一覧を取得できません。
                  </div>
                ) : filteredOrcaProjects.length === 0 ? (
                  <div className="px-5 py-12 text-center">
                    <p className="text-[13.5px] font-medium text-[var(--ink-secondary)]">
                      該当するOrcaプロジェクトがありません
                    </p>
                    <p className="mt-1 text-[12px] text-[var(--ink-muted)]">
                      フィルターを「すべて」に戻すか、右上の更新ボタンを押してみてください。
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {filteredOrcaProjects.map(({ project, sessions }) => (
                      <div key={project.repoId} className="py-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOrcaRepoId(project.repoId);
                            setSelectedOrcaSessionId(sessions[0]?.agent.orcaSessionId ?? null);
                            setMobileShowDetail(true);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left transition-colors ${
                            selectedOrcaRepoId === project.repoId && !selectedOrcaSessionId
                              ? 'bg-[var(--bg-surface)]'
                              : 'hover:bg-[#ece8df]/60'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--ink-secondary)]" strokeWidth={1.75} />
                            <span className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">
                              {project.name}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                            {project.attentionCount > 0 && (
                              <span className="tabular-nums rounded-full bg-[var(--warn-tint)] px-1.5 py-0.2 font-semibold text-[var(--warn)]">
                                質問 {project.attentionCount}
                              </span>
                            )}
                            {project.activeAgentCount > 0 && (
                              <span className="tabular-nums rounded-full bg-[var(--accent-tint)] px-1.5 py-0.2 font-semibold text-[var(--accent)]">
                                稼働 {project.activeAgentCount}
                              </span>
                            )}
                            <span className="tabular-nums text-[var(--ink-muted)]">
                              {sessions.length}件
                            </span>
                          </div>
                        </button>

                        {sessions.length > 0 && (
                          <ul className="mt-0.5 space-y-0.5 px-2">
                            {sessions.map(({ agent }) => {
                              const selected = agent.orcaSessionId === selectedOrcaSessionId;
                              const badge = orcaStateBadge(agent.state);
                              return (
                                <li key={agent.orcaSessionId}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedOrcaRepoId(project.repoId);
                                      setSelectedOrcaSessionId(agent.orcaSessionId);
                                      setMobileShowDetail(true);
                                    }}
                                    className={`flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                                      selected
                                        ? 'bg-[var(--bg-surface)] shadow-2xs'
                                        : 'hover:bg-[#ece8df]/70'
                                    }`}
                                  >
                                    <span
                                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                        badge.active ? 'animate-status-dot' : ''
                                      }`}
                                      style={{ backgroundColor: badge.dot }}
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-baseline justify-between gap-2">
                                        <span className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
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
                                        {agent.attentionReason && (
                                          <span className="font-medium text-[var(--warn)]">
                                            · {agent.attentionReason}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>

        {/* Right Pane */}
        <main
          className={`min-w-0 flex-1 ${
            mobileShowDetail ? 'block' : 'hidden lg:block'
          }`}
        >
          {viewMode === 'memos' ? (
            selectedDetail ? (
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
            ) : (
              <div className="flex h-full items-center justify-center px-8">
                <div className="max-w-md text-center">
                  <h2 className="text-[17px] font-semibold text-[var(--ink-primary)]">
                    作りたいものをメモすると、Doneまで進みます
                  </h2>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--ink-secondary)]">
                    左の入力欄にアイデアを1〜2行書くだけで、ローカルLLMが技術指定を含まない純粋な仕様書を作成し、TUF01上にフォルダとGitHubプライベートリポジトリを用意して、Orcaエージェントによる制作・自動テスト・仕様ベース評価のフィードバックループまで自動で回します。
                  </p>
                  {orcaOverview.totalProjects > 0 && (
                    <button
                      type="button"
                      onClick={() => setViewMode('orca')}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <MessageSquare className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                      Orcaで進行中のプロジェクト ({orcaOverview.totalProjects}) を開く
                    </button>
                  )}
                </div>
              </div>
            )
          ) : selectedOrcaContext.session || selectedOrcaContext.project ? (
            <OrcaSessionPanel
              project={selectedOrcaContext.project}
              worktree={selectedOrcaContext.worktree}
              session={selectedOrcaContext.session}
              agents={runner.installedAgents}
              defaultAgent={settings.defaultAgent}
              runnerConnected={runner.connected}
              onBackMobile={() => setMobileShowDetail(false)}
              onSelectSession={(sid) => setSelectedOrcaSessionId(sid)}
              onToast={showToast}
              onRefreshOverview={refreshOrcaOverview}
            />
          ) : (
            <div className="flex h-full items-center justify-center px-8">
              <div className="max-w-md text-center">
                <h2 className="text-[17px] font-semibold text-[var(--ink-primary)]">
                  Orcaで進行中のプロジェクトを選択してください
                </h2>
                <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--ink-secondary)]">
                  左の一覧から進行中のチャットやプロジェクトを選ぶと、最新の会話履歴やエージェントからの質問を確認して、そのまま回答・追加指示を送れます。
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
