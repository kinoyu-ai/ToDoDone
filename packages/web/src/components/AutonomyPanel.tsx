import React, { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Play,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  sortProposalsByEffectiveness,
  type AutoDecisionRecord,
  type AutonomyOverview,
  type ImprovementProposal,
  type ImprovementProposalCategory,
  type Mem0HealthStatus,
  type ProposalEffectivenessEvaluation,
} from '@tododone/shared';

interface AutonomyPanelProps {
  autonomy: AutonomyOverview;
  mem0Health: Mem0HealthStatus | null;
  runnerConnected: boolean;
  onlyMajorIssues?: boolean;
  onDistill: (force?: boolean) => Promise<void>;
  onGenerateProposals: () => Promise<void>;
  onSelectOption: (proposalId: string, optionId: string) => Promise<void>;
  onExecuteProposal: (proposalId: string) => Promise<void>;
  onDismissProposal: (proposalId: string) => Promise<void>;
  onDeleteProposal: (proposalId: string) => Promise<void>;
  onSendAutoDecision: (decision: AutoDecisionRecord) => Promise<void>;
  onOpenTask: (taskId: string) => void;
  onOpenMemories: () => void;
}

const CATEGORY_LABEL: Record<ImprovementProposalCategory, string> = {
  ux: '体験・UI',
  automation: '自動化',
  reliability: '安定性',
  workflow: '運用効率',
  feature: '新機能',
};

function formatShortDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ja-JP', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getProposalStatusMeta(p: ImprovementProposal): {
  label: string;
  style: React.CSSProperties;
} {
  if (p.status === 'applied') {
    return {
      label: '反映済',
      style: { backgroundColor: 'var(--done-bg)', color: 'var(--done)', borderColor: 'var(--done-border)' },
    };
  }
  if (p.status === 'executing') {
    return {
      label: 'Orca実行中',
      style: { backgroundColor: 'var(--live-bg)', color: 'var(--live)', borderColor: 'var(--live-border)' },
    };
  }
  if (p.status === 'failed') {
    return {
      label: '実行エラー',
      style: { backgroundColor: 'var(--danger-bg)', color: 'var(--danger)', borderColor: 'var(--danger-border)' },
    };
  }
  if (p.status === 'dismissed') {
    return {
      label: '却下済',
      style: { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-3)', borderColor: 'var(--border)' },
    };
  }
  if (p.selectedOptionId) {
    return {
      label: p.selectedBy === 'user' ? '手動選択済' : 'AI自動選択済',
      style: { backgroundColor: 'var(--done-bg)', color: 'var(--done)', borderColor: 'var(--done-border)' },
    };
  }
  return {
    label: '提案中',
    style: { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)', borderColor: 'var(--border)' },
  };
}

function getEffectivenessMeta(eff?: ProposalEffectivenessEvaluation | null): {
  label: string;
  style: React.CSSProperties;
} {
  if (!eff || eff.grade === 'unevaluated') {
    return {
      label: '優先度: 低 · 未評価',
      style: {
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--ink-3)',
        borderColor: 'var(--border)',
      },
    };
  }
  if (eff.grade === 'high' || eff.priorityTier === 'high') {
    return {
      label: `優先度: 高 · 高効果${eff.score !== null ? ` (${eff.score}点)` : ''}`,
      style: {
        backgroundColor: 'var(--done-bg)',
        color: 'var(--done)',
        borderColor: 'var(--done-border)',
      },
    };
  }
  if (eff.grade === 'medium' || eff.priorityTier === 'medium') {
    return {
      label: `優先度: 標準 · 中効果${eff.score !== null ? ` (${eff.score}点)` : ''}`,
      style: {
        backgroundColor: 'var(--live-bg)',
        color: 'var(--live)',
        borderColor: 'var(--live-border)',
      },
    };
  }
  return {
    label: `自動降格 · 低効果${eff.score !== null ? ` (${eff.score}点)` : ''}`,
    style: {
      backgroundColor: 'var(--danger-bg)',
      color: 'var(--danger)',
      borderColor: 'var(--danger-border)',
    },
  };
}

