import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  FolderOpen,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  type AutoDecisionRecord,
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

function toneColor(tone: 'neutral' | 'live' | 'alert' | 'done' | 'danger'): string {
  switch (tone) {
    case 'alert':
      return 'var(--alert)';
    case 'live':
      return 'var(--accent)';
    case 'done':
      return 'var(--done)';
    case 'danger':
      return 'var(--danger)';
    default:
      return 'var(--ink-2)';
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

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'spec', label: '仕様', count: task.specJson?.acceptanceCriteria.length },
    { id: 'iterations', label: 'テスト・改善', count: task.iterations.length },
    ...(task.orcaSessionId ? [{ id: 'chat' as const, label: '会話' }] : []),
    { id: 'logs', label: 'ログ', count: task.events.length },
  ];

  const canSendFeedback = Boolean(feedbackInput.trim()) && !isActive && busyAction === null;

  return (
    <div className="flex h-full flex-col bg-[var(--bg-ground)]">
      {/* Translucent Liquid Glass Header */}
      <header className="liquid-glass-strong shrink-0 border-b border-[var(--separator-inset)] px-5 pt-4 pb-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="font-semibold" style={{ color: toneColor(meta.tone) }}>
                {meta.label}
              </span>
              <span className="text-[var(--ink-3)]">·</span>
              <span className="tabular-nums text-[var(--ink-2)]">
                ループ {task.currentIteration}/{task.maxIterations}
              </span>
              <span className="text-[var(--ink-3)]">·</span>
              <span className="text-[var(--ink-3)]">{formatRelativeTime(task.updatedAt)}</span>
            </div>

            <h2 className="mt-1.5 text-[19px] font-semibold leading-snug tracking-[-0.02em] text-[var(--ink)]">
              {task.title}
            </h2>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-[var(--ink-2)]">
              <label className="inline-flex items-center gap-1.5">
                <span className="text-[var(--ink-3)]">Agent</span>
                <select
                  value={task.agent}
                  disabled={isActive}
                  onChange={(e) => void onUpdateConfig(task.id, { agent: e.target.value })}
                  className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[12.5px] font-medium text-[var(--ink)] focus:outline-none disabled:opacity-55"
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
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:opacity-80"
                >
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>GitHub</span>
                </a>
              )}

              {task.localPath && (
                <button
                  type="button"
                  onClick={() => void handleCopyPath()}
                  className="font-mono-data inline-flex max-w-[230px] items-center gap-1 truncate rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11.5px] text-[var(--ink-2)] hover:text-[var(--ink)]"
                  title={task.localPath}
                >
                  <FolderOpen className="h-3 w-3 shrink-0" />
                  <span className="truncate">{task.localPath}</span>
                  {copiedPath ? (
                    <Check className="h-3 w-3 shrink-0" style={{ color: 'var(--done)' }} />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0 opacity-55" />
                  )}
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="詳細を閉じる"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)]"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        {/* Action Row */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {isActive ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('cancel', () => onCancel(task.id))}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition-opacity hover:opacity-85"
              style={{ backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' }}
            >
              <Square className="h-3 w-3 fill-current" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('start', () => onStart(task.id, { specOnly: false }))}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[13px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {busyAction === 'start' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3 w-3 fill-current" />
              )}
              <span>{task.localPath ? '再実行' : '今すぐ制作'}</span>
            </button>
          )}

          {task.status !== 'done' && !isActive && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('done', () => onMarkDone(task.id))}
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-opacity hover:opacity-85"
              style={{ backgroundColor: 'var(--done-bg)', color: 'var(--done)' }}
            >
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
              <span>完了にする</span>
            </button>
          )}

          <div className="ml-auto">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="メモを削除"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-3)] transition-colors hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.8} />
              </button>
            ) : (
              <div
                className="inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[12.5px]"
                style={{ backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' }}
              >
                <span>削除しますか？</span>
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

        {/* Clean 6-step Apple Progress Track */}
        <ol className="mt-4 grid grid-cols-6 gap-1.5">
          {PIPELINE_STEPS.map((label, idx) => {
            const stepNum = idx + 1;
            const completed = task.status === 'done' || meta.stepIndex > stepNum;
            const current = task.status !== 'done' && meta.stepIndex === stepNum;
            return (
              <li key={label} className="space-y-1">
                <div
                  className="h-[4px] rounded-full transition-colors"
                  style={{
                    backgroundColor: completed
                      ? 'var(--done-bright)'
                      : current
                        ? meta.tone === 'alert'
                          ? 'var(--alert)'
                          : 'var(--accent)'
                        : 'var(--bg-subtle)',
                  }}
                />
                <span className="block truncate text-[11px] font-medium text-[var(--ink-3)]">
                  {label}
                </span>
              </li>
            );
          })}
        </ol>

        {detectCountdownSec !== null && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-[12.5px]"
            style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent)' }}
          >
            <span className="tabular-nums inline-flex items-center gap-1.5 font-medium">
              <Radio className="h-3.5 w-3.5 animate-live-dot" />
              あと {detectCountdownSec} 秒で自動開始
            </span>
            <button
              type="button"
              onClick={() => void onUpdateConfig(task.id, { detectAfter: null, autoWatch: false })}
              className="rounded-full bg-[var(--bg-surface)] px-3 py-0.5 text-[12px] font-medium text-[var(--ink)]"
            >
              止める
            </button>
          </div>
        )}

        {task.lastError && (
          <div
            className="mt-3 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[12.5px]"
            style={{ backgroundColor: 'var(--danger-bg)', color: 'var(--danger)' }}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-words">{task.lastError}</span>
          </div>
        )}

        {/* Apple Segmented Control */}
        <div className="mt-4 flex rounded-full bg-[var(--bg-subtle)] p-1">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex-1 rounded-full py-1.5 text-[13px] font-medium transition-all ${
                  active
                    ? 'liquid-lens text-[var(--ink)]'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="tabular-nums ml-1 text-[11.5px] opacity-65">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {tab === 'spec' && (
          <>
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[13px] font-medium text-[var(--ink-2)]">アイデアメモ</h3>
                {memoDirty && (
                  <button
                    type="button"
                    disabled={busyAction !== null || isActive}
                    onClick={() => void handleSaveMemo()}
                    className="rounded-full bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-[var(--accent-ink)] disabled:opacity-45"
                  >
                    保存
                  </button>
                )}
              </div>
              <div className="apple-group overflow-hidden p-4">
                <textarea
                  value={memoDraft}
                  onChange={(e) => setMemoDraft(e.target.value)}
                  onBlur={() => {
                    if (memoDirty && !isActive) void handleSaveMemo();
                  }}
                  disabled={isActive}
                  rows={Math.max(3, Math.min(8, memoDraft.split('\n').length + 1))}
                  className="w-full resize-y bg-transparent text-[15px] leading-relaxed text-[var(--ink)] focus:outline-none disabled:opacity-70"
                />
                {task.triageReason && (
                  <p className="mt-2 border-t border-[var(--separator-inset)] pt-2 text-[12.5px] text-[var(--ink-3)]">
                    {task.targetOrcaRepoName || task.projectSlug || task.triageAction} — {task.triageReason}
                  </p>
                )}
              </div>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[13px] font-medium text-[var(--ink-2)]">プロダクト仕様書</h3>
                <div className="flex items-center gap-1">
                  {!isActive && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('gen_spec', () => onGenerateSpec(task.id))}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-tint)]"
                    >
                      {busyAction === 'gen_spec' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{task.specJson ? '再生成' : '仕様作成'}</span>
                    </button>
                  )}
                  {task.specMarkdown && !editingSpec && !isActive && (
                    <button
                      type="button"
                      onClick={() => {
                        setSpecDraft(task.specMarkdown ?? '');
                        setEditingSpec(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>編集</span>
                    </button>
                  )}
                </div>
              </div>

              {editingSpec ? (
                <div className="apple-group space-y-3 p-4">
                  <textarea
                    value={specDraft}
                    onChange={(e) => setSpecDraft(e.target.value)}
                    rows={14}
                    className="font-mono-data w-full rounded-2xl bg-[var(--bg-surface-secondary)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ink)] focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSpec(false)}
                      className="rounded-full px-3.5 py-1.5 text-[13px] text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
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
                      className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-[var(--accent-ink)]"
                    >
                      保存
                    </button>
                  </div>
                </div>
              ) : task.specJson ? (
                <div className="apple-group space-y-4 p-5">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-[17px] font-semibold text-[var(--ink)]">
                        {task.specJson.title}
                      </h4>
                      <span className="font-mono-data text-[12px] text-[var(--ink-3)]">
                        {task.projectSlug ?? task.specJson.projectSlug}
                      </span>
                    </div>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--ink-2)]">
                      {task.specJson.summary}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[var(--bg-surface-secondary)] p-4">
                    <div className="flex items-center justify-between">
                      <h5 className="text-[13px] font-semibold text-[var(--ink)]">受け入れ条件</h5>
                      {latestFeedback && (
                        <span className="tabular-nums text-[12.5px] font-semibold text-[var(--accent)]">
                          {latestFeedback.score} / 100点
                        </span>
                      )}
                    </div>
                    <ul className="mt-2.5 space-y-2">
                      {task.specJson.acceptanceCriteria.map((criterion, i) => {
                        const ev = criteriaEvalMap.get(criterion.trim());
                        return (
                          <li key={i} className="flex items-start gap-2.5 text-[14px]">
                            {ev ? (
                              ev.met ? (
                                <CheckCircle2
                                  className="mt-0.5 h-4 w-4 shrink-0"
                                  style={{ color: 'var(--done)' }}
                                />
                              ) : (
                                <XCircle
                                  className="mt-0.5 h-4 w-4 shrink-0"
                                  style={{ color: 'var(--danger)' }}
                                />
                              )
                            ) : (
                              <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--border-strong)]" />
                            )}
                            <div>
                              <div className="text-[var(--ink)]">{criterion}</div>
                              {ev?.note && (
                                <div className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">
                                  {ev.note}
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <div className="space-y-3.5 text-[14px] text-[var(--ink)]">
                    <div>
                      <h5 className="text-[12.5px] font-medium text-[var(--ink-3)]">機能仕様</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.functionalRequirements.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h5 className="text-[12.5px] font-medium text-[var(--ink-3)]">使い心地</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.experienceNotes.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h5 className="text-[12.5px] font-medium text-[var(--ink-3)]">例外ケース</h5>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {task.specJson.edgeCases.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="apple-group px-5 py-10 text-center text-[14px] text-[var(--ink-2)]">
                  仕様書はまだ作成されていません
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'iterations' && (
          <section className="space-y-3.5">
            {task.iterations.length === 0 ? (
              <div className="apple-group px-5 py-10 text-center text-[14px] text-[var(--ink-2)]">
                まだテスト・改善履歴はありません
              </div>
            ) : (
              [...task.iterations].reverse().map((iter: TaskIteration) => (
                <article key={iter.id} className="apple-group space-y-3 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--separator-inset)] pb-3">
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-[15px] font-semibold text-[var(--ink)]">
                        ループ #{iter.iteration}
                      </span>
                      <span className="text-[12.5px] text-[var(--ink-3)]">
                        {iter.kind === 'initial'
                          ? '初回制作'
                          : iter.kind === 'user_feedback'
                            ? '追加指示'
                            : '自動改善'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 text-[12.5px]">
                      {iter.feedback && (
                        <span
                          className="tabular-nums font-semibold"
                          style={{
                            color: iter.feedback.passed ? 'var(--done)' : 'var(--alert)',
                          }}
                        >
                          {iter.feedback.passed ? '合格' : '改善'} · {iter.feedback.score}点
                        </span>
                      )}
                      <span className="tabular-nums text-[var(--ink-3)]">
                        {formatTimeShort(iter.startedAt)}
                      </span>
                    </div>
                  </div>

                  {iter.feedback && (
                    <div className="space-y-2">
                      <p className="text-[14px] leading-relaxed text-[var(--ink)]">
                        {iter.feedback.userFacingNotes || iter.feedback.summary}
                      </p>
                      {iter.feedback.feedbackForBuilder && !iter.feedback.passed && (
                        <div className="rounded-2xl bg-[var(--bg-surface-secondary)] px-4 py-3 text-[13px] text-[var(--ink-2)]">
                          <div className="text-[12px] font-medium text-[var(--ink)]">
                            Orca へ返した改善フィードバック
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
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-medium text-[var(--ink-2)]">
                          自動テスト（{iter.testReport.detectedKind}）
                        </span>
                        <span
                          className="font-semibold"
                          style={{
                            color: iter.testReport.overallPassed ? 'var(--done)' : 'var(--danger)',
                          }}
                        >
                          {iter.testReport.overallPassed ? '合格' : '失敗'}
                        </span>
                      </div>

                      {iter.testReport.commands.length > 0 && (
                        <div className="divide-y divide-[var(--separator-inset)] overflow-hidden rounded-2xl bg-[var(--bg-surface-secondary)]">
                          {iter.testReport.commands.map((cmd, idx) => {
                            const key = `${iter.id}-${idx}`;
                            const open = Boolean(expandedCmds[key]);
                            return (
                              <div key={key} className="px-3.5 py-2.5">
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
                                      className="font-medium"
                                      style={{ color: cmd.passed ? 'var(--done)' : 'var(--danger)' }}
                                    >
                                      {cmd.passed ? 'PASS' : 'FAIL'}
                                    </span>
                                    <span className="font-mono-data truncate text-[var(--ink)]">
                                      {cmd.command}
                                    </span>
                                  </div>
                                  <span className="tabular-nums shrink-0 text-[11.5px] text-[var(--ink-3)]">
                                    {(cmd.durationMs / 1000).toFixed(1)}s
                                  </span>
                                </button>
                                {open && (
                                  <pre
                                    className="font-mono-data mt-2 max-h-48 overflow-auto rounded-xl p-3 text-[11.5px] leading-relaxed"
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
          <section className="apple-group overflow-hidden">
            {task.events.length === 0 ? (
              <div className="px-5 py-10 text-center text-[14px] text-[var(--ink-2)]">
                まだログはありません
              </div>
            ) : (
              <ul className="divide-y divide-[var(--separator-inset)]">
                {[...task.events].reverse().map((ev) => (
                  <li key={ev.id} className="flex items-start gap-3 px-4 py-3 text-[13px]">
                    <span className="tabular-nums shrink-0 text-[12px] text-[var(--ink-3)]">
                      {formatTimeShort(ev.createdAt)}
                    </span>
                    <span className="shrink-0 text-[12px] font-medium text-[var(--ink-2)]">
                      {ev.phase}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-[var(--ink)]">
                      {ev.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Liquid Glass Bottom Feedback Capsule */}
      {task.localPath && tab !== 'chat' && (
        <form
          onSubmit={submitUserFeedback}
          className="liquid-glass-strong shrink-0 border-t border-[var(--separator-inset)] px-4 py-3"
        >
          <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] py-1 pl-4 pr-1.5 focus-within:border-[var(--accent)]">
            <input
              type="text"
              value={feedbackInput}
              onChange={(e) => setFeedbackInput(e.target.value)}
              disabled={isActive || busyAction !== null}
              placeholder="追加の仕様要望を送る…"
              className="h-9 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!canSendFeedback}
              aria-label="追加要望を送信"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-35"
              style={{
                backgroundColor: canSendFeedback ? 'var(--accent)' : 'var(--bg-subtle)',
                color: canSendFeedback ? 'var(--accent-ink)' : 'var(--ink-3)',
              }}
            >
              {busyAction === 'feedback' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
