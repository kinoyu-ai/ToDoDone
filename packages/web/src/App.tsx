import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Search,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  DEFAULT_SETTINGS,
  type AppSettings,
  type CreateTaskInput,
  type RunnerStatus,
  type Task,
  type TaskDetail as TaskDetailType,
  type UiWsMessage,
} from '@tododone/shared';
import { api, getUiWsUrl } from './api';
import { QuickCapture } from './components/QuickCapture';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TaskDetail } from './components/TaskDetail';
import { STATUS_META, formatRelativeTime } from './statusMeta';

type FilterMode = 'all' | 'active' | 'review' | 'done';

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
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<TaskDetailType | null>(null);
  const [runner, setRunner] = useState<RunnerStatus>(EMPTY_RUNNER);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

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
              if (!selectedIdRef.current && msg.tasks.length > 0) {
                setSelectedId(msg.tasks[0].id);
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
              if (selectedIdRef.current === msg.taskId) {
                setSelectedId(null);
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
    if (selectedId) {
      void loadTaskDetail(selectedId);
    } else {
      setSelectedDetail(null);
    }
  }, [selectedId, loadTaskDetail]);

  const counts = useMemo(() => {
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
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === 'active' && !ACTIVE_TASK_STATUSES.has(t.status) && t.status !== 'blocked') {
        return false;
      }
      if (filter === 'review' && t.status !== 'needs_review' && t.status !== 'failed') {
        return false;
      }
      if (filter === 'done' && t.status !== 'done') {
        return false;
      }
      if (q) {
        const hay = `${t.title} ${t.memo} ${t.projectSlug ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, filter, search]);

  const handleCreate = async (input: CreateTaskInput) => {
    try {
      const res = await api.createTask(input);
      setSelectedId(res.task.id);
      setMobileShowDetail(true);
      showToast(
        res.task.status === 'queued'
          ? 'メモを追加しました。仕様化から自動で進めます。'
          : '下書きメモを保存しました。',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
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

          <span className="hidden text-[12px] text-[var(--ink-muted)] sm:inline">
            書いて、仕様化して、Orcaで作ってテストまで
          </span>
        </div>

        <div className="flex items-center gap-2.5">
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
        {/* Left Pane: Quick Memo Capture & List */}
        <aside
          className={`flex w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] lg:w-[380px] xl:w-[410px] ${
            mobileShowDetail ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <QuickCapture
            settings={settings}
            agents={runner.installedAgents}
            onCreate={handleCreate}
          />

          {/* Filters & Search */}
          <div className="space-y-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'all', label: 'すべて', count: counts.all },
                  { id: 'active', label: '進行中', count: counts.active },
                  { id: 'review', label: '要確認', count: counts.review },
                  { id: 'done', label: 'Done', count: counts.done },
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
                    <span className="tabular-nums text-[11px] text-[var(--ink-muted)]">{f.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--ink-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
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
                  const selected = task.id === selectedId;
                  const meta = STATUS_META[task.status];
                  return (
                    <li key={task.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(task.id);
                          setMobileShowDetail(true);
                        }}
                        className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${
                          selected
                            ? 'bg-[var(--bg-surface)]'
                            : 'hover:bg-[#ece8df]/70'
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

                          <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                            <span
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.2 font-medium"
                              style={{ backgroundColor: meta.bg, color: meta.fg }}
                            >
                              {meta.shortLabel}
                            </span>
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
        </aside>

        {/* Right Pane: Task Detail Workspace */}
        <main
          className={`min-w-0 flex-1 ${
            mobileShowDetail ? 'block' : 'hidden lg:block'
          }`}
        >
          {selectedDetail ? (
            <TaskDetail
              task={selectedDetail}
              agents={runner.installedAgents}
              runnerConnected={runner.connected}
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
