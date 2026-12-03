import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Folder,
  Loader2,
  MonitorSmartphone,
  Moon,
  Radio,
  RefreshCw,
  Search,
  Settings,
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

function getAutoTestStatusText(
  autoTest: AutoTestResult | null | undefined,
  agentState?: string | null,
): { label: string; color: string } | null {
  if (autoTest) {
    if (autoTest.status === 'running' || autoTest.status === 'judging') {
      return { label: 'テスト中…', color: 'var(--accent)' };
    }
    if (autoTest.status === 'bug_found') {
      const count = autoTest.bugs.length || 1;
      return {
        label: autoTest.reportedToOrca ? `不具合 ${count}件 · 報告済` : `不具合 ${count}件`,
        color: 'var(--danger)',
      };
    }
    if (autoTest.status === 'passed') {
      return { label: 'テスト合格', color: 'var(--done)' };
    }
    if (autoTest.status === 'error') {
      return { label: 'テストエラー', color: 'var(--danger)' };
    }
    if (autoTest.status === 'skipped') {
      return { label: '対象外', color: 'var(--ink-3)' };
    }
  }
  if (agentState && agentState !== 'working') {
    return { label: '未テスト', color: 'var(--ink-3)' };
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

const FILTER_TITLES: Record<BoardFilter, string> = {
  all: 'todoo',
  question: '要対応',
  active: '進行中',
  tests: '自動テスト',
  improvements: '改善案',
  done: '完了',
};

export function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [orcaOverview, setOrcaOverview] = useState<OrcaOverview>(EMPTY_ORCA_OVERVIEW);
  const [autonomy, setAutonomy] = useState<AutonomyOverview>(EMPTY_AUTONOMY_OVERVIEW);
  const [runner, setRunner] = useState<RunnerStatus>(EMPTY_RUNNER);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wsConnected, setWsConnected] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedQuestionKey, setExpandedQuestionKey] = useState<string | null>(null);
  const [questionDeckIndex, setQuestionDeckIndex] = useState(0);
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

  const orcaAgentBySession = useMemo(() => {
    const map = new Map<
      string,
      { project: OrcaProjectSummary; worktree: OrcaWorktreeSummary; agent: OrcaAgentSummary }
    >();
    for (const proj of orcaOverview.projects) {
      for (const wt of proj.worktrees) {
        for (const agent of wt.agents) {
          map.set(agent.orcaSessionId, { project: proj, worktree: wt, agent });
        }
      }
    }
    return map;
  }, [orcaOverview.projects]);

  const { boardRows, questionQueueRows, idleProjects, counts, testSummary } = useMemo(() => {
    const taskSessionIds = new Set(
      tasks.map((t) => t.orcaSessionId).filter((s): s is string => Boolean(s)),
    );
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
              testSummary.runningSummary = at?.summary || '自動テスト実行中…';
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

    const qRows = rows.filter((r) => r.hasQuestion && r.questionSessionId);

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
      questionQueueRows: qRows,
      idleProjects: otherProjs,
      counts: totalCounts,
      testSummary,
    };
  }, [tasks, orcaOverview, orcaAgentBySession, settings.autoDetectEnabled, acknowledgedDoneIds, filter, search]);

  useEffect(() => {
    if (questionDeckIndex >= questionQueueRows.length && questionQueueRows.length > 0) {
      setQuestionDeckIndex(questionQueueRows.length - 1);
    }
  }, [questionDeckIndex, questionQueueRows.length]);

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
          ? `${targetLabel}に追加しました（${settings.autoDetectDelaySeconds}秒後に自動開始）`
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
      showToast(next ? '自動検知をオンにしました' : '自動検知をオフにしました');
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
            ? '不具合を検出し、Orca へ報告しました'
            : '自動テストで不具合を検出しました',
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
      showToast('質問をスキップしました');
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
      showToast('質問をスキップしました');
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
      autonomy.proposals.filter((p) => p.status !== 'dismissed' && p.status !== 'applied').length,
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
        showToast('Mem0 への対話蒸留を開始しました');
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
      showToast('Mem0 の記憶から改善案を確認しています…');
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
        showToast(`「${res.proposal.title}」を実行キューに追加しました`);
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
        showToast(`「${decision.selectedLabel ?? '選択案'}」を送信しました`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [showToast],
  );

  const activeDeckRow =
    questionQueueRows.length > 0
      ? questionQueueRows[Math.min(questionDeckIndex, questionQueueRows.length - 1)]
      : null;

  // Quiet single-line Apple subtitle reflecting live workspace status
  const statusSummaryLine = useMemo(() => {
    if (!wsConnected) return 'サーバーに再接続しています…';
    if (!runner.connected) return 'TUF01 ランナー待機中 · メモ登録のみ利用できます';
    if (testSummary.testing > 0) {
      return `${testSummary.runningProject} の自動テストを実行中`;
    }
    if (testSummary.bug > 0) {
      return `自動テストで不具合 ${testSummary.bug}件を検出`;
    }
    if (autonomy.distillation.running) {
      return `過去対話を Mem0 に蒸留中（${autonomy.distillation.processedCount}件）`;
    }
    if (counts.question > 0) {
      return `確認が必要な項目が ${counts.question}件あります`;
    }
    if (counts.active > 0) {
      return `${counts.active}件の作業がバックグラウンドで進行中`;
    }
    return `自動テスト稼働中 · 合格 ${testSummary.passed}件`;
  }, [wsConnected, runner.connected, testSummary, autonomy.distillation, counts]);

  const navItems = [
    { id: 'all' as const, label: 'すべて', count: counts.all },
    { id: 'question' as const, label: '要対応', count: counts.question, accent: counts.question > 0 ? 'alert' : null },
    { id: 'active' as const, label: '進行中', count: counts.active, accent: null },
    {
      id: 'tests' as const,
      label: 'テスト',
      count: testSummary.bug > 0 ? testSummary.bug : testSummary.passed,
      accent: testSummary.bug > 0 ? 'danger' : null,
    },
    {
      id: 'improvements' as const,
      label: '改善案',
      count: activeProposalCount,
      accent: activeProposalCount > 0 ? 'accent' : null,
    },
    { id: 'done' as const, label: '完了', count: counts.done, accent: null },
  ];

  // Rows to display in grouped list (when in 'question' filter with focused Quizlet deck, keep remaining queue visible quietly below)
  const showFocusedDeck =
    (filter === 'all' || filter === 'question') && Boolean(activeDeckRow) && !search.trim();

  const openRowDetail = (row: BoardRowItem) => {
    if (row.task) {
      if (row.isFreshDone) {
        setAcknowledgedDoneIds((p) => ({ ...p, [row.task!.id]: true }));
      }
      setSheetTarget({ kind: 'task', taskId: row.task.id });
    } else if (row.agent && row.project) {
      setSheetTarget({
        kind: 'orca_session',
        sessionId: row.agent.orcaSessionId,
        repoId: row.project.repoId,
      });
    }
  };

  return (
    <div className="min-h-full text-[var(--ink)]">
      {/* Floating Liquid Glass Top Toolbar (No Solid Opaque Header Bar) */}
      <header className="apple-top-scrim sticky top-0 z-30 pointer-events-none">
        <div className="mx-auto flex max-w-[820px] items-center justify-between gap-2 px-4 py-3 sm:px-6 sm:py-3.5">
          {/* Left Floating Liquid Glass Status Pill */}
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="liquid-glass-sm liquid-glass-interactive inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium text-[var(--ink)]"
              title="接続状態と設定"
            >
              <span
                className={`h-2 w-2 rounded-full ${runner.connected && wsConnected ? 'animate-live-dot' : ''}`}
                style={{
                  backgroundColor: !wsConnected
                    ? 'var(--alert)'
                    : runner.connected && runner.orcaReady
                      ? 'var(--done-bright)'
                      : runner.connected
                        ? 'var(--alert)'
                        : 'var(--ink-3)',
                }}
              />
              <span>
                {!wsConnected
                  ? '再接続中'
                  : runner.connected
                    ? runner.hostname ?? 'TUF01'
                    : 'オフライン'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleAutoDetect()}
              className="liquid-glass-sm liquid-glass-interactive hidden h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium sm:inline-flex"
              style={{
                color: settings.autoDetectEnabled ? 'var(--accent)' : 'var(--ink-2)',
              }}
              title="メモの自動検知を切替"
            >
              <Radio className="h-3.5 w-3.5" strokeWidth={2} />
              <span>自動検知 {settings.autoDetectEnabled ? 'オン' : 'オフ'}</span>
            </button>
          </div>

          {/* Right Floating Liquid Glass Action Cluster */}
          <div className="pointer-events-auto flex items-center gap-2">
            {searchOpen ? (
              <div className="liquid-glass-sm flex h-10 items-center gap-2 rounded-full px-3.5">
                <Search className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.8} />
                <input
                  type="text"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="検索"
                  className="w-32 bg-transparent text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none sm:w-44"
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
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="検索"
                className="liquid-glass-sm liquid-glass-interactive flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink)]"
              >
                <Search className="h-[17px] w-[17px]" strokeWidth={1.8} />
              </button>
            )}

            {/* Grouped Liquid Glass Utility Pill */}
            <div className="liquid-glass-sm flex h-10 items-center rounded-full p-1">
              <button
                type="button"
                onClick={() => void refreshOrcaOverview()}
                disabled={refreshingOrca || !runner.connected}
                aria-label="最新状態を取得"
                title="最新状態を取得"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-35"
              >
                <RefreshCw
                  className={`h-[15px] w-[15px] ${refreshingOrca ? 'animate-spin' : ''}`}
                  strokeWidth={1.8}
                />
              </button>

              <button
                type="button"
                onClick={() => setMemoryOpen(true)}
                aria-label="Mem0 メモリ"
                title={
                  mem0Health?.ok ? `Mem0 メモリ (${mem0Health.totalMemories}件)` : 'Mem0 メモリ'
                }
                className="flex h-8 items-center gap-1 rounded-full px-2 text-[var(--ink)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <Brain className="h-[15px] w-[15px]" strokeWidth={1.8} />
                {mem0Health?.ok && (
                  <span className="tabular-nums hidden text-[12px] font-medium text-[var(--ink-2)] sm:inline">
                    {mem0Health.totalMemories}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'ライト外観に切替' : 'ダーク外観に切替'}
                title={theme === 'dark' ? 'ライト外観' : 'ダーク外観'}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                {theme === 'dark' ? (
                  <Sun className="h-[15px] w-[15px]" strokeWidth={1.8} />
                ) : (
                  <Moon className="h-[15px] w-[15px]" strokeWidth={1.8} />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="設定"
                title="設定"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <Settings className="h-[15px] w-[15px]" strokeWidth={1.8} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="mx-auto max-w-[820px] space-y-6 px-4 pt-2 pb-32 sm:px-6 sm:pt-3">
        {/* Apple Large Title Header */}
        <div className="flex flex-col gap-1 px-1">
          <div className="flex items-baseline justify-between gap-4">
            <h1 className="text-[32px] font-bold leading-tight tracking-[-0.03em] text-[var(--ink)] sm:text-[36px]">
              {FILTER_TITLES[filter]}
            </h1>
            {testSummary.bug > 0 && filter !== 'tests' && (
              <button
                type="button"
                onClick={() => setFilter('tests')}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-bg)] px-3 py-1 text-[12.5px] font-medium transition-opacity hover:opacity-85"
                style={{ color: 'var(--danger)' }}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>不具合 {testSummary.bug}件</span>
              </button>
            )}
          </div>
          <p className="text-[14px] text-[var(--ink-2)]">{statusSummaryLine}</p>
        </div>

        {/* 1. Quick Memo Capture (Always calm and one tap away on board views) */}
        {(filter === 'all' || filter === 'active' || filter === 'done') && (
          <QuickCapture
            settings={settings}
            agents={runner.installedAgents}
            projects={orcaOverview.projects}
            onCreate={handleCreate}
          />
        )}

        {/* 2. Quizlet-Layout Focus Question Stage (100% Apple Native Visuals) */}
        {showFocusedDeck && activeDeckRow && activeDeckRow.questionSessionId && (
          <section aria-label="要対応の選択カード">
            <QuestionDrawer
              variant="deck"
              sessionId={activeDeckRow.questionSessionId}
              replyTarget={activeDeckRow.questionReplyTarget}
              projectName={
                activeDeckRow.projectLabel ??
                activeDeckRow.task?.title ??
                activeDeckRow.agent?.title ??
                'Orca'
              }
              initialQuestion={activeDeckRow.agent?.extractedQuestion ?? null}
              initialAction={activeDeckRow.agent?.humanAction ?? null}
              initialAutoTest={activeDeckRow.agent?.autoTest ?? null}
              fallbackMessage={activeDeckRow.agent?.lastAssistantMessage ?? null}
              runnerConnected={runner.connected}
              queueIndex={Math.min(questionDeckIndex, questionQueueRows.length - 1)}
              queueTotal={questionQueueRows.length}
              enableKeyboardShortcuts
              onPrev={() =>
                setQuestionDeckIndex(
                  (i) => (i - 1 + questionQueueRows.length) % questionQueueRows.length,
                )
              }
              onNext={() =>
                setQuestionDeckIndex((i) => (i + 1) % questionQueueRows.length)
              }
              onAnswered={() => {
                setExpandedQuestionKey(null);
                setTimeout(() => void refreshOrcaOverview(), 1000);
              }}
              onDismiss={() => handleDismissRowQuestion(activeDeckRow)}
              onOpenFullChat={() => openRowDetail(activeDeckRow)}
              onToast={showToast}
            />
          </section>
        )}

        {/* 3. Pending Orchestration Inbox Questions (Apple Grouped Card) */}
        {orcaOverview.inboxQuestions.length > 0 &&
          (filter === 'all' || filter === 'question') && (
            <section className="space-y-2.5">
              <h2 className="px-1 text-[13.5px] font-semibold text-[var(--ink-2)]">
                インボックス（{orcaOverview.inboxQuestions.length}）
              </h2>
              <div className="space-y-3">
                {orcaOverview.inboxQuestions.map((q) => {
                  const canSend = Boolean((inboxDrafts[q.id] ?? '').trim()) && sendingInboxId !== q.id;
                  return (
                    <div key={q.id} className="apple-group p-5">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink-2)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: 'var(--alert)' }}
                        />
                        <span className="text-[var(--ink)]">{q.subject}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                        {q.body}
                      </p>
                      <div className="mt-4 flex items-center gap-2">
                        <div className="flex flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface-secondary)] py-1 pl-4 pr-1.5 focus-within:border-[var(--accent)] focus-within:bg-[var(--bg-surface)]">
                          <input
                            type="text"
                            value={inboxDrafts[q.id] ?? ''}
                            onChange={(e) =>
                              setInboxDrafts((p) => ({ ...p, [q.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                void handleReplyInbox(q.id);
                              }
                            }}
                            placeholder="回答を入力…"
                            className="h-9 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={!canSend}
                            onClick={() => void handleReplyInbox(q.id)}
                            aria-label="回答を送信"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-35"
                            style={{
                              backgroundColor: canSend ? 'var(--accent)' : 'var(--bg-subtle)',
                              color: canSend ? 'var(--accent-ink)' : 'var(--ink-3)',
                            }}
                          >
                            {sendingInboxId === q.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDismissInbox(q.id)}
                          className="inline-flex h-10 items-center rounded-full px-3.5 text-[13px] font-medium text-[var(--ink-3)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
                        >
                          スキップ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

        {/* 4. Main View Content: Autonomy Panel OR Apple Inset Grouped Board */}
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
          <section aria-label="項目一覧" className="space-y-3">
            {/* Compact Test Overview Header when in Tests view */}
            {filter === 'tests' && (
              <div className="apple-group flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-[13.5px]">
                <div className="flex flex-wrap items-center gap-4 tabular-nums">
                  <span className="font-medium" style={{ color: 'var(--done)' }}>
                    合格 {testSummary.passed}
                  </span>
                  {testSummary.bug + testSummary.error > 0 && (
                    <span className="font-medium" style={{ color: 'var(--danger)' }}>
                      不具合 {testSummary.bug + testSummary.error}
                    </span>
                  )}
                  {testSummary.testing > 0 && (
                    <span className="font-medium" style={{ color: 'var(--accent)' }}>
                      実行中 {testSummary.testing}
                    </span>
                  )}
                  <span className="text-[var(--ink-3)]">
                    待機・対象外 {testSummary.untested + testSummary.skipped}
                  </span>
                </div>
                {testSummary.latestProject && testSummary.latestTimeStr && (
                  <span className="tabular-nums text-[12.5px] text-[var(--ink-3)]">
                    最新: {testSummary.latestProject} · {testSummary.latestTimeStr}
                  </span>
                )}
              </div>
            )}

            {boardRows.length === 0 ? (
              <div className="apple-group px-6 py-14 text-center">
                <p className="text-[16px] font-medium text-[var(--ink)]">
                  {tasks.length === 0 && counts.all === 0
                    ? 'アイデアを1行書くと自動で始まります'
                    : '該当する項目はありません'}
                </p>
                <p className="mx-auto mt-1.5 max-w-md text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                  {tasks.length === 0 && counts.all === 0
                    ? 'プロジェクトを選ぶか新規プロジェクトとしてメモを追加すると、仕様整理・制作・自動テストまで静かに進みます。'
                    : 'フィルタや検索条件を切り替えて確認できます。'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {showFocusedDeck && boardRows.length > 0 && (
                  <h2 className="px-1 text-[13.5px] font-semibold text-[var(--ink-2)]">
                    {filter === 'question' ? 'すべての要対応' : 'メモと進行状況'}
                  </h2>
                )}

                <div className="apple-group overflow-hidden">
                  {boardRows.map((row, rowIdx) => {
                    const isQuestionOpen = expandedQuestionKey === row.key;
                    const task = row.task;
                    const agent = row.agent;
                    const isTestsView = filter === 'tests';

                    const countdownSec =
                      task &&
                      task.detectAfter &&
                      task.autoWatch &&
                      settings.autoDetectEnabled &&
                      !ACTIVE_TASK_STATUSES.has(task.status)
                        ? Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))
                        : null;

                    const humanAction = agent?.humanAction ?? null;
                    const autoTest = agent?.autoTest ?? null;
                    const isDeviceAction = Boolean(
                      row.hasQuestion &&
                        humanAction?.needsHumanAction &&
                        humanAction.kind === 'device_action',
                    );
                    const testMeta = agent ? getAutoTestStatusText(autoTest, agent.state) : null;

                    const titleText = task ? task.title : agent?.title ?? 'Orca セッション';
                    const subtitleText = isTestsView
                      ? autoTest
                        ? autoTest.summary || autoTest.judgmentReason
                        : agent?.state === 'working'
                          ? '作業完了後に自動でテストします'
                          : 'テスト待機中'
                      : autoTest?.status === 'judging' || autoTest?.status === 'running'
                        ? autoTest.summary || '自動テストを実行中…'
                        : autoTest?.status === 'bug_found'
                          ? autoTest.summary
                          : row.hasQuestion
                            ? humanAction?.needsHumanAction
                              ? humanAction.headline
                              : agent?.extractedQuestion?.summary ||
                                agent?.attentionReason ||
                                '確認・回答が必要です'
                            : countdownSec !== null
                              ? `あと ${countdownSec} 秒で自動開始`
                              : task
                                ? task.triageReason || (task.memo !== task.title ? task.memo : '')
                                : agent?.lastAssistantMessage || 'Orca で進行中';

                    const statusMeta = task ? STATUS_META[task.status] : null;
                    const orcaTone = agent ? orcaStateTone(agent.state) : null;
                    const trailingStatus =
                      autoTest?.status === 'running' || autoTest?.status === 'judging'
                        ? 'テスト中'
                        : countdownSec !== null
                          ? `${countdownSec}秒`
                          : task
                            ? task.currentIteration > 0 && task.status !== 'done'
                              ? `${statusMeta!.label} ${task.currentIteration}/${task.maxIterations}`
                              : statusMeta!.label
                            : orcaTone?.label ?? '進行中';

                    const toggleQuestion = (e: React.MouseEvent) => {
                      e.stopPropagation();
                      if (row.questionSessionId) {
                        const deckIdx = questionQueueRows.findIndex((q) => q.key === row.key);
                        if (showFocusedDeck && deckIdx !== -1) {
                          setQuestionDeckIndex(deckIdx);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        } else {
                          setExpandedQuestionKey((prev) => (prev === row.key ? null : row.key));
                        }
                      } else {
                        openRowDetail(row);
                      }
                    };

                    const isTestingThisRow = Boolean(
                      row.questionSessionId &&
                        (testingSessions[row.questionSessionId] ||
                          autoTest?.status === 'running' ||
                          autoTest?.status === 'judging'),
                    );

                    return (
                      <div
                        key={row.key}
                        className={rowIdx > 0 ? 'border-t border-[var(--separator-inset)]' : ''}
                      >
                        <div className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-[var(--bg-hover)] sm:px-5">
                          {/* Leading Apple Status Circle */}
                          <button
                            type="button"
                            onClick={row.hasQuestion && !isTestsView ? toggleQuestion : () => openRowDetail(row)}
                            aria-label="項目を開く"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
                            style={
                              isTestsView
                                ? autoTest?.status === 'bug_found' || autoTest?.status === 'error'
                                  ? { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' }
                                  : autoTest?.status === 'passed'
                                    ? { backgroundColor: 'var(--done-bg)', color: 'var(--done)' }
                                    : autoTest?.status === 'running' || autoTest?.status === 'judging'
                                      ? { backgroundColor: 'var(--live-bg)', color: 'var(--accent)' }
                                      : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-3)' }
                                : row.hasQuestion
                                  ? { backgroundColor: 'var(--alert-row)', color: 'var(--alert)' }
                                  : row.isDone
                                    ? { backgroundColor: 'var(--done-bg)', color: 'var(--done)' }
                                    : row.isActive
                                      ? { backgroundColor: 'var(--live-bg)', color: 'var(--accent)' }
                                      : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-3)' }
                            }
                          >
                            {isTestsView ? (
                              autoTest?.status === 'bug_found' || autoTest?.status === 'error' ? (
                                <AlertTriangle className="h-4 w-4" strokeWidth={2} />
                              ) : autoTest?.status === 'passed' ? (
                                <Check className="h-4 w-4" strokeWidth={2.5} />
                              ) : autoTest?.status === 'running' || autoTest?.status === 'judging' ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <FlaskConical className="h-4 w-4" strokeWidth={1.8} />
                              )
                            ) : row.hasQuestion ? (
                              isDeviceAction ? (
                                <MonitorSmartphone className="h-4 w-4" strokeWidth={2} />
                              ) : (
                                <span className="text-[16px] font-bold">?</span>
                              )
                            ) : row.isDone ? (
                              <Check className="h-4 w-4" strokeWidth={2.5} />
                            ) : row.isActive ? (
                              <span
                                className="h-2.5 w-2.5 rounded-full animate-live-dot"
                                style={{ backgroundColor: 'var(--accent)' }}
                              />
                            ) : (
                              <span className="h-2.5 w-2.5 rounded-full border-[1.75px] border-[var(--ink-3)]" />
                            )}
                          </button>

                          {/* Center Clean 2-Line Apple List Content */}
                          <button
                            type="button"
                            onClick={() => openRowDetail(row)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="line-clamp-1 text-[15.5px] font-medium leading-snug text-[var(--ink)]">
                              {titleText}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
                              {row.projectLabel && (
                                <span className="shrink-0 font-medium text-[var(--ink-2)]">
                                  {row.projectLabel}
                                </span>
                              )}
                              {isTestsView && testMeta && (
                                <>
                                  {row.projectLabel && <span className="text-[var(--ink-3)]">·</span>}
                                  <span
                                    className="shrink-0 font-medium"
                                    style={{ color: testMeta.color }}
                                  >
                                    {testMeta.label}
                                  </span>
                                </>
                              )}
                              {subtitleText && (
                                <>
                                  {(row.projectLabel || (isTestsView && testMeta)) && (
                                    <span className="text-[var(--ink-3)]">·</span>
                                  )}
                                  <span className="line-clamp-1 flex-1 text-[var(--ink-3)]">
                                    {subtitleText}
                                  </span>
                                </>
                              )}
                            </div>
                          </button>

                          {/* Right Clean Apple Action / Disclosure */}
                          <div className="flex shrink-0 items-center gap-2">
                            {isTestsView && row.questionSessionId ? (
                              <button
                                type="button"
                                disabled={!runner.connected || isTestingThisRow}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRunRowAutoTest(row.questionSessionId!);
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent-tint)] px-3 text-[12.5px] font-medium text-[var(--accent)] transition-opacity hover:opacity-85 disabled:opacity-40"
                              >
                                {isTestingThisRow && <Loader2 className="h-3 w-3 animate-spin" />}
                                <span>{isTestingThisRow ? '実行中' : '再テスト'}</span>
                              </button>
                            ) : row.hasQuestion ? (
                              <button
                                type="button"
                                onClick={toggleQuestion}
                                className="inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-medium transition-opacity hover:opacity-85"
                                style={{
                                  backgroundColor: 'var(--alert-row)',
                                  color: 'var(--alert)',
                                }}
                              >
                                {isQuestionOpen ? '閉じる' : '回答'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openRowDetail(row)}
                                className="inline-flex items-center gap-1 text-[13px] text-[var(--ink-3)]"
                              >
                                <span
                                  className="tabular-nums"
                                  style={
                                    row.isDone
                                      ? { color: 'var(--done)' }
                                      : row.isActive
                                        ? { color: 'var(--accent)' }
                                        : undefined
                                  }
                                >
                                  {trailingStatus}
                                </span>
                                <ChevronRight className="h-4 w-4 opacity-50" strokeWidth={2} />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Quizlet-layout Question Drawer (when toggled directly on a row) */}
                        {isQuestionOpen && !isTestsView && row.questionSessionId && (
                          <QuestionDrawer
                            variant="inline"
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
                              openRowDetail(row);
                            }}
                            onClose={() => setExpandedQuestionKey(null)}
                            onToast={showToast}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* 5. Quiet Collapsible Idle Orca Projects (Apple Grouped Disclosure) */}
        {idleProjects.length > 0 && filter === 'all' && (
          <section className="space-y-2">
            <button
              type="button"
              onClick={() => setShowOtherProjects((v) => !v)}
              className="flex w-full items-center justify-between px-1 py-1 text-[13.5px] font-semibold text-[var(--ink-2)] transition-colors hover:text-[var(--ink)]"
            >
              <span className="inline-flex items-center gap-1.5">
                {showOtherProjects ? (
                  <ChevronDown className="h-4 w-4 text-[var(--ink-3)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[var(--ink-3)]" />
                )}
                <span>待機中のプロジェクト</span>
              </span>
              <span className="tabular-nums text-[12.5px] font-normal text-[var(--ink-3)]">
                {idleProjects.length}
              </span>
            </button>

            {showOtherProjects && (
              <div className="apple-group animate-drawer-drop divide-y divide-[var(--separator-inset)] overflow-hidden">
                {idleProjects.map((proj) => {
                  const latestAgent = proj.worktrees.flatMap((w) => w.agents)[0];
                  const projTest = pickProjectAutoTest(proj);
                  const projTestMeta = projTest ? getAutoTestStatusText(projTest, 'done') : null;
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
                      className="flex min-h-[56px] w-full items-center justify-between gap-3.5 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-hover)] sm:px-5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Folder className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[15px] font-medium text-[var(--ink)]">
                              {proj.name}
                            </span>
                            {projTestMeta && (
                              <span
                                className="shrink-0 text-[12px] font-medium"
                                style={{ color: projTestMeta.color }}
                              >
                                {projTestMeta.label}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[12.5px] text-[var(--ink-3)]">
                            {proj.description || latestAgent?.title || proj.path}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--ink-3)]">
                        <span>
                          {proj.lastActivityAt > 0
                            ? formatRelativeTime(new Date(proj.lastActivityAt).toISOString())
                            : '待機'}
                        </span>
                        <ChevronRight className="h-4 w-4 opacity-45" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Floating Liquid Glass Capsule Tab Bar (Apple iOS 26 / iPadOS 26 Control Layer) */}
      <nav
        aria-label="表示切替"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="liquid-glass no-scrollbar pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full p-1.5">
          {navItems.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] transition-[background-color,color,transform,box-shadow] duration-200 active:scale-95 sm:px-4 ${
                  active
                    ? 'liquid-lens font-semibold text-[var(--accent)]'
                    : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count > 0 && (
                  <span
                    className="tabular-nums inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                    style={
                      item.accent === 'alert'
                        ? { backgroundColor: 'var(--alert)', color: 'var(--alert-ink)' }
                        : item.accent === 'danger'
                          ? { backgroundColor: 'var(--danger)', color: '#ffffff' }
                          : item.accent === 'accent'
                            ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }
                            : active
                              ? { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink)' }
                              : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)' }
                    }
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Floating Apple Inspector Sheet */}
      {sheetTarget && (
        <div
          className="fixed inset-0 z-40 flex justify-end sm:p-3"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setSheetTarget(null)}
        >
          <div
            className="apple-sheet animate-sheet-in h-full w-full max-w-[660px] overflow-hidden sm:rounded-[26px]"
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

      {/* Floating Liquid Glass Top HUD Toast */}
      {toast && (
        <div
          role="status"
          onClick={() => setToast(null)}
          className="liquid-glass-strong animate-toast-pop fixed top-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 cursor-pointer items-center gap-2 rounded-full px-4 py-2.5 text-[13.5px] font-medium text-[var(--ink)]"
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor: toast.kind === 'error' ? 'var(--danger)' : 'var(--accent)',
            }}
          />
          <span className="truncate">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
