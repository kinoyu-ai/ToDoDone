import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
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
  X,
  XCircle,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  type InstalledAgentInfo,
  type TaskDetail as TaskDetailType,
  type AutoDecisionRecord,
  type TaskIteration,
} from '@tododone/shared';
import { PIPELINE_STEPS, STATUS_META, formatRelativeTime, formatTimeShort } from '../statusMeta';
import { OrcaSessionPanel } from './OrcaSessionPanel';

interface TaskDetailProps {
  task: TaskDetailType;
  agents: InstalledAgentInfo[];
  runnerConnected: boolean;
  autoDetectEnabled: boolean;
  autoDecisions?: AutoDecisionRecord[];
  nowMs: number;
  onClose: () => void;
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

function badgeStyle(tone: 'neutral' | 'live' | 'alert' | 'done' | 'danger'): React.CSSProperties {
  switch (tone) {
    case 'alert':
      return { backgroundColor: 'var(--alert)', color: 'var(--alert-ink)' };
    case 'live':
      return { backgroundColor: 'var(--live-bg)', color: 'var(--live)' };
    case 'done':
      return { backgroundColor: 'var(--done-bg)', color: 'var(--done)' };
    case 'danger':
      return { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' };
    default:
      return { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)' };
  }
}

export function TaskDetail({
  task,
  agents,
  runnerConnected,
  autoDetectEnabled,
  autoDecisions = [],
  nowMs,
  onClose,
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
  const [tab, setTab] = useState<DetailTab>(task.status === 'blocked' && task.orcaSessionId ? 'chat' : 'spec');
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
    setConfirmDelete(false);
  }, [task.id, task.memo]);

  const meta = STATUS_META[task.status];
  const isActive = ACTIVE_TASK_STATUSES.has(task.status) || task.status === 'blocked';
  const detectCountdownSec =
    task.detectAfter && task.autoWatch && autoDetectEnabled && !isActive
      ? Math.max(0, Math.ceil((Date.parse(task.detectAfter) - nowMs) / 1000))
      : null;
  const memoDirty = memoDraft.trim() !== task.memo.trim();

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

  const handleSaveMemo = async () => {
    const trimmed = memoDraft.trim();
    if (!trimmed || trimmed === task.memo.trim()) return;
    await runAction('save_memo', async () => {
      await onUpdateConfig(task.id, { memo: trimmed });
      onToast(
        autoDetectEnabled && task.autoWatch
          ? 'メモを保存しました。数秒後に自動で反映します'
          : 'メモを保存しました',
      );
    });
  };

  const handleCopyPath = async () => {
    if (!task.localPath) return;
    try {
      await navigator.clipboard.writeText(task.localPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // ignore
    }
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
    <div className="flex h-full flex-col bg-[var(--bg-ground)]">
      {/* Header */}
      <header className="border-b border-[var(--border)] bg-[var(--bg-surface)] px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="font-mono-data inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11.5px] font-semibold"
                style={badgeStyle(meta.tone)}
              >
                {meta.code} · {meta.label}
              </span>
              <span className="font-mono-data tabular-nums text-[12px] text-[var(--ink-3)]">
                Iter {task.currentIteration}/{task.maxIterations}
              </span>
              <span className="text-[12px] text-[var(--ink-3)]">
                {formatRelativeTime(task.updatedAt)}
              </span>
            </div>

            <h2 className="mt-2 text-[18px] font-semibold leading-snug text-[var(--ink)]">
              {task.title}
            </h2>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-[var(--ink-2)]">
              <label className="inline-flex items-center gap-1.5">
                <span className="text-[var(--ink-3)]">Agent</span>
                <select
                  value={task.agent}
                  disabled={isActive}
                  onChange={(e) => void onUpdateConfig(task.id, { agent: e.target.value })}
                  className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2 text-[12px] font-medium text-[var(--ink)] disabled:opacity-60"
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

              {task.githubUrl && (
                <a
                  href={task.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--live)] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                  GitHub
                </a>
              )}

              {task.localPath && (
                <button
                  type="button"
                  onClick={() => void handleCopyPath()}
                  className="font-mono-data inline-flex max-w-[240px] items-center gap-1 truncate rounded-lg bg-[var(--bg-subtle)] px-2 py-1 text-[11.5px] text-[var(--ink-2)] hover:text-[var(--ink)]"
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

          <button
            type="button"
            onClick={onClose}
            aria-label="詳細を閉じる"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Action Row */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {isActive ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('cancel', () => onCancel(task.id))}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-semibold"
              style={{
                backgroundColor: 'var(--danger-bg)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger)',
              }}
            >
              <Square className="h-3.5 w-3.5" strokeWidth={2} />
              停止
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('start', () => onStart(task.id, { specOnly: false }))}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[13px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
            >
              {busyAction === 'start' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              {task.localPath ? '再実行' : '今すぐ制作'}
            </button>
          )}

          {task.status !== 'done' && !isActive && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('done', () => onMarkDone(task.id))}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-medium"
              style={{
                backgroundColor: 'var(--done-bg)',
                borderColor: 'var(--done-border)',
                color: 'var(--done)',
              }}
            >
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
              完了にする
            </button>
          )}