export function AutonomyPanel({
  autonomy,
  mem0Health,
  runnerConnected,
  onlyMajorIssues = true,
  onDistill,
  onGenerateProposals,
  onSelectOption,
  onExecuteProposal,
  onDismissProposal,
  onDeleteProposal,
  onSendAutoDecision,
  onOpenTask,
  onOpenMemories,
}: AutonomyPanelProps) {
  const [showDismissed, setShowDismissed] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [busyDecisionId, setBusyDecisionId] = useState<string | null>(null);

  const dist = autonomy.distillation;
  const visibleProposals = sortProposalsByEffectiveness(
    autonomy.proposals.filter((p) => (showDismissed ? true : p.status !== 'dismissed')),
  );
  const dismissedCount = autonomy.proposals.filter((p) => p.status === 'dismissed').length;
  const highPriorityCount = visibleProposals.filter(
    (p) => p.effectiveness?.priorityTier === 'high',
  ).length;
  const demotedCount = visibleProposals.filter(
    (p) => p.effectiveness?.demoted || p.effectiveness?.priorityTier === 'demoted',
  ).length;

  const wrapProposalBusy = async (id: string, fn: () => Promise<void>) => {
    if (busyProposalId) return;
    setBusyProposalId(id);
    try {
      await fn();
    } finally {
      setBusyProposalId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Mem0 Distillation & Proposal Control Card */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4.5 w-4.5 text-[var(--live)]" strokeWidth={2} />
              <h2 className="text-[15.5px] font-bold text-[var(--ink)]">
                Mem0 対話蒸留 · 自動改善案 ＆ 自動選択
              </h2>
              {onlyMajorIssues && (
                <span className="font-mono-data rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                  重大バグ・不整合のみ
                </span>
              )}
              {mem0Health?.ok && (
                <button
                  type="button"
                  onClick={onOpenMemories}
                  className="font-mono-data inline-flex items-center gap-1 rounded-md border border-[var(--done-border)] bg-[var(--done-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--done)]"
                >
                  <Brain className="h-3 w-3" />
                  <span>Mem0 {mem0Health.totalMemories}件</span>
                </button>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-2)]">
              {dist.running
                ? `Orca / Antigravity の過去対話を Mem0 へ蒸留中... (${dist.processedCount}/${Math.max(1, dist.totalScanned - dist.skippedAlreadyDistilled)} 件処理 · +${dist.memoriesAdded} 記憶)`
                : autonomy.generatingProposals
                  ? onlyMajorIssues
                    ? 'Mem0 の記憶と稼働プロジェクトから大きなバグ・不整合の有無を確認しています...'
                    : 'Mem0 の記憶と稼働プロジェクトから改善案と最適選択肢を自動決定しています...'
                  : dist.lastRunAt
                    ? `最終蒸留: ${formatShortDateTime(dist.lastRunAt)}（スキャン ${dist.totalScanned}件 · 新規記憶 ${dist.memoriesAdded}件${autonomy.lastProposalRunAt ? ` · 最終チェック ${formatShortDateTime(autonomy.lastProposalRunAt)}` : ''}）`
                    : '過去の Orca / Antigravity 対話を Mem0 に蒸留し、大きなバグや不整合がある場合のみ対処案と最適選択肢を生成します。'}
            </p>
            {autonomy.lastProposalNote && !autonomy.generatingProposals && (
              <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--done)]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{autonomy.lastProposalNote}</span>
              </p>
            )}
            {(dist.lastError || autonomy.lastProposalError) && (
              <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--danger)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{dist.lastError || autonomy.lastProposalError}</span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={dist.running || !runnerConnected}
              onClick={() => void onDistill(false)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3.5 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              {dist.running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Brain className="h-3.5 w-3.5" />
              )}
              <span>{dist.running ? '蒸留中…' : '対話を蒸留'}</span>
            </button>

            <button
              type="button"
              disabled={autonomy.generatingProposals || dist.running}
              onClick={() => void onGenerateProposals()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-[13px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
            >
              {autonomy.generatingProposals ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {autonomy.generatingProposals
                  ? '確認中…'
                  : onlyMajorIssues
                    ? 'バグ・不整合を確認'
                    : '改善案を生成'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Autonomous Improvement Proposals with Auto-Selected Options */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13.5px] font-semibold text-[var(--ink)]">
              自動生成された改善案と自動選択結果 ({visibleProposals.length})
            </h3>
            <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-3)]">
              効果・優先度順（自動並び替え）
            </span>
            {highPriorityCount > 0 && (
              <span className="font-mono-data rounded bg-[var(--done-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--done)]">
                高優先 {highPriorityCount}
              </span>
            )}
            {demotedCount > 0 && (
              <span className="font-mono-data rounded bg-[var(--danger-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--danger)]">
                自動降格 {demotedCount}
              </span>
            )}
          </div>
          {dismissedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowDismissed((v) => !v)}
              className="text-[12px] font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
            >
              {showDismissed ? '却下済を隠す' : `却下済を表示 (${dismissedCount})`}
            </button>
          )}
        </div>

        {visibleProposals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-10 text-center">
            <p className="text-[15px] font-medium text-[var(--ink)]">
              {onlyMajorIssues
                ? '現在、対応が必要な大きなバグや不整合はありません'
                : 'まだ改善案が生成されていません'}
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[var(--ink-2)]">
              {autonomy.lastProposalNote
                ? autonomy.lastProposalNote
                : onlyMajorIssues
                  ? '大きなバグや重大な不整合が見つからない場合は改善案を作成しません（設定から通常モードへ切り替えることもできます）。'
                  : '上の「対話を蒸留」または「改善案を生成」を押すと、Mem0 に蓄積された過去の好み・課題から改善案を作り、最適な選択肢まで自動で決定してここに表示します。'}
            </p>
          </div>
        ) : (
          visibleProposals.map((proposal) => {
            const statusMeta = getProposalStatusMeta(proposal);
            const effMeta = getEffectivenessMeta(proposal.effectiveness);
            const eff = proposal.effectiveness ?? null;
            const isDemoted = Boolean(eff?.demoted || eff?.priorityTier === 'demoted');
            const selectedOpt =
              proposal.options.find((o) => o.id === proposal.selectedOptionId) ?? null;
            const isBusy = busyProposalId === proposal.id;

            return (
              <article
                key={proposal.id}
                className={`overflow-hidden rounded-2xl border bg-[var(--bg-surface)] ${
                  isDemoted
                    ? 'border-dashed border-[var(--border-strong)] opacity-80'
                    : 'border-[var(--border)]'
                }`}
              >
                <div className="space-y-3.5 p-4 sm:p-5">
                  {/* Proposal Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--ink)]">
                          {proposal.projectName}
                        </span>
                        <span
                          className="font-mono-data rounded border px-2 py-0.5 text-[11px] font-semibold"
                          style={effMeta.style}
                        >
                          {effMeta.label}
                        </span>
                        {(proposal.severity === 'critical' || proposal.severity === 'major') && (
                          <span
                            className="font-mono-data rounded border px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--danger-bg)',
                              color: 'var(--danger)',
                              borderColor: 'var(--danger-border)',
                            }}
                          >
                            {proposal.severity === 'critical' ? '致命的' : '重大'}
                          </span>
                        )}
                        <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                          {CATEGORY_LABEL[proposal.category] ?? proposal.category}
                        </span>
                        <span
                          className="font-mono-data rounded border px-2 py-0.5 text-[11px] font-semibold"
                          style={statusMeta.style}
                        >
                          {statusMeta.label}
                        </span>
                        {proposal.selectionConfidence !== null && (
                          <span className="font-mono-data tabular-nums text-[11px] text-[var(--ink-3)]">
                            確信度 {proposal.selectionConfidence}%
                          </span>
                        )}
                        <span className="font-mono-data text-[11px] text-[var(--ink-3)]">
                          {formatShortDateTime(proposal.updatedAt)}
                        </span>
                      </div>

                      <h4 className="text-[16px] font-bold leading-snug text-[var(--ink)]">
                        {proposal.title}
                      </h4>
                      <p className="text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                        {proposal.problem}
                      </p>
                      {proposal.issueEvidence && (
                        <p className="text-[12px] leading-relaxed text-[var(--danger)]">
                          検出根拠: {proposal.issueEvidence}
                        </p>
                      )}

                      {/* Automatic Effectiveness Evaluation & Evidence Basis */}
                      {eff && (
                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px]">
                          <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--ink)]">
                            <span>効果評価の根拠</span>
                            {eff.executionSuccessRate !== null && (
                              <span className="font-mono-data tabular-nums text-[11px] font-normal text-[var(--ink-2)]">
                                過去実行成功率 {eff.executionSuccessRate}%
                              </span>
                            )}
                            {eff.observedPassRate !== null && (
                              <span className="font-mono-data tabular-nums text-[11px] font-normal text-[var(--ink-2)]">
                                画面・動作観測 {eff.observedPassRate}%
                              </span>
                            )}
                          </div>
                          {eff.basis.length > 0 && (
                            <ul className="mt-1 space-y-0.5 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                              {eff.basis.map((line, bIdx) => (
                                <li key={bIdx}>・{line}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void wrapProposalBusy(proposal.id, () => onDeleteProposal(proposal.id))}
                      aria-label="改善案を削除"
                      title="削除"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Mem0 Basis Chips */}
                  {proposal.memoryBasis.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-data text-[11px] font-semibold text-[var(--ink-3)]">
                        Mem0根拠:
                      </span>
                      {proposal.memoryBasis.map((m, idx) => (
                        <span
                          key={idx}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] text-[var(--ink-2)]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Options List with Auto-Selected Option Highlighted */}
                  <div className="space-y-2">
                    <div className="text-[11.5px] font-semibold text-[var(--ink-3)]">
                      選択肢（タップで切替可能）
                    </div>
                    <div
                      className={`grid gap-2 ${
                        proposal.options.length === 2 ? 'sm:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {proposal.options.map((opt) => {
                        const isSelected = opt.id === proposal.selectedOptionId;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isBusy || proposal.status === 'executing'}
                            onClick={() =>
                              void wrapProposalBusy(proposal.id, () =>
                                onSelectOption(proposal.id, opt.id),
                              )
                            }
                            className="flex flex-col rounded-xl border p-3 text-left transition-colors disabled:opacity-60"
                            style={
                              isSelected
                                ? {
                                    backgroundColor: 'var(--done-bg)',
                                    borderColor: 'var(--done-border)',
                                    borderWidth: '1.5px',
                                  }
                                : {
                                    backgroundColor: 'var(--bg-subtle)',
                                    borderColor: 'var(--border)',
                                  }
                            }
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[13.5px] font-bold leading-snug text-[var(--ink)]">
                                {opt.label}
                              </span>
                              {isSelected && (
                                <span
                                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold"
                                  style={{ backgroundColor: 'var(--done)', color: '#ffffff' }}
                                >
                                  <Check className="h-3 w-3" strokeWidth={2.8} />
                                  <span>{proposal.selectedBy === 'user' ? '選択中' : '自動選択'}</span>
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                              {opt.summary}
                            </p>
                            <div className="mt-2 space-y-0.5 text-[11.5px] text-[var(--ink-3)]">
                              <div>+ {opt.pros}</div>
                              <div>- {opt.cons}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Auto-Selection Result Box */}
                  {selectedOpt && proposal.selectionReason && (
                    <div
                      className="rounded-xl border px-3.5 py-2.5 text-[12.5px]"
                      style={{
                        backgroundColor: 'var(--live-bg)',
                        borderColor: 'var(--live-border)',
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--live)]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {proposal.selectedBy === 'user'
                            ? `選択中の案: ${selectedOpt.label}`
                            : `自動選択結果: ${selectedOpt.label}`}
                        </span>
                      </div>
                      <p className="mt-1 leading-relaxed text-[var(--ink)]">
                        {proposal.selectionReason}
                      </p>
                      {proposal.executionSummary && (
                        <p className="mt-1.5 border-t border-[var(--live-border)] pt-1.5 font-medium text-[var(--ink-2)]">
                          実行状況: {proposal.executionSummary}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Action Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {proposal.status !== 'executing' && proposal.status !== 'applied' && (
                        <button
                          type="button"
                          disabled={isBusy || !selectedOpt}
                          onClick={() =>
                            void wrapProposalBusy(proposal.id, () =>
                              onExecuteProposal(proposal.id),
                            )
                          }
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[13px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          <span>選択案を Orca で実行</span>
                        </button>
                      )}

                      {proposal.linkedTaskId && (
                        <button
                          type="button"
                          onClick={() => onOpenTask(proposal.linkedTaskId!)}
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--bg-hover)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>実行タスクを見る</span>
                        </button>
                      )}
                    </div>

                    {proposal.status !== 'dismissed' && proposal.status !== 'applied' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void wrapProposalBusy(proposal.id, () => onDismissProposal(proposal.id))
                        }
                        className="inline-flex h-10 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>見送る</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* 3. Orca Question Auto-Selection Log */}
      <section className="space-y-2.5 pt-2">
        <h3 className="px-0.5 text-[13.5px] font-semibold text-[var(--ink)]">
          Orca 質問の選択肢 自動選択ログ ({autonomy.autoDecisions.length})
        </h3>

        {autonomy.autoDecisions.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] px-5 py-6 text-[13px] text-[var(--ink-3)]">
            Orca エージェントから質問・選択が届くと、Mem0 の記憶に基づいて自動で最適解を選び、その結果がここに記録されます（PC・実機の物理操作が必要な質問は安全のため自動送信せず確認待ちにします）。
          </div>
        ) : (
          autonomy.autoDecisions.map((dec) => {
            const isSent = dec.status === 'auto_sent';
            const isCompletedStop = dec.status === 'completed_no_action';
            const isUnsafe = dec.status === 'skipped_unsafe';
            const isBusy = busyDecisionId === dec.id;

            return (
              <article
                key={dec.id}
                className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--ink)]">
                      {dec.projectName}
                    </span>
                    <span
                      className="font-mono-data rounded border px-2 py-0.5 text-[11px] font-semibold"
                      style={
                        isSent || isCompletedStop
                          ? {
                              backgroundColor: 'var(--done-bg)',
                              color: 'var(--done)',
                              borderColor: 'var(--done-border)',
                            }
                          : isUnsafe
                            ? {
                                backgroundColor: 'var(--alert-row)',
                                color: 'var(--ink)',
                                borderColor: 'var(--alert-border)',
                              }
                            : {
                                backgroundColor: 'var(--live-bg)',
                                color: 'var(--live)',
                                borderColor: 'var(--live-border)',
                              }
                      }
                    >
                      {isCompletedStop
                        ? '完了判断 · 何もしない'
                        : isSent
                          ? '自動選択 · Orca送信済'
                          : isUnsafe
                            ? '手動操作が必要（送信保留）'
                            : dec.status === 'failed'
                              ? '送信エラー'
                              : 'Mem0 自動選択候補'}
                    </span>
                    <span className="font-mono-data tabular-nums text-[11px] text-[var(--ink-3)]">
                      確信度 {dec.confidence}%
                    </span>
                  </div>
                  <span className="font-mono-data text-[11px] text-[var(--ink-3)]">
                    {formatShortDateTime(dec.createdAt)}
                  </span>
                </div>

                <p className="mt-2 text-[14.5px] font-semibold text-[var(--ink)]">
                  {dec.questionHeadline}
                </p>
                <p className="mt-0.5 text-[13px] text-[var(--ink-2)]">{dec.questionSummary}</p>

                {dec.selectedLabel && (
                  <div className="mt-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px]">
                    <div className="font-semibold text-[var(--ink)]">
                      選択された案: {dec.selectedLabel}
                    </div>
                    <p className="mt-0.5 text-[var(--ink-2)]">{dec.reason}</p>
                    {dec.error && (
                      <p className="mt-1 text-[12px] text-[var(--danger)]">{dec.error}</p>
                    )}
                  </div>
                )}

                {dec.status === 'suggested' && runnerConnected && (
                  <div className="mt-2.5 flex justify-end">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setBusyDecisionId(dec.id);
                        try {
                          await onSendAutoDecision(dec);
                        } finally {
                          setBusyDecisionId(null);
                        }
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-[12.5px] font-semibold text-[var(--btn-primary-fg)] disabled:opacity-45"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>この選択で Orca へ送信</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
