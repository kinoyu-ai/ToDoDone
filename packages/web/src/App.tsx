import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  FolderGit2,
  Loader2,
  MonitorSmartphone,
  Moon,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  DEFAULT_SETTINGS,
  EMPTY_AUTONOMY_OVERVIEW,
  EMPTY_ORCA_OVERVIEW,
  type AppSettings,
  type AutoDecisionRecord,
  type AutonomyOverview,
  type AutoTestResult,
  type CreateTaskInput,
  type Mem0HealthStatus,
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
import { AutonomyPanel } from './components/AutonomyPanel';
import { MemoryDrawer } from './components/MemoryDrawer';
import { OrcaSessionPanel, orcaStateTone } from './components/OrcaSessionPanel';
import { QuestionDrawer } from './components/QuestionDrawer';
import { QuickCapture } from './components/QuickCapture';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TaskDetail } from './components/TaskDetail';
import { STATUS_META, formatRelativeTime } from './statusMeta';

type BoardFilter = 'all' | 'question' | 'active' | 'tests' | 'improvements' | 'done';
type ThemeMode = 'light' | 'dark';

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function pickProjectAutoTest(proj: OrcaProjectSummary): AutoTestResult | null {
  let best: AutoTestResult | null = null;
  for (const wt of proj.worktrees) {
    for (const ag of wt.agents) {
      if (!ag.autoTest) continue;
      const st = ag.autoTest.status;
      if (st === 'running' || st === 'judging' || st === 'bug_found') return ag.autoTest;
      if (!best || st === 'passed') best = ag.autoTest;
    }
  }
  return best;
}