          <div className="ml-auto">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="メモを削除"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-3)] hover:bg-[var(--bg-subtle)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
              </button>
            ) : (
              <div
                className="inline-flex h-10 items-center gap-2 rounded-xl border px-3 text-[12.5px]"
                style={{
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger)',
                }}
              >
                <span>削除しますか</span>
                <button
                  type="button"
                  onClick={() => void runAction('delete', () => onDelete(task.id))}
                  className="font-semibold underline"
                >
                  削除
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-[var(--ink-2)]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 6-step pipeline progress track */}
        <ol className="mt-4 grid grid-cols-6 gap-1.5">
          {PIPELINE_STEPS.map((label, idx) => {
            const stepNum = idx + 1;
            const completed = task.status === 'done' || meta.stepIndex > stepNum;
            const current = task.status !== 'done' && meta.stepIndex === stepNum;
            return (
              <li key={label} className="space-y-1">
                <div
                  className="h-1.5 rounded-full"
                  style={{
                    backgroundColor: completed
                      ? 'var(--done)'
                      : current
                        ? meta.tone === 'alert'
                          ? 'var(--alert)'
                          : 'var(--live)'
                        : 'var(--border)',
                  }}
                />
                <span className="block truncate text-[11px] font-medium text-[var(--ink-3)]">
                  {label}
                </span>
              </li>
            );
          })}
        </ol>

        {/* Contextual Notices */}
        {detectCountdownSec !== null && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12.5px]"
            style={{
              backgroundColor: 'var(--live-bg)',
              borderColor: 'var(--live-border)',
              color: 'var(--live)',
            }}
          >
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Radio className="h-3.5 w-3.5 animate-live-dot" />
              あと {detectCountdownSec} 秒で自動振り分け・開始します
            </span>
            <button
              type="button"
              onClick={() => void onUpdateConfig(task.id, { detectAfter: null, autoWatch: false })}
              className="rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink)]"
            >
              止める
            </button>
          </div>
        )}

        {task.triageReason && (
          <div className="mt-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] text-[var(--ink-2)]">
            <span className="font-mono-data mr-2 font-semibold text-[var(--ink)]">
              {task.targetOrcaRepoName || task.projectSlug || task.triageAction}
            </span>
            {task.triageReason}
          </div>
        )}

        {task.lastError && (
          <div
            className="mt-2.5 flex items-start gap-2 rounded-xl border px-3 py-2 text-[12.5px]"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger)',
            }}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{task.lastError}</span>
          </div>
        )}

        {/* Section Tabs */}
        <nav className="mt-4 -mb-4 flex gap-4 overflow-x-auto">
          {(
            [
              { id: 'spec', label: 'メモ・仕様', icon: FileText, count: task.specJson?.acceptanceCriteria.length },
              { id: 'iterations', label: 'テスト・改善', icon: History, count: task.iterations.length },
              ...(task.orcaSessionId
                ? [{ id: 'chat' as const, label: 'Orca会話', icon: MessageSquare, count: undefined }]
                : []),
              { id: 'logs', label: 'ログ', icon: Terminal, count: task.events.length },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-2.5 text-[13px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--ink)] text-[var(--ink)]'
                    : 'border-transparent text-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="font-mono-data tabular-nums text-[11px] text-[var(--ink-3)]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {tab === 'spec' && (
          <>
            <section>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="text-[12.5px] font-semibold text-[var(--ink-2)]">
                  アイデアメモ（追記して保存すると自動で反映）
                </h3>
                {memoDirty && (
                  <button
                    type="button"
                    disabled={busyAction !== null || isActive}
                    onClick={() => void handleSaveMemo()}
                    className="rounded-lg bg-[var(--btn-primary-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--btn-primary-fg)] disabled:opacity-45"
                  >
                    保存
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
                rows={Math.max(3, Math.min(8, memoDraft.split('\n').length + 1))}
                className="w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-3 text-[14.5px] leading-relaxed text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none disabled:opacity-70"
              />
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[12.5px] font-semibold text-[var(--ink-2)]">
                  仕様書（技術指定なし・振る舞いベース）
                </h3>
                <div className="flex items-center gap-1.5">
                  {!isActive && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('gen_spec', () => onGenerateSpec(task.id))}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                    >
                      {busyAction === 'gen_spec' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {task.specJson ? '再生成' : '仕様作成'}
                    </button>
                  )}
                  {task.specMarkdown && !editingSpec && !isActive && (
                    <button
                      type="button"
                      onClick={() => {
                        setSpecDraft(task.specMarkdown ?? '');
                        setEditingSpec(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      編集
                    </button>
                  )}
                </div>
              </div>

              {editingSpec ? (
                <div className="space-y-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4">
                  <textarea
                    value={specDraft}
                    onChange={(e) => setSpecDraft(e.target.value)}
                    rows={14}
                    className="font-mono-data w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 text-[12.5px] leading-relaxed text-[var(--ink)]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSpec(false)}
                      className="rounded-lg px-3 py-1.5 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction('save_spec', async () => {
                          await onSaveSpecMarkdown(task.id, specDraft);
                          setEditingSpec(false);
                        })
                      }
                      className="rounded-lg bg-[var(--btn-primary-bg)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--btn-primary-fg)]"
                    >
                      仕様書を保存
                    </button>
                  </div>
                </div>
              ) : task.specJson ? (
                <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-5">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-[16px] font-semibold text-[var(--ink)]">{task.specJson.title}</h4>
                      <span className="font-mono-data text-[12px] text-[var(--ink-3)]">
                        {task.projectSlug ?? task.specJson.projectSlug}
                      </span>
                    </div>
                    <p className="mt-1 text-[14px] leading-relaxed text-[var(--ink-2)]">
                      {task.specJson.summary}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4">
                    <div className="flex items-center justify-between">
                      <h5 className="text-[12.5px] font-semibold text-[var(--ink)]">受け入れ条件</h5>
                      {latestFeedback && (
                        <span className="font-mono-data tabular-nums text-[12px] font-semibold text-[var(--ink-2)]">
                          SCORE {latestFeedback.score}/100
                        </span>
                      )}
                    </div>
                    <ul className="mt-2.5 space-y-2">
                      {task.specJson.acceptanceCriteria.map((criterion, i) => {
                        const ev = criteriaEvalMap.get(criterion.trim());
                        return (
                          <li key={i} className="flex items-start gap-2.5 text-[13.5px]">
                            {ev ? (
                              ev.met ? (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--done)]" />
                              ) : (
                                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
                              )
                            ) : (
                              <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--border-strong)]" />
                            )}
                            <div>
                              <div className="text-[var(--ink)]">{criterion}</div>
                              {ev?.note && (
                                <div className="mt-0.5 text-[12px] text-[var(--ink-2)]">{ev.note}</div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <div className="space-y-3 text-[13.5px] text-[var(--ink)]">
                    <div>
                      <h5 className="text-[12px] font-semibold text-[var(--ink-3)]">機能仕様</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.functionalRequirements.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h5 className="text-[12px] font-semibold text-[var(--ink-3)]">使い心地・体験</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.experienceNotes.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h5 className="text-[12px] font-semibold text-[var(--ink-3)]">例外ケース</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.edgeCases.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-8 text-center text-[13.5px] text-[var(--ink-2)]">
                  仕様書はまだ作成されていません
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'iterations' && (
          <section className="space-y-3.5">
            {task.iterations.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-10 text-center text-[13.5px] text-[var(--ink-2)]">
                まだテスト・改善履歴はありません
              </div>
            ) : (
              [...task.iterations].reverse().map((iter: TaskIteration) => (
                <article
                  key={iter.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-data tabular-nums text-[13.5px] font-semibold text-[var(--ink)]">
                        ITER {iter.iteration}
                      </span>
                      <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] text-[var(--ink-2)]">
                        {iter.kind === 'initial'
                          ? '初回制作'
                          : iter.kind === 'user_feedback'
                            ? '追加指示'
                            : '自動改善'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      {iter.feedback && (
                        <span
                          className="font-mono-data tabular-nums rounded-lg px-2 py-0.5 font-semibold"
                          style={
                            iter.feedback.passed
                              ? { backgroundColor: 'var(--done-bg)', color: 'var(--done)' }
                              : { backgroundColor: 'var(--alert)', color: 'var(--alert-ink)' }
                          }
                        >
                          {iter.feedback.passed ? 'PASS' : 'REVISE'} · {iter.feedback.score}
                        </span>
                      )}
                      <span className="font-mono-data tabular-nums text-[var(--ink-3)]">
                        {formatTimeShort(iter.startedAt)}
                      </span>
                    </div>
                  </div>

                  {iter.feedback && (
                    <div className="space-y-2">
                      <p className="text-[13.5px] leading-relaxed text-[var(--ink)]">
                        {iter.feedback.userFacingNotes || iter.feedback.summary}
                      </p>
                      {iter.feedback.feedbackForBuilder && !iter.feedback.passed && (
                        <div className="rounded-xl border border-[var(--alert-border)] bg-[var(--alert-row)] px-3.5 py-2.5 text-[13px] text-[var(--ink)]">
                          <div className="text-[11.5px] font-semibold text-[var(--ink-2)]">
                            Orcaへ返した仕様フィードバック
                          </div>
                          <div className="mt-1 whitespace-pre-wrap leading-relaxed">
                            {iter.feedback.feedbackForBuilder}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {iter.testReport && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-semibold text-[var(--ink-2)]">
                          自動テスト ({iter.testReport.detectedKind})
                        </span>
                        <span
                          className="font-mono-data font-semibold"
                          style={{
                            color: iter.testReport.overallPassed ? 'var(--done)' : 'var(--danger)',
                          }}
                        >
                          {iter.testReport.overallPassed ? 'PASS' : 'FAIL'}
                        </span>
                      </div>

                      {iter.testReport.commands.length > 0 && (
                        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]">
                          {iter.testReport.commands.map((cmd, idx) => {
                            const key = `${iter.id}-${idx}`;
                            const open = Boolean(expandedCmds[key]);
                            return (
                              <div key={key} className="px-3 py-2">
                                <button
                                  type="button"
                                  onClick={() => setExpandedCmds((p) => ({ ...p, [key]: !open }))}
                                  className="flex w-full items-center justify-between gap-2 text-left text-[12.5px]"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    {open ? (
                                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                                    )}
                                    <span
                                      className="font-mono-data font-semibold"
                                      style={{ color: cmd.passed ? 'var(--done)' : 'var(--danger)' }}
                                    >
                                      {cmd.passed ? 'PASS' : 'FAIL'}
                                    </span>
                                    <span className="font-mono-data truncate text-[var(--ink)]">
                                      {cmd.command}
                                    </span>
                                  </div>
                                  <span className="font-mono-data tabular-nums shrink-0 text-[11.5px] text-[var(--ink-3)]">
                                    {(cmd.durationMs / 1000).toFixed(1)}s
                                  </span>
                                </button>
                                {open && (
                                  <pre
                                    className="font-mono-data mt-2 max-h-48 overflow-auto rounded-lg p-3 text-[11.5px] leading-relaxed"
                                    style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
                                  >
                                    {[cmd.stdout, cmd.stderr].filter(Boolean).join('\n') || '(出力なし)'}
                                  </pre>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))
            )}
          </section>
        )}

        {tab === 'chat' && task.orcaSessionId && (
          <div className="min-h-[460px]">
            <OrcaSessionPanel
              sessionId={task.orcaSessionId}
              agents={agents}
              defaultAgent={task.agent}
              runnerConnected={runnerConnected}
              autoDecisions={autoDecisions}
              embedded
              onToast={onToast}
            />
          </div>
        )}

        {tab === 'logs' && (
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)]">
            {task.events.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-[var(--ink-3)]">
                まだログはありません
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {[...task.events].reverse().map((ev) => (
                  <li key={ev.id} className="flex items-start gap-2.5 px-4 py-2.5 text-[12.5px]">
                    <span className="font-mono-data tabular-nums shrink-0 text-[11.5px] text-[var(--ink-3)]">
                      {formatTimeShort(ev.createdAt)}
                    </span>
                    <span className="font-mono-data shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]">
                      {ev.phase}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-[var(--ink)]">{ev.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Follow-up Feedback Bar */}
      {task.localPath && tab !== 'chat' && (
        <form
          onSubmit={submitUserFeedback}
          className="border-t border-[var(--border)] bg-[var(--bg-surface)] p-4"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={feedbackInput}
              onChange={(e) => setFeedbackInput(e.target.value)}
              disabled={isActive || busyAction !== null}
              placeholder="追加の仕様要望を送る（例：完了済みを隠せる切替も欲しい）"
              className="h-11 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!feedbackInput.trim() || isActive || busyAction !== null}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
            >
              {busyAction === 'feedback' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" strokeWidth={2} />
              )}
              送る
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
