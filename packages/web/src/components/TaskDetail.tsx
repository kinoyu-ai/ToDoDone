import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Loader2,
  MessageSquare,
  Play,
  Radio,
  RefreshCw,
  Send,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  type InstalledAgentInfo,
  type TaskDetail as TaskDetailType,
  type TaskIteration,
} from '@tododone/shared';
import { PIPELINE_STEPS, STATUS_META, formatRelativeTime, formatTimeShort } from '../statusMeta';
import { OrcaSessionPanel } from './OrcaSessionPanel';

interface TaskDetailProps {
  task: TaskDetailType;
  agents: InstalledAgentInfo[];
  runnerConnected: boolean;
  autoDetectEnabled: boolean;
  nowMs: number;
  onBackMobile: () => void;
  onStart: (taskId: string, opts?: { specOnly?: boolean; agent?: string; maxIterations?: number }) => Promise<void>;
  onGenerateSpec: (taskId: string) => Promise<void>;
  onSaveSpecMarkdown: (taskId: string, markdown: string) => Promise<void>;
  onSendFeedback: (taskId: string, feedback: string) => Promise<void>;
  onCancel: (taskId: string) => Promise<void>;
  onMarkDone: (taskId: string) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  onUpdateConfig: (
    taskId: string,
    patch: { memo?: string; agent?: string; maxIterations?: number; autoWatch?: boolean; detectAfter?: string | null },
  ) => Promise<void>;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

type DetailTab = 'spec' | 'iterations' | 'chat' | 'logs';

export function TaskDetail({
  task,
  agents,
  runnerConnected,
  autoDetectEnabled,
  nowMs,
  onBackMobile,
  onStart,
  onGenerateSpec,
  onSaveSpecMarkdown,
  onSendFeedback,
  onCancel,
  onMarkDone,
  onDelete,
  onUpdateConfig,
  onToast,
}: TaskDetailProps) {
  const [tab, setTab] = useState<DetailTab>('spec');
  const [copiedPath, setCopiedPath] = useState(false);
  const [editingSpec, setEditingSpec] = useState(false);
  const [specDraft, setSpecDraft] = useState('');
  const [memoDraft, setMemoDraft] = useState(task.memo);
  const [feedbackInput, setFeedbackInput] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedCmds, setExpandedCmds] = useState<Record<string, boolean>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setMemoDraft(task.memo);
  }, [task.id, task.memo]);

  const meta = STATUS_META[task.status];
  const isActive = ACTIVE_TASK_STATUSES.has(task.status) || task.status === 'blocked';
  const detectCountdownSec =
    task.detectAfter && task.autoWatch && autoDetectEnabled && !isActive
      ? Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))
      : null;
  const memoDirty = memoDraft.trim() !== task.memo.trim();

  const handleSaveMemo = async () => {
    const trimmed = memoDraft.trim();
    if (!trimmed || trimmed === task.memo.trim()) return;
    await runAction('save_memo', async () => {
      await onUpdateConfig(task.id, { memo: trimmed });
      onToast(
        autoDetectEnabled && task.autoWatch
          ? 'メモを保存しました。数秒後にローカルLLMが自動で検知して反映します。'
          : 'メモを保存しました。',
      );
    });
  };

  const latestFeedback = useMemo(() => {
    for (let i = task.iterations.length - 1; i >= 0; i--) {
      if (task.iterations[i].feedback) return task.iterations[i].feedback!;
    }
    return null;
  }, [task.iterations]);

  const criteriaEvalMap = useMemo(() => {
    const map = new Map<string, { met: boolean; note: string }>();
    if (!latestFeedback) return map;
    for (const item of latestFeedback.criteriaResults) {
      map.set(item.criterion.trim(), { met: item.met, note: item.note });
    }
    return map;
  }, [latestFeedback]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyPath = async () => {
    if (!task.localPath) return;
    try {
      await navigator.clipboard.writeText(task.localPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const startEditSpec = () => {
    setSpecDraft(task.specMarkdown ?? '');
    setEditingSpec(true);
  };

  const saveEditSpec = async () => {
    await runAction('save_spec', async () => {
      await onSaveSpecMarkdown(task.id, specDraft);
      setEditingSpec(false);
    });
  };

  const submitUserFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = feedbackInput.trim();
    if (!text) return;
    await runAction('feedback', async () => {
      await onSendFeedback(task.id, text);
      setFeedbackInput('');
      setTab('iterations');
    });
  };

  const agentOptions =
    agents.length > 0
      ? agents
      : [
          { id: 'antigravity', label: 'Antigravity' },
          { id: 'claude', label: 'Claude' },
          { id: 'codex', label: 'Codex' },
        ];

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
      {/* Header */}
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
        <div className="max-w-[860px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBackMobile}
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] lg:hidden"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                一覧
              </button>

              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                style={{ backgroundColor: meta.bg, color: meta.fg }}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${meta.active ? 'animate-status-dot' : ''}`}
                  style={{ backgroundColor: meta.dot }}
                />
                {meta.label}
              </span>

              <span className="tabular-nums text-[12px] text-[var(--ink-muted)]">
                Iter {task.currentIteration}/{task.maxIterations}
              </span>
              <span className="text-[12px] text-[var(--ink-muted)]">
                更新 {formatRelativeTime(task.updatedAt)}
              </span>
            </div>

            <h1 className="mt-2 text-[20px] font-semibold leading-snug tracking-[-0.015em] text-[var(--ink-primary)]">
              {task.title}
            </h1>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--ink-secondary)]">
              <label className="inline-flex items-center gap-1.5">
                <span className="text-[var(--ink-muted)]">Agent</span>
                <select
                  value={task.agent}
                  disabled={isActive}
                  onChange={(e) => void onUpdateConfig(task.id, { agent: e.target.value })}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--ink-primary)] disabled:opacity-60"
                >
                  {agentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                  {!agentOptions.some((a) => a.id === task.agent) && (
                    <option value={task.agent}>{task.agent}</option>
                  )}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5">
                <span className="text-[var(--ink-muted)]">最大ループ</span>
                <select
                  value={task.maxIterations}
                  disabled={isActive}
                  onChange={(e) => void onUpdateConfig(task.id, { maxIterations: Number(e.target.value) })}
                  className="tabular-nums rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--ink-primary)] disabled:opacity-60"
                >
                  {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}回
                    </option>
                  ))}
                </select>
              </label>

              {task.githubUrl && (
                <a
                  href={task.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                  GitHub
                </a>
              )}

              {task.localPath && (
                <button
                  type="button"
                  onClick={() => void handleCopyPath()}
                  className="font-mono-data inline-flex max-w-[300px] items-center gap-1 truncate rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                  title={task.localPath}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{task.localPath}</span>
                  {copiedPath ? (
                    <Check className="h-3 w-3 shrink-0 text-[var(--done)]" />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0 opacity-60" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Primary Action Controls */}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {isActive ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('cancel', () => onCancel(task.id))}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#f3c6c3] bg-[var(--error-tint)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--error)] hover:bg-[#fde4e2]"
              >
                <Square className="h-3.5 w-3.5" strokeWidth={2} />
                停止
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('start', () => onStart(task.id, { specOnly: false }))}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busyAction === 'start' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                {task.localPath ? '再実行する' : '制作を開始'}
              </button>
            )}

            {task.status !== 'done' && !isActive && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('done', () => onMarkDone(task.id))}
                className="inline-flex items-center gap-1 rounded-md border border-[#b9e1cc] bg-[var(--done-tint)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--done)] hover:bg-[#dff2e7]"
              >
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                Doneにする
              </button>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="rounded-md p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--error)]"
                title="このメモを削除"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
              </button>
            ) : (
              <div className="flex items-center gap-1 rounded-md border border-[#f3c6c3] bg-[var(--error-tint)] px-2 py-1 text-[12px]">
                <span className="text-[var(--error)]">削除?</span>
                <button
                  type="button"
                  onClick={() => void runAction('delete', () => onDelete(task.id))}
                  className="font-semibold text-[var(--error)] underline"
                >
                  はい
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-[var(--ink-secondary)]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 6-step pipeline progress bar */}
        <ol className="mt-4 grid grid-cols-6 gap-1.5">
          {PIPELINE_STEPS.map((label, idx) => {
            const stepNum = idx + 1;
            const completed = task.status === 'done' || meta.stepIndex > stepNum;
            const current = task.status !== 'done' && meta.stepIndex === stepNum;
            return (
              <li key={label} className="space-y-1">
                <div
                  className="h-1 rounded-full transition-colors"
                  style={{
                    backgroundColor: completed
                      ? 'var(--done)'
                      : current
                        ? 'var(--accent)'
                        : 'var(--border-subtle)',
                  }}
                />
                <span
                  className={`block truncate text-[11px] ${
                    current
                      ? 'font-semibold text-[var(--ink-primary)]'
                      : completed
                        ? 'font-medium text-[var(--done)]'
                        : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {label}
                </span>
              </li>
            );
          })}
        </ol>

        {/* Contextual banners */}
        {detectCountdownSec !== null && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#cfe1f2] bg-[var(--working-tint)] px-3 py-2 text-[12.5px] text-[var(--working)]">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 shrink-0 animate-status-dot" strokeWidth={2} />
              <span className="tabular-nums">
                {detectCountdownSec > 0
                  ? `あと ${detectCountdownSec} 秒でローカルLLMがメモを自動検知し、仕様化・Orca指示を開始します（追記すると猶予が延長されます）。`
                  : 'ローカルLLMによる自動検知を準備しています…'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void onUpdateConfig(task.id, { detectAfter: null, autoWatch: false })}
              className="rounded bg-white px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)] shadow-2xs hover:text-[var(--ink-primary)]"
            >
              自動検知を止める
            </button>
          </div>
        )}

        {task.triageReason && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[12px] text-[var(--ink-secondary)]">
            <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink-primary)]">
              {task.triageAction === 'existing_project'
                ? `既存プロジェクト連携${task.targetOrcaRepoName ? ` (${task.targetOrcaRepoName})` : ''}`
                : task.triageAction === 'reply_session'
                  ? 'Orca質問への自動回答'
                  : task.triageAction === 'memo_only'
                    ? '通常メモ判定'
                    : '新規プロジェクト制作'}
            </span>
            <span>{task.triageReason}</span>
          </div>
        )}

        {!runnerConnected && task.status === 'queued' && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-[#f2d6a7] bg-[var(--warn-tint)] px-3 py-2 text-[12.5px] text-[var(--warn)]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              TUF01 Runner が現在オフラインです。このメモはキューに保存されており、TUF01側で Runner が起動すると自動で開始されます。
            </span>
          </div>
        )}

        {task.status === 'blocked' && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#f2d6a7] bg-[var(--warn-tint)] px-3 py-2 text-[12.5px] text-[var(--warn)]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Orcaエージェントが質問・確認待ち（blocked）になっています。下の「Orca会話」タブから確認・回答できます。
              </span>
            </div>
            {task.orcaSessionId && (
              <button
                type="button"
                onClick={() => setTab('chat')}
                className="rounded bg-white px-2.5 py-1 text-[12px] font-semibold text-[var(--warn)] shadow-2xs hover:bg-[#fffaf0]"
              >
                会話を開いて回答
              </button>
            )}
          </div>
        )}

        {task.lastError && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-[#f3c6c3] bg-[var(--error-tint)] px-3 py-2 text-[12.5px] text-[var(--error)]">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{task.lastError}</span>
          </div>
        )}

        {/* Section tabs */}
        <nav className="mt-4 -mb-4 flex gap-5">
          {(
            [
              { id: 'spec', label: '仕様書', icon: FileText, count: task.specJson?.acceptanceCriteria.length },
              { id: 'iterations', label: 'テスト & フィードバック', icon: History, count: task.iterations.length },
              ...(task.orcaSessionId
                ? [{ id: 'chat' as const, label: 'Orca会話・質問回答', icon: MessageSquare, count: undefined }]
                : []),
              { id: 'logs', label: '実行ログ', icon: Terminal, count: task.events.length },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-[13px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] text-[var(--ink-primary)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="tabular-nums rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.2 text-[11px] text-[var(--ink-secondary)]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="max-w-[860px] space-y-6">
          {tab === 'spec' && (
            <>
              {/* Editable Original Memo — saving automatically triggers Local LLM re-detection */}
              <section>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    メモ（書き足して保存するとローカルLLMが自動で検知してOrcaへ伝えます）
                  </h2>
                  {memoDirty && (
                    <button
                      type="button"
                      disabled={busyAction !== null || isActive}
                      onClick={() => void handleSaveMemo()}
                      className="rounded bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                    >
                      変更を保存
                    </button>
                  )}
                </div>
                <textarea
                  value={memoDraft}
                  onChange={(e) => setMemoDraft(e.target.value)}
                  onBlur={() => {
                    if (memoDirty && !isActive) void handleSaveMemo();
                  }}
                  disabled={isActive}
                  rows={Math.max(3, Math.min(10, memoDraft.split('\n').length + 1))}
                  className="mt-1.5 w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[14px] leading-relaxed text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-75"
                />
              </section>

              {/* Spec Document */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    ローカルLLMによる仕様書（技術指定なし・振る舞いベース）
                  </h2>
                  <div className="flex items-center gap-2">
                    {!isActive && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void runAction('gen_spec', () => onGenerateSpec(task.id))}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                      >
                        {busyAction === 'gen_spec' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        {task.specJson ? '仕様を再生成' : '今すぐ仕様を作成'}
                      </button>
                    )}
                    {task.specMarkdown && !editingSpec && !isActive && (
                      <button
                        type="button"
                        onClick={startEditSpec}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Markdown編集
                      </button>
                    )}
                  </div>
                </div>

                {editingSpec ? (
                  <div className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4">
                    <textarea
                      value={specDraft}
                      onChange={(e) => setSpecDraft(e.target.value)}
                      rows={16}
                      className="font-mono-data w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[12.5px] leading-relaxed text-[var(--ink-primary)]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSpec(false)}
                        className="rounded px-3 py-1.5 text-[12.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEditSpec()}
                        className="rounded bg-[var(--accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[var(--accent-hover)]"
                      >
                        仕様書を保存
                      </button>
                    </div>
                  </div>
                ) : task.specJson ? (
                  <div className="space-y-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-[17px] font-semibold text-[var(--ink-primary)]">
                          {task.specJson.title}
                        </h3>
                        <span className="font-mono-data text-[12px] text-[var(--ink-muted)]">
                          {task.projectSlug ?? task.specJson.projectSlug}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--ink-secondary)]">
                        {task.specJson.summary}
                      </p>
                    </div>

                    {/* Acceptance Criteria with Live Status */}
                    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[13px] font-semibold text-[var(--ink-primary)]">
                          受け入れ条件（Acceptance Criteria）
                        </h4>
                        {latestFeedback && (
                          <span className="tabular-nums text-[12px] font-semibold text-[var(--ink-secondary)]">
                            最新評価スコア {latestFeedback.score}/100
                          </span>
                        )}
                      </div>
                      <ul className="mt-2.5 space-y-2">
                        {task.specJson.acceptanceCriteria.map((criterion, i) => {
                          const evalInfo = criteriaEvalMap.get(criterion.trim());
                          return (
                            <li key={i} className="flex items-start gap-2.5 text-[13.5px]">
                              {evalInfo ? (
                                evalInfo.met ? (
                                  <CheckCircle2
                                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--done)]"
                                    strokeWidth={2}
                                  />
                                ) : (
                                  <XCircle
                                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--error)]"
                                    strokeWidth={2}
                                  />
                                )
                              ) : (
                                <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--border-strong)]" />
                              )}
                              <div>
                                <div className="text-[var(--ink-primary)]">{criterion}</div>
                                {evalInfo?.note && (
                                  <div className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
                                    {evalInfo.note}
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div className="grid gap-5 sm:grid-cols-2">
                      <div>
                        <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                          想定ユーザーと利用シーン
                        </h4>
                        <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                          {task.specJson.targetUsers}
                        </p>
                      </div>
                      <div>
                        <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                          利用シナリオ
                        </h4>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                          {task.specJson.userScenarios.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                        機能仕様（ユーザー視点の振る舞い）
                      </h4>
                      <ul className="mt-1.5 list-disc space-y-1.5 pl-4 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                        {task.specJson.functionalRequirements.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="grid gap-5 sm:grid-cols-2">
                      <div>
                        <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                          使い心地・体験の指針
                        </h4>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                          {task.specJson.experienceNotes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                          例外・境界ケース
                        </h4>
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                          {task.specJson.edgeCases.map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-8 text-center">
                    <p className="text-[13.5px] text-[var(--ink-secondary)]">
                      まだ仕様書は作成されていません。「制作を開始」または「今すぐ仕様を作成」を押すと、ローカルLLMが技術指定を含まない純粋な仕様書を組み立てます。
                    </p>
                  </div>
                )}
              </section>
            </>
          )}

          {tab === 'iterations' && (
            <section className="space-y-4">
              {task.iterations.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-10 text-center text-[13.5px] text-[var(--ink-secondary)]">
                  まだ制作・テストの履歴はありません。タスクを実行すると、イテレーションごとのテスト結果とローカルLLMの仕様ベース評価がここに蓄積されます。
                </div>
              ) : (
                [...task.iterations]
                  .reverse()
                  .map((iter: TaskIteration) => {
                    const kindLabel =
                      iter.kind === 'initial'
                        ? '初回制作'
                        : iter.kind === 'user_feedback'
                          ? 'ユーザー追指示'
                          : '自動フィードバック修正';

                    return (
                      <article
                        key={iter.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums text-[14px] font-semibold text-[var(--ink-primary)]">
                              イテレーション {iter.iteration}
                            </span>
                            <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                              {kindLabel}
                            </span>
                            {iter.status === 'running' && (
                              <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--working)]">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                実行中
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2.5 text-[12px]">
                            {iter.feedback && (
                              <span
                                className={`tabular-nums rounded-full px-2.5 py-0.5 font-semibold ${
                                  iter.feedback.passed
                                    ? 'bg-[var(--done-tint)] text-[var(--done)]'
                                    : 'bg-[var(--warn-tint)] text-[var(--warn)]'
                                }`}
                              >
                                {iter.feedback.passed ? '仕様合格' : '改善必要'} · {iter.feedback.score}/100
                              </span>
                            )}
                            <span className="tabular-nums text-[var(--ink-muted)]">
                              {formatTimeShort(iter.startedAt)}
                            </span>
                          </div>
                        </div>

                        <div className="mt-4 space-y-4">
                          {/* Local LLM Spec Feedback */}
                          {iter.feedback && (
                            <div className="space-y-2.5">
                              <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                                ローカルLLMからの仕様ベース評価・フィードバック
                              </h4>
                              <p className="text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                                {iter.feedback.userFacingNotes || iter.feedback.summary}
                              </p>

                              {iter.feedback.feedbackForBuilder && !iter.feedback.passed && (
                                <div className="rounded-md border border-[#f2d6a7] bg-[var(--warn-tint)] px-3.5 py-2.5 text-[13px] text-[var(--ink-primary)]">
                                  <div className="text-[11.5px] font-semibold text-[var(--warn)]">
                                    Orcaへ返した仕様フィードバック
                                  </div>
                                  <div className="mt-1 whitespace-pre-wrap leading-relaxed">
                                    {iter.feedback.feedbackForBuilder}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Automated Test Report */}
                          {iter.testReport && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <h4 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                                  自動テスト・実動作プローブ（{iter.testReport.detectedKind}）
                                </h4>
                                <span
                                  className={`text-[12px] font-semibold ${
                                    iter.testReport.overallPassed
                                      ? 'text-[var(--done)]'
                                      : 'text-[var(--error)]'
                                  }`}
                                >
                                  {iter.testReport.overallPassed ? 'テスト PASS' : 'テスト FAIL'}
                                </span>
                              </div>

                              {iter.testReport.commands.length > 0 && (
                                <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                                  {iter.testReport.commands.map((cmd, idx) => {
                                    const cmdKey = `${iter.id}-${idx}`;
                                    const open = Boolean(expandedCmds[cmdKey]);
                                    return (
                                      <div key={cmdKey} className="px-3 py-2">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedCmds((prev) => ({ ...prev, [cmdKey]: !open }))
                                          }
                                          className="flex w-full items-center justify-between gap-2 text-left text-[12.5px]"
                                        >
                                          <div className="flex min-w-0 items-center gap-2">
                                            {open ? (
                                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                                            ) : (
                                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                                            )}
                                            <span
                                              className={`font-semibold ${
                                                cmd.passed ? 'text-[var(--done)]' : 'text-[var(--error)]'
                                              }`}
                                            >
                                              {cmd.passed ? 'PASS' : 'FAIL'}
                                            </span>
                                            <span className="font-mono-data truncate text-[var(--ink-primary)]">
                                              {cmd.command}
                                            </span>
                                          </div>
                                          <span className="tabular-nums shrink-0 text-[11.5px] text-[var(--ink-muted)]">
                                            {(cmd.durationMs / 1000).toFixed(1)}s
                                          </span>
                                        </button>

                                        {open && (
                                          <pre className="font-mono-data mt-2 max-h-56 overflow-auto rounded bg-[#1c1917] p-3 text-[11.5px] leading-relaxed text-[#f5f5f4]">
                                            {[cmd.stdout, cmd.stderr].filter(Boolean).join('\n') || '(出力なし)'}
                                          </pre>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {iter.testReport.runtimeProbe.kind !== 'none' && (
                                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[12.5px]">
                                  <div className="font-medium text-[var(--ink-primary)]">
                                    {iter.testReport.runtimeProbe.notes}
                                  </div>
                                  {(iter.testReport.runtimeProbe.browserSnapshot ||
                                    iter.testReport.runtimeProbe.cliOutput) && (
                                    <pre className="font-mono-data mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg-surface)] p-2.5 text-[11.5px] text-[var(--ink-secondary)]">
                                      {(
                                        iter.testReport.runtimeProbe.browserSnapshot ||
                                        iter.testReport.runtimeProbe.cliOutput ||
                                        ''
                                      ).slice(0, 1200)}
                                    </pre>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Agent Summary */}
                          {iter.agentSummary && (
                            <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[12.5px]">
                              <summary className="cursor-pointer font-medium text-[var(--ink-secondary)]">
                                Orcaエージェントの作業報告を表示
                              </summary>
                              <div className="mt-2 whitespace-pre-wrap leading-relaxed text-[var(--ink-primary)]">
                                {iter.agentSummary}
                              </div>
                            </details>
                          )}
                        </div>
                      </article>
                    );
                  })
              )}
            </section>
          )}

          {tab === 'chat' && task.orcaSessionId && (
            <div className="min-h-[480px]">
              <OrcaSessionPanel
                sessionId={task.orcaSessionId}
                agents={agents}
                defaultAgent={task.agent}
                runnerConnected={runnerConnected}
                embedded
                onToast={onToast}
              />
            </div>
          )}

          {tab === 'logs' && (
            <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              {task.events.length === 0 ? (
                <div className="px-5 py-8 text-center text-[13px] text-[var(--ink-muted)]">
                  まだイベントログはありません。
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {[...task.events].reverse().map((ev) => (
                    <li key={ev.id} className="flex items-start gap-3 px-4 py-2.5 text-[12.5px]">
                      <span className="font-mono-data tabular-nums shrink-0 text-[11.5px] text-[var(--ink-muted)]">
                        {formatTimeShort(ev.createdAt)}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.2 text-[11px] font-medium ${
                          ev.level === 'error'
                            ? 'bg-[var(--error-tint)] text-[var(--error)]'
                            : ev.level === 'warn'
                              ? 'bg-[var(--warn-tint)] text-[var(--warn)]'
                              : ev.level === 'success'
                                ? 'bg-[var(--done-tint)] text-[var(--done)]'
                                : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {ev.phase}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-[var(--ink-primary)]">
                        {ev.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Bottom Follow-up Spec Feedback Bar (shown once repo exists) */}
      {task.localPath && (
        <form
          onSubmit={submitUserFeedback}
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-3"
        >
          <div className="flex max-w-[860px] items-center gap-2">
            <input
              type="text"
              value={feedbackInput}
              onChange={(e) => setFeedbackInput(e.target.value)}
              disabled={isActive || busyAction !== null}
              placeholder="追加の仕様フィードバックを送る（例：完了済みの項目を非表示にできる切り替えも欲しい）"
              className="flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-white focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!feedbackInput.trim() || isActive || busyAction !== null}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              {busyAction === 'feedback' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              フィードバック送信
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