function getAutoTestChipMeta(
  autoTest: AutoTestResult | null | undefined,
  agentState?: string | null,
): { label: string; style: React.CSSProperties } | null {
  if (autoTest) {
    if (autoTest.status === 'running' || autoTest.status === 'judging') {
      return {
        label: 'テスト中…',
        style: { backgroundColor: 'var(--live-bg)', color: 'var(--live)' },
      };
    }
    if (autoTest.status === 'bug_found') {
      const count = autoTest.bugs.length || 1;
      return {
        label: autoTest.reportedToOrca ? `バグ ${count}件 · 報告済` : `バグ ${count}件`,
        style: { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' },
      };
    }
    if (autoTest.status === 'passed') {
      return {
        label: 'テスト合格',
        style: { backgroundColor: 'var(--done-bg)', color: 'var(--done)' },
      };
    }
    if (autoTest.status === 'error') {
      return {
        label: 'テストエラー',
        style: { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' },
      };
    }
    if (autoTest.status === 'skipped') {
      return {
        label: 'テスト対象外',
        style: { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-3)' },
      };
    }
  }
  if (agentState && agentState !== 'working') {
    return {
      label: '未テスト',
      style: {
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--ink-2)',
        border: '1px solid var(--border)',
      },
    };
  }
  return null;
}

type SheetTarget =
  | { kind: 'task'; taskId: string }
  | { kind: 'orca_session'; sessionId: string; repoId: string }
  | { kind: 'orca_project'; repoId: string }
  | null;

interface BoardRowItem {
  key: string;
  priority: number; // 0: question, 1: active, 2: fresh done, 3: done/memo
  updatedAtMs: number;
  kind: 'task' | 'orca_live';
  task?: Task;
  project?: OrcaProjectSummary;
  worktree?: OrcaWorktreeSummary;
  agent?: OrcaAgentSummary;
  hasQuestion: boolean;
  isActive: boolean;
  isDone: boolean;
  isFreshDone: boolean;
  questionSessionId: string | null;
  questionReplyTarget: string | null;
  projectLabel: string | null;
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

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('todoo-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [orcaOverview, setOrcaOverview] = useState<OrcaOverview>(EMPTY_ORCA_OVERVIEW);
  const [autonomy, setAutonomy] = useState<AutonomyOverview>(EMPTY_AUTONOMY_OVERVIEW);
  const [runner, setRunner] = useState<RunnerStatus>(EMPTY_RUNNER);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);

  // Theme (Light / Dark)
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);

  // Board UI state
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedQuestionKey, setExpandedQuestionKey] = useState<string | null>(null);
  const [sheetTarget, setSheetTarget] = useState<SheetTarget>(null);
  const [selectedTaskDetail, setSelectedTaskDetail] = useState<TaskDetailType | null>(null);
  const [showOtherProjects, setShowOtherProjects] = useState(false);
  const [acknowledgedDoneIds, setAcknowledgedDoneIds] = useState<Record<string, boolean>>({});
  const [inboxDrafts, setInboxDrafts] = useState<Record<string, string>>({});
  const [sendingInboxId, setSendingInboxId] = useState<string | null>(null);
  const [testingSessions, setTestingSessions] = useState<Record<string, boolean>>({});

  const [refreshingOrca, setRefreshingOrca] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [mem0Health, setMem0Health] = useState<Mem0HealthStatus | null>(null);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const sheetRef = useRef<SheetTarget>(null);
  sheetRef.current = sheetTarget;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    api
      .getMem0Health()
      .then((res) => setMem0Health(res.health))
      .catch(() => {
        // ignore startup check error
      });
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('todoo-theme', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sheetRef.current) {
        setSheetTarget(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
    }, 4200);
  }, []);

  const loadTaskDetail = useCallback(async (id: string) => {
    try {
      const res = await api.getTask(id);
      setSelectedTaskDetail(res.task);
    } catch {
      setSelectedTaskDetail(null);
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

  // Live WebSocket connection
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
              if (msg.orcaOverview) setOrcaOverview(msg.orcaOverview);
              if (msg.autonomy) setAutonomy(msg.autonomy);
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
              setSelectedTaskDetail((prev) =>
                prev && prev.id === msg.task.id ? { ...prev, ...msg.task } : prev,
              );
              break;
            }
            case 'task_deleted': {
              setTasks((prev) => prev.filter((t) => t.id !== msg.taskId));
              if (sheetRef.current?.kind === 'task' && sheetRef.current.taskId === msg.taskId) {
                setSheetTarget(null);
                setSelectedTaskDetail(null);
              }
              break;
            }
            case 'iteration_updated': {
              setSelectedTaskDetail((prev) => {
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
              setSelectedTaskDetail((prev) => {
                if (!prev || prev.id !== msg.event.taskId) return prev;
                if (prev.events.some((e) => e.id === msg.event.id)) return prev;
                return { ...prev, events: [...prev.events, msg.event].slice(-300) };
              });
              break;
            }
            case 'runner_status':
              setRunner(msg.runner);
              break;
            case 'orca_overview':
              setOrcaOverview(msg.overview);
              break;
            case 'settings_updated':
              setSettings(msg.settings);
              break;
            case 'autonomy_updated':
              setAutonomy(msg.autonomy);
              if (!msg.autonomy.distillation.running) {
                api
                  .getMem0Health()
                  .then((r) => setMem0Health(r.health))
                  .catch(() => {});
              }
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (alive) reconnectTimer = setTimeout(connect, 2500);
      };

      ws.onerror = () => ws?.close();
    };

    connect();
    return () => {
      alive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    if (sheetTarget?.kind === 'task') {
      void loadTaskDetail(sheetTarget.taskId);
    } else {
      setSelectedTaskDetail(null);
    }
  }, [sheetTarget, loadTaskDetail]);

  // Index live Orca agents by sessionId so tasks linked to an Orca session inherit live `?` state
  const orcaAgentBySession = useMemo(() => {
    const map = new Map<string, { project: OrcaProjectSummary; worktree: OrcaWorktreeSummary; agent: OrcaAgentSummary }>();
    for (const proj of orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          map.set(agent.orcaSessionId, { project: proj, worktree: wt, agent });
        }
      }
    }
    return map;
  }, [orcaOverview.projects]);

  // Build unified Live Gate Board rows:
  // - All todoo memos
  // - Plus any Orca session that is currently working or asking a question (`?`) and not already represented by a task
  // - Remaining idle Orca projects sit quietly in the collapsible section at the bottom
  const { boardRows, idleProjects, counts, testSummary } = useMemo(() => {
    const taskSessionIds = new Set(tasks.map((t) => t.orcaSessionId).filter((s): s is string => Boolean(s)));
    const rows: BoardRowItem[] = [];
    const now = Date.now();

    for (const task of tasks) {
      const linked = task.orcaSessionId ? orcaAgentBySession.get(task.orcaSessionId) : undefined;
      const hasQuestion =
        task.status === 'blocked' ||
        task.status === 'needs_review' ||
        Boolean(linked?.agent.needsAttention);
      const isActive =
        ACTIVE_TASK_STATUSES.has(task.status) ||
        Boolean(task.detectAfter && task.autoWatch && settings.autoDetectEnabled);
      const isDone = task.status === 'done';
      const updatedAtMs = Date.parse(task.updatedAt) || 0;
      const isFreshDone = isDone && !acknowledgedDoneIds[task.id] && now - updatedAtMs < 30 * 60_000;

      const priority = hasQuestion ? 0 : isActive ? 1 : isFreshDone ? 2 : 3;

      rows.push({
        key: `task:${task.id}`,
        priority,
        updatedAtMs,
        kind: 'task',
        task,
        project: linked?.project,
        worktree: linked?.worktree,
        agent: linked?.agent,
        hasQuestion,
        isActive,
        isDone,
        isFreshDone,
        questionSessionId: task.orcaSessionId,
        questionReplyTarget: linked?.agent.replyTarget ?? task.orcaHandle,
        projectLabel: task.targetOrcaRepoName || task.projectSlug || linked?.project.name || null,
      });
    }

    const surfacedSessionIds = new Set<string>();
    for (const proj of orcaOverview.projects) {
      if (proj.name === '~' && proj.totalAgentCount === 0) continue;
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          if (taskSessionIds.has(agent.orcaSessionId)) continue;
          const autoTest = agent.autoTest ?? null;
          const isTesting = autoTest?.status === 'judging' || autoTest?.status === 'running';
          const hasBug = autoTest?.status === 'bug_found';
          const isTestPassed = autoTest?.status === 'passed';
          const isLive = agent.state === 'working' || isTesting;
          const hasQuestion = agent.needsAttention || hasBug;
          if (isLive || hasQuestion || isTestPassed) {
            surfacedSessionIds.add(agent.orcaSessionId);
            rows.push({
              key: `orca:${agent.orcaSessionId}`,
              priority: hasQuestion ? 0 : isLive ? 1 : 2,
              updatedAtMs: agent.updatedAt || wt.lastActivityAt || 0,
              kind: 'orca_live',
              project: proj,
              worktree: wt,
              agent,
              hasQuestion,
              isActive: isLive,
              isDone: isTestPassed && !hasQuestion && !isLive,
              isFreshDone: isTestPassed && !hasQuestion && !isLive,
              questionSessionId: agent.orcaSessionId,
              questionReplyTarget: agent.replyTarget,
              projectLabel: proj.name,
            });
          }
        }
      }
    }

    const allTestRows: BoardRowItem[] = [];
    const testSummary = {
      testing: 0,
      bug: 0,
      passed: 0,
      error: 0,
      skipped: 0,
      untested: 0,
      total: 0,
      runningProject: '',
      runningSummary: '',
      latestProject: '',
      latestStatus: '',
      latestTimeMs: 0,
      latestTimeStr: '',
    };

    for (const proj of orcaOverview.projects) {
      if (proj.name === '~') continue;
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          const at = agent.autoTest ?? null;
          const st = at?.status ?? null;
          let rank = 5;
          if (st === 'running' || st === 'judging') {
            testSummary.testing += 1;
            if (!testSummary.runningProject) {
              testSummary.runningProject = proj.name;
              testSummary.runningSummary = at?.summary || '自動テスト実行中...';
            }
            rank = 0;
          } else if (st === 'bug_found') {
            testSummary.bug += 1;
            rank = 1;
          } else if (st === 'error') {
            testSummary.error += 1;
            rank = 2;
          } else if (st === 'passed') {
            testSummary.passed += 1;
            rank = 3;
          } else if (st === 'skipped') {
            testSummary.skipped += 1;
            rank = 5;
          } else {
            testSummary.untested += 1;
            rank = 4;
          }
          testSummary.total += 1;

          if (at?.updatedAt && (st === 'passed' || st === 'bug_found' || st === 'error')) {
            const ms = Date.parse(at.updatedAt) || 0;
            if (ms > testSummary.latestTimeMs) {
              testSummary.latestTimeMs = ms;
              testSummary.latestProject = proj.name;
              testSummary.latestStatus = st;
              testSummary.latestTimeStr = formatTimeShort(at.updatedAt);
            }
          }

          allTestRows.push({
            key: `orca:${agent.orcaSessionId}`,
            priority: rank,
            updatedAtMs:
              (at?.updatedAt ? Date.parse(at.updatedAt) || 0 : 0) ||
              agent.updatedAt ||
              wt.lastActivityAt ||
              0,
            kind: 'orca_live',
            project: proj,
            worktree: wt,
            agent,
            hasQuestion: Boolean(agent.needsAttention || st === 'bug_found'),
            isActive: agent.state === 'working' || st === 'running' || st === 'judging',
            isDone: st === 'passed',
            isFreshDone: st === 'passed',
            questionSessionId: agent.orcaSessionId,
            questionReplyTarget: agent.replyTarget,
            projectLabel: proj.name,
          });
        }
      }
    }

    allTestRows.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.updatedAtMs - a.updatedAtMs;
    });

    rows.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.updatedAtMs - a.updatedAtMs;
    });

    const totalCounts = {
      all: rows.length,
      question: rows.filter((r) => r.hasQuestion).length + orcaOverview.inboxQuestions.length,
      active: rows.filter((r) => r.isActive).length,
      tests: testSummary.bug > 0 ? testSummary.bug : testSummary.total,
      done: rows.filter((r) => r.isDone).length,
    };

    const q = search.trim().toLowerCase();
    const sourceRows = filter === 'tests' ? allTestRows : rows;
    const filtered = sourceRows.filter((r) => {
      if (filter === 'question' && !r.hasQuestion) return false;
      if (filter === 'active' && !r.isActive) return false;
      if (filter === 'done' && !r.isDone) return false;
      if (q) {
        const hay = [
          r.task?.title,
          r.task?.memo,
          r.projectLabel,
          r.agent?.title,
          r.agent?.lastAssistantMessage,
          r.agent?.autoTest?.summary,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const otherProjs = orcaOverview.projects.filter((p) => {
      if (p.name === '~' && p.totalAgentCount === 0) return false;
      const hasUnshownSessions = p.worktrees.some((w) =>
        w.agents.some((a) => !surfacedSessionIds.has(a.orcaSessionId)),
      );
      return hasUnshownSessions || p.totalAgentCount === 0;
    });

    return {
      boardRows: filtered,
      idleProjects: otherProjs,
      counts: totalCounts,
      testSummary,
    };
  }, [tasks, orcaOverview, orcaAgentBySession, settings.autoDetectEnabled, acknowledgedDoneIds, filter, search]);

  const selectedOrcaSheet = useMemo(() => {
    if (!sheetTarget || sheetTarget.kind === 'task') {
      return { project: null, worktree: null, session: null };
    }
    const proj = orcaOverview.projects.find((p) => p.repoId === sheetTarget.repoId) ?? null;
    if (sheetTarget.kind === 'orca_session') {
      const hit = orcaAgentBySession.get(sheetTarget.sessionId);
      if (hit) return { project: hit.project, worktree: hit.worktree, session: hit.agent };
    }
    return { project: proj, worktree: proj?.worktrees[0] ?? null, session: null };
  }, [sheetTarget, orcaOverview.projects, orcaAgentBySession]);

  const handleCreate = async (input: CreateTaskInput) => {
    try {
      const res = await api.createTask(input);
      const targetLabel =
        res.task.triageAction === 'existing_project' && res.task.targetOrcaRepoName
          ? `「${res.task.targetOrcaRepoName}」`
          : '新規プロジェクト';
      showToast(
        res.task.detectAfter && settings.autoDetectEnabled
          ? `${targetLabel}にメモを追加しました（${settings.autoDetectDelaySeconds}秒後に自動開始）`
          : `${targetLabel}にメモを追加しました`,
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
      showToast(next ? '自動検知をオンにしました' : '自動検知を一時停止しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRunRowAutoTest = async (sessionId: string) => {
    if (testingSessions[sessionId] || !runner.connected) return;
    setTestingSessions((p) => ({ ...p, [sessionId]: true }));
    try {
      const res = await api.runOrcaSessionAutoTest(sessionId, true);
      if (res.overview) setOrcaOverview(res.overview);
      if (res.autoTest.status === 'passed') {
        showToast('自動テストに合格しました');
      } else if (res.autoTest.status === 'bug_found') {
        showToast(
          res.autoTest.reportedToOrca
            ? 'バグを検出し、Orcaへ自動報告しました'
            : '自動テストでバグを検出しました',
          'error',
        );
      } else {
        showToast(res.autoTest.judgmentReason || '自動テスト対象外です');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setTestingSessions((p) => ({ ...p, [sessionId]: false }));
    }
  };

  const handleReplyInbox = async (messageId: string) => {
    const body = (inboxDrafts[messageId] ?? '').trim();
    if (!body || sendingInboxId) return;
    setSendingInboxId(messageId);
    try {
      await api.replyOrcaInbox(messageId, body);
      setInboxDrafts((prev) => ({ ...prev, [messageId]: '' }));
      showToast('回答を送信しました');
      setTimeout(() => void refreshOrcaOverview(), 1000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSendingInboxId(null);
    }
  };

  const handleDismissInbox = async (messageId: string) => {
    try {
      const res = await api.dismissOrcaInbox(messageId);
      setOrcaOverview(res.overview);
      showToast('質問を無視しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDismissRowQuestion = async (row: BoardRowItem) => {
    try {
      if (row.task) {
        const res = await api.dismissTaskQuestion(row.task.id);
        setOrcaOverview(res.overview);
      } else if (row.questionSessionId) {
        const res = await api.dismissOrcaSession(row.questionSessionId);
        setOrcaOverview(res.overview);
      }
      if (expandedQuestionKey === row.key) {
        setExpandedQuestionKey(null);
      }
      showToast('質問を無視しました');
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

  const activeProposalCount = useMemo(
    () =>
      autonomy.proposals.filter(
        (p) => p.status !== 'dismissed' && p.status !== 'applied',
      ).length,
    [autonomy.proposals],
  );

  const handleTriggerDistillation = useCallback(
    async (force = false) => {
      try {
        const res = await api.triggerDistillation({
          force,
          autoProposeAfter: true,
          wait: false,
        });
        if (res.autonomy) setAutonomy(res.autonomy);
        showToast('Orca / Antigravity 対話の Mem0 蒸留を開始しました');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const handleGenerateProposals = useCallback(async () => {
    try {
      const res = await api.generateProposals({ count: 3, wait: false });
      if (res.autonomy) setAutonomy(res.autonomy);
      showToast('Mem0 の記憶から改善案と自動選択を生成しています…');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [showToast]);

  const handleSelectProposalOption = useCallback(
    async (proposalId: string, optionId: string) => {
      try {
        const res = await api.selectProposalOption(proposalId, optionId);
        setAutonomy(res.autonomy);
        showToast('選択案を切り替えました');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const handleExecuteProposal = useCallback(
    async (proposalId: string) => {
      try {
        const res = await api.executeProposal(proposalId);
        setAutonomy(res.autonomy);
        showToast(`「${res.proposal.title}」を Orca 実行キューに追加しました`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const handleDismissProposal = useCallback(
    async (proposalId: string) => {
      try {
        const res = await api.dismissProposal(proposalId);
        setAutonomy(res.autonomy);
        showToast('改善案を見送りました');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const handleDeleteProposal = useCallback(
    async (proposalId: string) => {
      try {
        const res = await api.deleteProposal(proposalId);
        setAutonomy(res.autonomy);
        showToast('改善案を削除しました');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const handleSendAutoDecision = useCallback(
    async (decision: AutoDecisionRecord) => {
      try {
        const res = await api.autoSelectOrcaSession(decision.sessionId, true);
        if (res.autonomy) setAutonomy(res.autonomy);
        if (res.overview) setOrcaOverview(res.overview);
        showToast(`「${decision.selectedLabel ?? '選択案'}」を Orca へ送信しました`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  return (
    <div className="min-h-full bg-[var(--bg-ground)] text-[var(--ink)]">
      {/* Sticky Minimal Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex h-14 max-w-[960px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className="flex h-7 w-7 items-center justify-center rounded-lg border"
                style={{
                  backgroundColor: '#0B0D10',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--alert)]" />
              </span>
              <span className="text-[20px] font-bold tracking-[-0.04em] text-[var(--ink)]">
                todoo
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hidden items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:border-[var(--border-strong)] sm:inline-flex"
              title="TUF01 / Orca 接続状態"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    runner.connected && runner.orcaReady
                      ? 'var(--done)'
                      : runner.connected
                        ? 'var(--alert-border)'
                        : 'var(--ink-3)',
                }}
              />
              <span className="font-mono-data text-[11.5px]">
                {runner.connected
                  ? runner.orcaReady
                    ? `${runner.hostname ?? 'TUF01'} · ORCA`
                    : `${runner.hostname ?? 'TUF01'} · WAIT`
                  : 'OFFLINE'}
              </span>
            </button>

            {!wsConnected && (
              <span className="font-mono-data rounded-md bg-[var(--alert)] px-2 py-0.5 text-[11px] font-semibold text-[var(--alert-ink)]">
                再接続中
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleToggleAutoDetect()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-medium transition-colors"
              style={
                settings.autoDetectEnabled
                  ? {
                      backgroundColor: 'var(--done-bg)',
                      borderColor: 'var(--done-border)',
                      color: 'var(--done)',
                    }
                  : {
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border)',
                      color: 'var(--ink-3)',
                    }
              }
            >
              <Radio
                className={`h-3.5 w-3.5 ${settings.autoDetectEnabled ? 'animate-live-dot' : ''}`}
                strokeWidth={2}
              />
              <span className="hidden sm:inline">自動検知</span>
              <span className="font-mono-data text-[11.5px]">
                {settings.autoDetectEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMemoryOpen(true)}
              aria-label="Mem0 メモリを開く"
              title="Mem0 メモリ（記憶の確認・追加・検索）"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[12.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              <Brain className="h-4 w-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">メモリ</span>
              {mem0Health?.ok && (
                <span className="font-mono-data tabular-nums text-[11px] opacity-80">
                  {mem0Health.totalMemories}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'ライトモードに切替' : 'ダークモードに切替'}
              title={theme === 'dark' ? 'ライトモードに切替' : 'ダークモードに切替'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="設定を開く"
              title="設定"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              <Settings className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Single-Canvas Live Gate Memo Board */}
      <main className="mx-auto max-w-[960px] space-y-5 px-4 py-5 pb-16 sm:px-6 sm:py-7">
        {/* 1. Human Project Picker + Memo Composer */}
        <QuickCapture
          settings={settings}
          agents={runner.installedAgents}
          projects={orcaOverview.projects}
          onCreate={handleCreate}
        />

        {/* 2. Pending Orchestration Inbox Questions (if any) */}
        {orcaOverview.inboxQuestions.length > 0 && (
          <section className="space-y-2">
            {orcaOverview.inboxQuestions.map((q) => (
              <div
                key={q.id}
                className="rounded-2xl border border-[var(--alert-border)] bg-[var(--alert-row)] p-4"
              >
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--ink)]">
                  <span className="font-mono-data inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--alert)] text-[13px] font-bold text-[var(--alert-ink)]">
                    ?
                  </span>
                  <span>{q.subject}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--ink)]">
                  {q.body}
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={inboxDrafts[q.id] ?? ''}
                    onChange={(e) => setInboxDrafts((p) => ({ ...p, [q.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleReplyInbox(q.id);
                      }
                    }}
                    placeholder="回答を入力してEnter"
                    className="h-11 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[14px] text-[var(--ink)]"
                  />
                  <button
                    type="button"
                    disabled={!(inboxDrafts[q.id] ?? '').trim() || sendingInboxId === q.id}
                    onClick={() => void handleReplyInbox(q.id)}
                    className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--alert)] px-4 text-[13.5px] font-semibold text-[var(--alert-ink)] disabled:opacity-40"
                  >
                    {sendingInboxId === q.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    送信
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismissInbox(q.id)}
                    className="inline-flex h-11 items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    無視
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        {/* 2.5 Global Auto-Test Status Strip (always visible above the fold on iPad) */}
        <button
          type="button"
          onClick={() => setFilter((prev) => (prev === 'tests' ? 'all' : 'tests'))}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-colors"
          style={
            !runner.connected || testSummary.bug > 0 || testSummary.error > 0
              ? {
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--ink)',
                }
              : testSummary.testing > 0
                ? {
                    backgroundColor: 'var(--live-bg)',
                    borderColor: 'var(--live-border)',
                    color: 'var(--ink)',
                  }
                : {
                    backgroundColor: 'var(--done-bg)',
                    borderColor: 'var(--done-border)',
                    color: 'var(--ink)',
                  }
          }
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-bold">
              {!runner.connected ? (
                <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} />
              ) : testSummary.testing > 0 ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: 'var(--live)' }} />
              ) : testSummary.bug > 0 || testSummary.error > 0 ? (
                <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} />
              ) : (
                <FlaskConical className="h-4 w-4 shrink-0" style={{ color: 'var(--done)' }} />
              )}
              <span>
                {!runner.connected
                  ? '自動テスト停止中（TUF01 ランナー未接続）'
                  : testSummary.testing > 0
                    ? `自動テスト実行中: ${testSummary.runningProject}`
                    : testSummary.bug > 0 || testSummary.error > 0
                      ? `自動テストで不具合検出（バグ ${testSummary.bug}件${testSummary.error > 0 ? ` / エラー ${testSummary.error}件` : ''}）`
                      : `自動テスト稼働中 · 合格 ${testSummary.passed}件`}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[12px] text-[var(--ink-2)]">
              {!runner.connected
                ? 'TUF01 側ランナーが接続されると確認なしで自動テストを再開します'
                : testSummary.testing > 0
                  ? `${testSummary.runningSummary} · 合格 ${testSummary.passed} · 対象外 ${testSummary.skipped}`
                  : [
                      `対象外 ${testSummary.skipped}件`,
                      testSummary.untested > 0 ? `待機 ${testSummary.untested}件` : null,
                      testSummary.latestProject
                        ? `最新: ${testSummary.latestProject} ${testSummary.latestStatus === 'passed' ? '合格' : '要確認'}${testSummary.latestTimeStr ? ` (${testSummary.latestTimeStr})` : ''}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
            </p>
          </div>
          <span className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--ink)]">
            {filter === 'tests' ? 'ボードへ' : '状況を見る ›'}
          </span>
        </button>

        {/* 2.6 Mem0 Auto-Improvement & Auto-Selection Summary Strip */}
        {(activeProposalCount > 0 ||
          autonomy.distillation.running ||
          autonomy.generatingProposals ||
          autonomy.autoDecisions.length > 0) && (
          <button
            type="button"
            onClick={() => setFilter((prev) => (prev === 'improvements' ? 'all' : 'improvements'))}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-colors"
            style={
              autonomy.distillation.running || autonomy.generatingProposals
                ? {
                    backgroundColor: 'var(--live-bg)',
                    borderColor: 'var(--live-border)',
                    color: 'var(--ink)',
                  }
                : {
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--ink)',
                  }
            }
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-bold">
                {autonomy.distillation.running || autonomy.generatingProposals ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: 'var(--live)' }} />
                ) : (
                  <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--live)' }} />
                )}
                <span>
                  {autonomy.distillation.running
                    ? `Orca / Antigravity 対話を Mem0 に蒸留中 (${autonomy.distillation.processedCount}件 · +${autonomy.distillation.memoriesAdded}記憶)`
                    : autonomy.generatingProposals
                      ? 'Mem0 の記憶から改善案と自動選択を生成中...'
                      : `Mem0 自律改善案 ${activeProposalCount}件（選択肢 自動選択済）`}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[12px] text-[var(--ink-2)]">
                {(() => {
                  const latest = autonomy.proposals.find(
                    (p) => p.status !== 'dismissed',
                  );
                  if (latest) {
                    const opt = latest.options.find((o) => o.id === latest.selectedOptionId);
                    return `最新: [${latest.projectName}] ${latest.title}${opt ? ` → 自動選択: ${opt.label}` : ''}`;
                  }
                  if (autonomy.autoDecisions.length > 0) {
                    const dec = autonomy.autoDecisions[0];
                    return `自動選択ログ: [${dec.projectName}] ${dec.selectedLabel ?? dec.questionHeadline}`;
                  }
                  return 'Mem0 記憶に基づく改善案と自動選択結果を確認できます';
                })()}
              </p>
            </div>
            <span className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] font-semibold text-[var(--ink)]">
              {filter === 'improvements' ? 'ボードへ' : '結果を見る ›'}
            </span>
          </button>
        )}

        {/* 3. Filter Pills & Compact Search */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'すべて', count: counts.all },
                { id: 'question', label: '? 要対応', count: counts.question },
                { id: 'active', label: '進行中', count: counts.active },
                {
                  id: 'tests',
                  label: testSummary.bug > 0 ? 'テスト BUG' : 'テスト',
                  count: counts.tests,
                },
                { id: 'improvements', label: '改善案', count: activeProposalCount },
                { id: 'done', label: 'Done', count: counts.done },
              ] as const
            ).map((f) => {
              const active = filter === f.id;
              const isLitQuestion = f.id === 'question' && f.count > 0;
              const isLitBug = f.id === 'tests' && testSummary.bug > 0 && !active;
              const isLitTesting = f.id === 'tests' && testSummary.testing > 0 && !active && !isLitBug;
              const isLitImprovements =
                f.id === 'improvements' &&
                (activeProposalCount > 0 || autonomy.distillation.running || autonomy.generatingProposals) &&
                !active;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-medium transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--btn-primary-bg)',
                          borderColor: 'var(--btn-primary-bg)',
                          color: 'var(--btn-primary-fg)',
                        }
                      : isLitQuestion
                        ? {
                            backgroundColor: 'var(--alert)',
                            borderColor: 'var(--alert-border)',
                            color: 'var(--alert-ink)',
                          }
                        : isLitBug
                          ? {
                              backgroundColor: 'var(--danger-bg)',
                              borderColor: 'var(--danger-border)',
                              color: 'var(--danger)',
                            }
                          : isLitTesting || isLitImprovements
                            ? {
                                backgroundColor: 'var(--live-bg)',
                                borderColor: 'var(--live-border)',
                                color: 'var(--live)',
                              }
                            : {
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--ink-2)',
                              }
                  }
                >
                  <span>{f.label}</span>
                  <span className="font-mono-data tabular-nums text-[12px] opacity-80">
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            {searchOpen ? (
              <div className="flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3">
                <Search className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                <input
                  type="text"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="検索"
                  className="w-36 bg-transparent text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none sm:w-48"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                  }}
                  aria-label="検索を閉じる"
                  className="text-[var(--ink-3)] hover:text-[var(--ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="検索"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                <Search className="h-4 w-4" strokeWidth={1.75} />
              </button>
            )}

            <button
              type="button"
              onClick={() => void refreshOrcaOverview()}
              disabled={refreshingOrca || !runner.connected}
              aria-label="最新状態を取得"
              title="最新状態を取得"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-40"
            >
              <RefreshCw className={`h-4 w-4 ${refreshingOrca ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4. Live Gate Memo Rows OR Autonomous Improvement Panel */}
        {filter === 'improvements' ? (
          <AutonomyPanel
            autonomy={autonomy}
            mem0Health={mem0Health}
            runnerConnected={runner.connected}
            onlyMajorIssues={settings.proposeOnlyMajorIssues !== false}
            onDistill={handleTriggerDistillation}
            onGenerateProposals={handleGenerateProposals}
            onSelectOption={handleSelectProposalOption}
            onExecuteProposal={handleExecuteProposal}
            onDismissProposal={handleDismissProposal}
            onDeleteProposal={handleDeleteProposal}
            onSendAutoDecision={handleSendAutoDecision}
            onOpenTask={(taskId) => setSheetTarget({ kind: 'task', taskId })}
            onOpenMemories={() => setMemoryOpen(true)}
          />
        ) : (
        <section aria-label="アイデアメモ一覧" className="space-y-2.5">
          {boardRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-12 text-center">
              <p className="text-[15.5px] font-medium text-[var(--ink)]">
                {tasks.length === 0 && counts.all === 0
                  ? '上の欄にアイデアを1行書くと、ここから自動で進みます'
                  : 'この条件に当てはまるメモはありません'}
              </p>
              <p className="mx-auto mt-2 max-w-md text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                対象プロジェクトを選ぶか「新規プロジェクト作成」を選んでメモを追加すると、D:\AI\Projects へのフォルダ＆Git作成・Orca制作・自動テストまで自動で進みます。
              </p>
            </div>
          ) : (
            boardRows.map((row) => {
              const isQuestionOpen = expandedQuestionKey === row.key;
              const task = row.task;
              const agent = row.agent;

              // Determine countdown, subtitle, and right-side status code
              const countdownSec =
                task &&
                task.detectAfter &&
                task.autoWatch &&
                settings.autoDetectEnabled &&
                !ACTIVE_TASK_STATUSES.has(task.status)
                  ? Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))
                  : null;

              const isTestsView = filter === 'tests';
              const humanAction = agent?.humanAction ?? null;
              const autoTest = agent?.autoTest ?? null;
              const isDeviceAction = Boolean(
                row.hasQuestion && humanAction?.needsHumanAction && humanAction.kind === 'device_action',
              );
              const humanActionChip =
                row.hasQuestion && !isTestsView && humanAction?.needsHumanAction
                  ? humanAction.kind === 'device_action'
                    ? 'PC・操作'
                    : humanAction.kind === 'approval'
                      ? '承認待ち'
                      : humanAction.kind === 'review'
                        ? '確認'
                        : '質問'
                  : null;
              const autoTestChip = agent ? getAutoTestChipMeta(autoTest, agent.state) : null;
              const autoTestCmdChip =
                autoTest && autoTest.commandSummary.length > 0 ? autoTest.commandSummary[0] : null;
              const autoTestTime = autoTest?.updatedAt ? formatTimeShort(autoTest.updatedAt) : '';

              const titleText = task ? task.title : agent?.title ?? 'Orca セッション';
              const subtitleText = isTestsView
                ? autoTest
                  ? autoTest.summary || autoTest.judgmentReason
                  : agent?.state === 'working'
                    ? 'Orca 作業中（返答が返ると確認なしで自動テストを実行します）'
                    : '自動テスト待機中（右のボタンから今すぐ実行できます）'
                : autoTest?.status === 'judging'
                  ? '自動テスト構成を確認中...'
                  : autoTest?.status === 'running'
                    ? autoTest.summary || '自動テストを実行中...'
                    : autoTest?.status === 'bug_found'
                      ? autoTest.summary
                      : autoTest?.status === 'passed' && !row.hasQuestion
                        ? autoTest.summary
                        : row.hasQuestion
                          ? humanAction?.needsHumanAction
                            ? humanAction.steps.length > 0
                              ? `${humanAction.headline}（手順 ${humanAction.steps.length}件）`
                              : `${humanAction.headline} — ${humanAction.summary}`
                            : agent?.extractedQuestion?.summary ||
                              agent?.attentionReason ||
                              (task?.status === 'needs_review' ? '確認・フィードバック待ち' : 'Orcaから質問があります')
                          : countdownSec !== null
                            ? `あと ${countdownSec} 秒で自動開始`
                            : task
                              ? task.triageReason || task.memo
                              : agent?.lastAssistantMessage || 'Orcaで実行中';

              const statusMeta = task ? STATUS_META[task.status] : null;
              const orcaTone = agent ? orcaStateTone(agent.state) : null;
              const statusCode =
                autoTest?.status === 'judging'
                  ? 'TEST判定'
                  : autoTest?.status === 'running'
                    ? 'TESTING'
                    : row.hasQuestion
                      ? '回答待ち'
                      : countdownSec !== null
                        ? `${countdownSec}s`
                        : task
                          ? task.currentIteration > 0 && task.status !== 'done'
                            ? `${statusMeta!.code} ${task.currentIteration}/${task.maxIterations}`
                            : statusMeta!.code
                          : orcaTone?.code ?? 'LIVE';

              const openDetail = () => {
                if (task) {
                  if (row.isFreshDone) {
                    setAcknowledgedDoneIds((p) => ({ ...p, [task.id]: true }));
                  }
                  setSheetTarget({ kind: 'task', taskId: task.id });
                } else if (agent && row.project) {
                  setSheetTarget({
                    kind: 'orca_session',
                    sessionId: agent.orcaSessionId,
                    repoId: row.project.repoId,
                  });
                }
              };

              const toggleQuestion = (e: React.MouseEvent) => {
                e.stopPropagation();
                if (row.questionSessionId) {
                  setExpandedQuestionKey((prev) => (prev === row.key ? null : row.key));
                } else {
                  openDetail();
                }
              };

              return (
                <article
                  key={row.key}
                  className="overflow-hidden rounded-2xl border transition-[background-color,border-color]"
                  style={
                    isTestsView
                      ? autoTest?.status === 'bug_found' || autoTest?.status === 'error'
                        ? {
                            backgroundColor: 'var(--danger-bg)',
                            borderColor: 'var(--danger-border)',
                            borderWidth: '1.5px',
                          }
                        : autoTest?.status === 'passed'
                          ? {
                              backgroundColor: 'var(--done-bg)',
                              borderColor: 'var(--done-border)',
                              borderWidth: '1.5px',
                            }
                          : {
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border)',
                            }
                      : row.hasQuestion
                        ? {
                            backgroundColor: 'var(--alert-row)',
                            borderColor: 'var(--alert-border)',
                            borderWidth: '1.5px',
                          }
                        : row.isFreshDone
                          ? {
                              backgroundColor: 'var(--done-bg)',
                              borderColor: 'var(--done-border)',
                              borderWidth: '1.5px',
                            }
                          : {
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border)',
                            }
                  }
                >
                  <div className="flex items-center gap-3 px-4 py-3.5 sm:gap-4 sm:px-5 sm:py-4">
                    {/* Left Status Glyph */}
                    {isTestsView ? (
                      <button
                        type="button"
                        onClick={openDetail}
                        aria-label="自動テスト結果を開く"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                        style={
                          autoTest?.status === 'bug_found' || autoTest?.status === 'error'
                            ? { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' }
                            : autoTest?.status === 'passed'
                              ? { backgroundColor: 'var(--done-bg)', color: 'var(--done)' }
                              : autoTest?.status === 'running' || autoTest?.status === 'judging'
                                ? { backgroundColor: 'var(--live-bg)', color: 'var(--live)' }
                                : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-3)' }
                        }
                      >
                        {autoTest?.status === 'bug_found' || autoTest?.status === 'error' ? (
                          <AlertTriangle className="h-5 w-5" strokeWidth={2.2} />
                        ) : autoTest?.status === 'passed' ? (
                          <Check className="h-5 w-5" strokeWidth={2.5} />
                        ) : autoTest?.status === 'running' || autoTest?.status === 'judging' ? (
                          <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.2} />
                        ) : (
                          <FlaskConical className="h-4.5 w-4.5" strokeWidth={1.9} />
                        )}
                      </button>
                    ) : row.hasQuestion ? (
                      <button
                        type="button"
                        onClick={toggleQuestion}
                        aria-label={isDeviceAction ? '必要なPC・デバイス操作を確認' : '質問を確認して回答'}
                        className="font-mono-data flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--alert)] text-[20px] font-bold text-[var(--alert-ink)] transition-colors hover:bg-[var(--alert-hover)]"
                      >
                        {isDeviceAction ? (
                          <MonitorSmartphone className="h-5 w-5" strokeWidth={2.2} />
                        ) : (
                          '?'
                        )}
                      </button>
                    ) : row.isDone ? (
                      <button
                        type="button"
                        onClick={openDetail}
                        aria-label="完了済みメモを開く"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                        style={{ backgroundColor: 'var(--done-bg)', color: 'var(--done)' }}
                      >
                        <Check className="h-5 w-5" strokeWidth={2.5} />
                      </button>
                    ) : row.isActive ? (
                      <button
                        type="button"
                        onClick={openDetail}
                        aria-label="進行中メモを開く"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                        style={{ backgroundColor: 'var(--live-bg)', color: 'var(--live)' }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full animate-live-dot"
                          style={{ backgroundColor: 'var(--live)' }}
                        />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={openDetail}
                        aria-label="メモを開く"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-3)]"
                      >
                        <span className="h-3 w-3 rounded-full border-2 border-[var(--border-strong)]" />
                      </button>
                    )}

                    {/* Center Idea Text (tap to open full details) */}
                    <button
                      type="button"
                      onClick={openDetail}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-baseline gap-2.5">
                        <span className="line-clamp-2 text-[15.5px] font-medium leading-snug text-[var(--ink)] sm:text-[16px]">
                          {titleText}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-[var(--ink-2)]">
                        {row.projectLabel && (
                          <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-2)]">
                            {row.projectLabel}
                          </span>
                        )}
                        {humanActionChip && (
                          <span
                            className="font-mono-data rounded px-1.5 py-0.5 text-[11px] font-bold"
                            style={{ backgroundColor: 'var(--alert)', color: 'var(--alert-ink)' }}
                          >
                            {humanActionChip}
                          </span>
                        )}
                        {autoTestChip && (
                          <span
                            className="font-mono-data rounded px-1.5 py-0.5 text-[11px] font-bold"
                            style={autoTestChip.style}
                          >
                            {autoTestChip.label}
                          </span>
                        )}
                        {autoTestCmdChip && (
                          <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
                            {autoTestCmdChip}
                          </span>
                        )}
                        {autoTestTime && (
                          <span className="font-mono-data text-[11px] text-[var(--ink-3)]">
                            {autoTestTime}
                          </span>
                        )}
                        <span className="line-clamp-1 flex-1 text-[var(--ink-2)]">
                          {subtitleText}
                        </span>
                      </div>
                    </button>

                    {/* Right Status beside Idea (Question `?` button OR crisp status pill) */}
                    <div className="flex shrink-0 items-center gap-2">
                      {isTestsView && row.questionSessionId ? (
                        <button
                          type="button"
                          disabled={
                            !runner.connected ||
                            Boolean(testingSessions[row.questionSessionId]) ||
                            autoTest?.status === 'running' ||
                            autoTest?.status === 'judging'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRunRowAutoTest(row.questionSessionId!);
                          }}
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                        >
                          {testingSessions[row.questionSessionId] ||
                          autoTest?.status === 'running' ||
                          autoTest?.status === 'judging' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FlaskConical className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {testingSessions[row.questionSessionId] ||
                            autoTest?.status === 'running' ||
                            autoTest?.status === 'judging'
                              ? '実行中…'
                              : autoTest
                                ? '再テスト'
                                : 'テスト実行'}
                          </span>
                        </button>
                      ) : row.hasQuestion ? (
                        <>
                          <button
                            type="button"
                            onClick={toggleQuestion}
                            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--alert)] px-3.5 text-[13.5px] font-semibold text-[var(--alert-ink)] transition-colors hover:bg-[var(--alert-hover)]"
                          >
                            {isDeviceAction ? (
                              <MonitorSmartphone className="h-4 w-4" strokeWidth={2.2} />
                            ) : (
                              <span className="font-mono-data font-bold">?</span>
                            )}
                            <span>
                              {isQuestionOpen ? '閉じる' : isDeviceAction ? '操作を見る' : '答える'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDismissRowQuestion(row);
                            }}
                            title="この質問を無視する"
                            className="inline-flex h-11 items-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                          >
                            無視
                          </button>
                        </>
                      ) : row.isDone ? (
                        <button
                          type="button"
                          onClick={openDetail}
                          className="font-mono-data inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold"
                          style={{
                            backgroundColor: 'var(--done-bg)',
                            borderColor: 'var(--done-border)',
                            color: 'var(--done)',
                          }}
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          <span>DONE</span>
                        </button>
                      ) : row.isActive ? (
                        <button
                          type="button"
                          onClick={openDetail}
                          className="font-mono-data tabular-nums inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-semibold"
                          style={{
                            backgroundColor: 'var(--live-bg)',
                            borderColor: 'var(--live-border)',
                            color: 'var(--live)',
                          }}
                        >
                          <span>{statusCode}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={openDetail}
                          className="font-mono-data inline-flex h-10 items-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--ink-2)]"
                        >
                          {statusCode}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Question & Tap-to-Select Choices Drawer */}
                  {isQuestionOpen && !isTestsView && row.questionSessionId && (
                    <QuestionDrawer
                      sessionId={row.questionSessionId}
                      replyTarget={row.questionReplyTarget}
                      projectName={row.projectLabel ?? titleText}
                      initialQuestion={agent?.extractedQuestion ?? null}
                      initialAction={humanAction}
                      initialAutoTest={autoTest}
                      fallbackMessage={agent?.lastAssistantMessage ?? null}
                      runnerConnected={runner.connected}
                      onAnswered={() => {
                        setExpandedQuestionKey(null);
                        setTimeout(() => void refreshOrcaOverview(), 1000);
                      }}
                      onDismiss={() => handleDismissRowQuestion(row)}
                      onOpenFullChat={() => {
                        setExpandedQuestionKey(null);
                        if (task) {
                          setSheetTarget({ kind: 'task', taskId: task.id });
                        } else if (row.project && agent) {
                          setSheetTarget({
                            kind: 'orca_session',
                            sessionId: agent.orcaSessionId,
                            repoId: row.project.repoId,
                          });
                        }
                      }}
                      onClose={() => setExpandedQuestionKey(null)}
                      onToast={showToast}
                    />
                  )}
                </article>
              );
            })
          )}
        </section>
        )}

        {/* 5. Quiet Collapsible Section for Other Idle Orca Projects */}
        {idleProjects.length > 0 && (
          <section className="pt-2">
            <button
              type="button"
              onClick={() => setShowOtherProjects((v) => !v)}
              className="flex h-11 w-full items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-4 text-[13.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
            >
              <span className="inline-flex items-center gap-2">
                {showOtherProjects ? (
                  <ChevronDown className="h-4 w-4 text-[var(--ink-3)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[var(--ink-3)]" />
                )}
                <FolderGit2 className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.75} />
                <span>待機中の Orca プロジェクト</span>
              </span>
              <span className="font-mono-data tabular-nums text-[12px] text-[var(--ink-3)]">
                {idleProjects.length}
              </span>
            </button>

            {showOtherProjects && (
              <div className="mt-2 divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)]">
                {idleProjects.map((proj) => {
                  const latestAgent = proj.worktrees.flatMap((w) => w.agents)[0];
                  const projTest = pickProjectAutoTest(proj);
                  const projTestChip = projTest ? getAutoTestChipMeta(projTest, 'done') : null;
                  return (
                    <button
                      key={proj.repoId}
                      type="button"
                      onClick={() =>
                        setSheetTarget(
                          latestAgent
                            ? {
                                kind: 'orca_session',
                                sessionId: latestAgent.orcaSessionId,
                                repoId: proj.repoId,
                              }
                            : { kind: 'orca_project', repoId: proj.repoId },
                        )
                      }
                      className="flex min-h-[60px] w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-data text-[13.5px] font-semibold text-[var(--ink)]">
                            {proj.name}
                          </span>
                          {projTestChip && (
                            <span
                              className="font-mono-data rounded px-1.5 py-0.5 text-[10.5px] font-bold"
                              style={projTestChip.style}
                            >
                              {projTestChip.label}
                            </span>
                          )}
                          {latestAgent && (
                            <span className="font-mono-data text-[11.5px] text-[var(--ink-3)]">
                              {latestAgent.agent}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[12.5px] text-[var(--ink-2)]">
                          {proj.description || latestAgent?.title || proj.path}
                        </p>
                      </div>
                      <span className="shrink-0 text-[12px] text-[var(--ink-3)]">
                        {proj.lastActivityAt > 0
                          ? formatRelativeTime(new Date(proj.lastActivityAt).toISOString())
                          : '待機'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Right Slide-Over Inspector Sheet (Only opens when user taps a row for full detail) */}
      {sheetTarget && (
        <div
          className="fixed inset-0 z-40 flex justify-end"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setSheetTarget(null)}
        >
          <div
            className="animate-sheet-in h-full w-full max-w-[660px] border-l border-[var(--border)] bg-[var(--bg-ground)]"
            onClick={(e) => e.stopPropagation()}
          >
            {sheetTarget.kind === 'task' && selectedTaskDetail ? (
              <TaskDetail
                task={selectedTaskDetail}
                agents={runner.installedAgents}
                runnerConnected={runner.connected}
                autoDetectEnabled={settings.autoDetectEnabled}
                autoDecisions={autonomy.autoDecisions}
                nowMs={nowMs}
                onClose={() => setSheetTarget(null)}
                onStart={(id, opts) =>
                  withErrorToast(() => api.startTask(id, opts), '実行キューに追加しました')
                }
                onGenerateSpec={(id) =>
                  withErrorToast(async () => {
                    await api.generateSpecOnly(id);
                    await loadTaskDetail(id);
                  }, '仕様書を作成しました')
                }
                onSaveSpecMarkdown={(id, markdown) =>
                  withErrorToast(async () => {
                    await api.patchTask(id, { specMarkdown: markdown });
                    await loadTaskDetail(id);
                  }, '仕様書を保存しました')
                }
                onSendFeedback={(id, fb) =>
                  withErrorToast(() => api.sendFeedback(id, fb), '追加要望を送信しました')
                }
                onCancel={(id) => withErrorToast(() => api.cancelTask(id), '実行を停止しました')}
                onMarkDone={(id) => withErrorToast(() => api.markDone(id), '完了にしました')}
                onDelete={(id) => withErrorToast(() => api.deleteTask(id), 'メモを削除しました')}
                onUpdateConfig={(id, patch) => withErrorToast(() => api.patchTask(id, patch))}
                onToast={showToast}
              />
            ) : selectedOrcaSheet.session || selectedOrcaSheet.project ? (
              <OrcaSessionPanel
                project={selectedOrcaSheet.project}
                worktree={selectedOrcaSheet.worktree}
                session={selectedOrcaSheet.session}
                agents={runner.installedAgents}
                defaultAgent={settings.defaultAgent}
                runnerConnected={runner.connected}
                autoDecisions={autonomy.autoDecisions}
                onClose={() => setSheetTarget(null)}
                onSelectSession={(sid) =>
                  setSheetTarget({
                    kind: 'orca_session',
                    sessionId: sid,
                    repoId: selectedOrcaSheet.project?.repoId ?? '',
                  })
                }
                onToast={showToast}
                onRefreshOverview={refreshOrcaOverview}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-[14px] text-[var(--ink-2)]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                読み込み中…
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mem0 Memory Drawer */}
      <MemoryDrawer
        open={memoryOpen}
        projects={orcaOverview.projects}
        distillation={autonomy.distillation}
        runnerConnected={runner.connected}
        onDistill={handleTriggerDistillation}
        onClose={() => setMemoryOpen(false)}
        onHealthChange={(h) => setMem0Health(h)}
        onToast={showToast}
      />

      {/* Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        runner={runner}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => {
          setSettings(updated);
          api
            .getMem0Health()
            .then((res) => setMem0Health(res.health))
            .catch(() => {});
          showToast('設定を保存しました');
        }}
      />

      {/* Quiet Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-md rounded-xl border px-4 py-3 text-[13.5px] font-medium"
          style={
            toast.kind === 'error'
              ? {
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger)',
                }
              : {
                  backgroundColor: 'var(--btn-primary-bg)',
                  borderColor: 'var(--btn-primary-bg)',
                  color: 'var(--btn-primary-fg)',
                }
          }
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
