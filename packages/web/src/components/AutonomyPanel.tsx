import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Lightbulb,
  Loader2,
  Play,
  Send,
  Trash2,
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

function getEffectivenessSummary(eff?: ProposalEffectivenessEvaluation | null): {
  label: string;
  color: string;
} {
  if (!eff || eff.grade === 'unevaluated') {
    return { label: '未評価', color: 'var(--ink-3)' };
  }
  if (eff.grade === 'high' || eff.priorityTier === 'high') {
    return {
      label: `高優先${eff.score !== null ? ` · ${eff.score}点` : ''}`,
      color: 'var(--done)',
    };
  }
  if (eff.grade === 'medium' || eff.priorityTier === 'medium') {
    return {
      label: `標準${eff.score !== null ? ` · ${eff.score}点` : ''}`,
      color: 'var(--accent)',
    };
  }
  return {
    label: `低効果${eff.score !== null ? ` · ${eff.score}点` : ''}`,
    color: 'var(--ink-3)',
  };
}

function getProposalStatusLabel(p: ImprovementProposal): { label: string; color: string } {
  if (p.status === 'applied') return { label: '反映済', color: 'var(--done)' };
  if (p.status === 'executing') return { label: '実行中', color: 'var(--accent)' };
  if (p.status === 'failed') return { label: 'エラー', color: 'var(--danger)' };
  if (p.status === 'dismissed') return { label: '見送り済', color: 'var(--ink-3)' };
  if (p.selectedOptionId) {
    return {
      label: p.selectedBy === 'user' ? '選択済' : '自動選択済',
      color: 'var(--accent)',
    };
  }
  return { label: '提案中', color: 'var(--ink-2)' };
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
  const [viewMode, setViewMode] = useState<'deck' | 'list'>('deck');
  const [deckIndex, setDeckIndex] = useState(0);
  const [showDismissed, setShowDismissed] = useState(false);
  const [expandedBasis, setExpandedBasis] = useState<Record<string, boolean>>({});
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [busyDecisionId, setBusyDecisionId] = useState<string | null>(null);

  const dist = autonomy.distillation;
  const visibleProposals = sortProposalsByEffectiveness(
    autonomy.proposals.filter((p) => (showDismissed ? true : p.status !== 'dismissed')),
  );
  const dismissedCount = autonomy.proposals.filter((p) => p.status === 'dismissed').length;

  useEffect(() => {
    if (deckIndex >= visibleProposals.length && visibleProposals.length > 0) {
      setDeckIndex(visibleProposals.length - 1);
    }
  }, [deckIndex, visibleProposals.length]);

  const wrapProposalBusy = async (id: string, fn: () => Promise<void>) => {
    if (busyProposalId) return;
    setBusyProposalId(id);
    try {
      await fn();
    } finally {
      setBusyProposalId(null);
    }
  };

  const renderProposalCard = (
    proposal: ImprovementProposal,
    deckMeta?: { index: number; total: number },
  ) => {
    const statusInfo = getProposalStatusLabel(proposal);
    const effInfo = getEffectivenessSummary(proposal.effectiveness);
    const eff = proposal.effectiveness ?? null;
    const isDemoted = Boolean(eff?.demoted || eff?.priorityTier === 'demoted');
    const selectedOpt = proposal.options.find((o) => o.id === proposal.selectedOptionId) ?? null;
    const isBusy = busyProposalId === proposal.id;
    const hasBasisDetails = Boolean(
      (eff && eff.basis.length > 0) || proposal.memoryBasis.length > 0 || proposal.issueEvidence,
    );
    const basisOpen = Boolean(expandedBasis[proposal.id]);

    return (
      <article
        key={proposal.id}
        className={`apple-group overflow-hidden ${isDemoted ? 'opacity-80' : ''}`}
      >
        {/* Quizlet-layout Progress Rail when in Deck Mode */}
        {deckMeta && (
          <div className="flex items-center gap-3 border-b border-[var(--separator-inset)] px-5 py-3">
            <span className="text-[13px] font-medium text-[var(--ink-2)]">改善案</span>
            <div className="h-[4px] flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.max(8, Math.round(((deckMeta.index + 1) / deckMeta.total) * 100))}%`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>
            <span className="tabular-nums text-[12.5px] font-medium text-[var(--ink-3)]">
              {deckMeta.index + 1} / {deckMeta.total}
            </span>
            {deckMeta.total > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setDeckIndex((i) => (i - 1 + deckMeta.total) % deckMeta.total)
                  }
                  aria-label="前の改善案"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--ink)]"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={2} />
                </button>
                <button
                  type="button"
                  onClick={() => setDeckIndex((i) => (i + 1) % deckMeta.total)}
                  aria-label="次の改善案"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--ink)]"
                >
                  <ChevronRight className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Upper Prompt Stage (Quizlet spacing, Apple typography) */}
        <div className="px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--ink-2)]">
              <span className="font-medium text-[var(--ink)]">{proposal.projectName}</span>
              <span className="text-[var(--ink-3)]">·</span>
              <span>{CATEGORY_LABEL[proposal.category] ?? proposal.category}</span>
              <span className="text-[var(--ink-3)]">·</span>
              <span className="font-medium" style={{ color: effInfo.color }}>
                {effInfo.label}
              </span>
              {(proposal.severity === 'critical' || proposal.severity === 'major') && (
                <>
                  <span className="text-[var(--ink-3)]">·</span>
                  <span className="font-medium" style={{ color: 'var(--danger)' }}>
                    {proposal.severity === 'critical' ? '致命的' : '重大'}
                  </span>
                </>
              )}
              <span className="text-[var(--ink-3)]">·</span>
              <span className="font-medium" style={{ color: statusInfo.color }}>
                {statusInfo.label}
              </span>
              {proposal.selectionConfidence !== null && (
                <span className="tabular-nums text-[12px] text-[var(--ink-3)]">
                  （確信度 {proposal.selectionConfidence}%）
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void wrapProposalBusy(proposal.id, () => onDeleteProposal(proposal.id))}
              aria-label="改善案を削除"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition-colors hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          <h4 className="mt-3.5 text-[19px] font-semibold leading-snug tracking-[-0.02em] text-[var(--ink)]">
            {proposal.title}
          </h4>
          <p className="mt-1.5 max-w-[68ch] text-[14.5px] leading-relaxed text-[var(--ink-2)]">
            {proposal.problem}
          </p>

          {/* Quiet Disclosure for Evidence & Mem0 Basis */}
          {hasBasisDetails && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() =>
                  setExpandedBasis((prev) => ({ ...prev, [proposal.id]: !basisOpen }))
                }
                className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent)] hover:opacity-80"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${basisOpen ? 'rotate-180' : ''}`}
                />
                <span>{basisOpen ? '根拠を閉じる' : '評価と Mem0 根拠を見る'}</span>
              </button>

              {basisOpen && (
                <div className="animate-drawer-drop mt-2.5 space-y-2.5 rounded-2xl bg-[var(--bg-surface-secondary)] px-4 py-3 text-[13px] text-[var(--ink-2)]">
                  {proposal.issueEvidence && (
                    <p style={{ color: 'var(--danger)' }}>
                      検出根拠: {proposal.issueEvidence}
                    </p>
                  )}
                  {eff && (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-3 text-[12.5px] font-medium text-[var(--ink)]">
                        <span>効果評価</span>
                        {eff.executionSuccessRate !== null && (
                          <span className="tabular-nums text-[var(--ink-2)]">
                            実行成功率 {eff.executionSuccessRate}%
                          </span>
                        )}
                        {eff.observedPassRate !== null && (
                          <span className="tabular-nums text-[var(--ink-2)]">
                            画面観測 {eff.observedPassRate}%
                          </span>
                        )}
                      </div>
                      {eff.basis.map((line, idx) => (
                        <p key={idx} className="text-[12.5px] leading-relaxed text-[var(--ink-2)]">
                          ・{line}
                        </p>
                      ))}
                    </div>
                  )}
                  {proposal.memoryBasis.length > 0 && (
                    <div className="space-y-1 border-t border-[var(--separator-inset)] pt-2">
                      <div className="text-[12px] font-medium text-[var(--ink-3)]">Mem0 根拠</div>
                      <div className="flex flex-wrap gap-1.5">
                        {proposal.memoryBasis.map((m, idx) => (
                          <span
                            key={idx}
                            className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] text-[var(--ink-2)]"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Lower Stage: Quizlet 2-Column Numbered Choice Grid (100% Apple Native) */}
        <div className="border-t border-[var(--separator-inset)] px-5 py-5 sm:px-6">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13px] font-medium text-[var(--ink-2)]">
              アプローチを選択
            </span>
            <span className="text-[12px] text-[var(--ink-3)]">
              {formatShortDateTime(proposal.updatedAt)}
            </span>
          </div>

          <div
            className={`grid gap-3 ${
              proposal.options.length >= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {proposal.options.map((opt, idx) => {
              const isSelected = opt.id === proposal.selectedOptionId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-selected={isSelected ? 'true' : 'false'}
                  disabled={isBusy || proposal.status === 'executing'}
                  onClick={() =>
                    void wrapProposalBusy(proposal.id, () =>
                      onSelectOption(proposal.id, opt.id),
                    )
                  }
                  className="apple-choice-tile flex items-start gap-3.5 p-4 text-left disabled:opacity-55"
                >
                  <span
                    className="tabular-nums mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold transition-colors"
                    style={
                      isSelected
                        ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }
                        : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)' }
                    }
                  >
                    {isSelected ? <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> : idx + 1}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[15px] font-semibold leading-snug text-[var(--ink)]">
                        {opt.label}
                      </span>
                      {isSelected && (
                        <span className="shrink-0 text-[12px] font-medium text-[var(--accent)]">
                          {proposal.selectedBy === 'user' ? '選択中' : '自動選択'}
                        </span>
                      )}
                    </div>
                    <p className="text-[13.5px] leading-relaxed text-[var(--ink-2)]">
                      {opt.summary}
                    </p>
                    <div className="space-y-0.5 pt-1 text-[12px] text-[var(--ink-3)]">
                      <div>+ {opt.pros}</div>
                      <div>− {opt.cons}</div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedOpt && proposal.selectionReason && (
            <div className="mt-4 rounded-2xl bg-[var(--bg-surface-secondary)] px-4 py-3 text-[13px]">
              <div className="font-medium text-[var(--ink)]">
                {proposal.selectedBy === 'user' ? '選択中の理由' : '自動選択の理由'}
              </div>
              <p className="mt-0.5 leading-relaxed text-[var(--ink-2)]">
                {proposal.selectionReason}
              </p>
              {proposal.executionSummary && (
                <p className="mt-1.5 border-t border-[var(--separator-inset)] pt-1.5 text-[12.5px] text-[var(--ink-2)]">
                  実行状況: {proposal.executionSummary}
                </p>
              )}
            </div>
          )}

          {/* Action Footer */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {proposal.status !== 'executing' && proposal.status !== 'applied' && (
                <button
                  type="button"
                  disabled={isBusy || !selectedOpt}
                  onClick={() =>
                    void wrapProposalBusy(proposal.id, () => onExecuteProposal(proposal.id))
                  }
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-[14px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-40"
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  <span>選択案を Orca で実行</span>
                </button>
              )}

              {proposal.linkedTaskId && (
                <button
                  type="button"
                  onClick={() => onOpenTask(proposal.linkedTaskId!)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-4 text-[13.5px] font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>タスクを開く</span>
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
                className="inline-flex h-10 items-center rounded-full px-4 text-[13.5px] font-medium text-[var(--ink-3)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
              >
                見送る
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* 1. Calm Apple Engine Summary Card */}
      <section className="apple-group p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] font-semibold text-[var(--ink)]">
                自律改善と自動選択
              </h2>
              {mem0Health?.ok && (
                <button
                  type="button"
                  onClick={onOpenMemories}
                  className="tabular-nums inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--ink)]"
                >
                  <Brain className="h-3 w-3" />
                  <span>記憶 {mem0Health.totalMemories}件</span>
                </button>
              )}
            </div>
            <p className="text-[13.5px] leading-relaxed text-[var(--ink-2)]">
              {dist.running
                ? `過去対話を Mem0 へ蒸留中…（${dist.processedCount}/${Math.max(1, dist.totalScanned - dist.skippedAlreadyDistilled)} 件 · +${dist.memoriesAdded} 記憶）`
                : autonomy.generatingProposals
                  ? onlyMajorIssues
                    ? '大きな不具合や不整合の有無を確認しています…'
                    : 'Mem0 の記憶から改善案と最適選択肢を生成しています…'
                  : dist.lastRunAt
                    ? `最終蒸留 ${formatShortDateTime(dist.lastRunAt)} · スキャン ${dist.totalScanned}件 · 新規記憶 ${dist.memoriesAdded}件`
                    : '過去の対話から好みや課題を整理し、必要な場合だけ改善案と選択肢を提案します。'}
            </p>
            {autonomy.lastProposalNote && !autonomy.generatingProposals && (
              <p className="flex items-center gap-1.5 pt-0.5 text-[12.5px]" style={{ color: 'var(--done)' }}>
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{autonomy.lastProposalNote}</span>
              </p>
            )}
            {(dist.lastError || autonomy.lastProposalError) && (
              <p className="flex items-center gap-1.5 pt-0.5 text-[12.5px]" style={{ color: 'var(--danger)' }}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{dist.lastError || autonomy.lastProposalError}</span>
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={dist.running || !runnerConnected}
              onClick={() => void onDistill(false)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-4 text-[13.5px] font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)] disabled:opacity-40"
            >
              {dist.running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Brain className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
              <span>{dist.running ? '蒸留中…' : '対話を蒸留'}</span>
            </button>

            <button
              type="button"
              disabled={autonomy.generatingProposals || dist.running}
              onClick={() => void onGenerateProposals()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[13.5px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {autonomy.generatingProposals ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.9} />
              )}
              <span>
                {autonomy.generatingProposals
                  ? '確認中…'
                  : onlyMajorIssues
                    ? '不具合を確認'
                    : '改善案を生成'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Proposals Section (Quizlet Deck / List Segmented Toggle) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h3 className="text-[13.5px] font-semibold text-[var(--ink-2)]">
            改善案（優先度順 · {visibleProposals.length}件）
          </h3>

          <div className="flex items-center gap-3">
            {visibleProposals.length > 1 && (
              <div className="inline-flex rounded-full bg-[var(--bg-subtle)] p-0.5 text-[12px] font-medium">
                <button
                  type="button"
                  onClick={() => setViewMode('deck')}
                  className={`rounded-full px-3 py-1 transition-all ${
                    viewMode === 'deck'
                      ? 'liquid-lens text-[var(--ink)]'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  集中モード
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`rounded-full px-3 py-1 transition-all ${
                    viewMode === 'list'
                      ? 'liquid-lens text-[var(--ink)]'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  一覧
                </button>
              </div>
            )}

            {dismissedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDismissed((v) => !v)}
                className="text-[12.5px] font-medium text-[var(--accent)] hover:opacity-80"
              >
                {showDismissed ? '見送り済を隠す' : `見送り済 (${dismissedCount})`}
              </button>
            )}
          </div>
        </div>

        {visibleProposals.length === 0 ? (
          <div className="apple-group px-6 py-12 text-center">
            <p className="text-[16px] font-medium text-[var(--ink)]">
              {onlyMajorIssues
                ? '現在、対応が必要な大きな不具合はありません'
                : '改善案はまだありません'}
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-[13.5px] leading-relaxed text-[var(--ink-2)]">
              {autonomy.lastProposalNote
                ? autonomy.lastProposalNote
                : onlyMajorIssues
                  ? '大きな不具合や不整合がない場合は静かに待機します。'
                  : '上のボタンから Mem0 の記憶をもとに改善案と選択肢を作成できます。'}
            </p>
          </div>
        ) : viewMode === 'deck' ? (
          renderProposalCard(visibleProposals[Math.min(deckIndex, visibleProposals.length - 1)], {
            index: Math.min(deckIndex, visibleProposals.length - 1),
            total: visibleProposals.length,
          })
        ) : (
          <div className="space-y-4">
            {visibleProposals.map((proposal) => renderProposalCard(proposal))}
          </div>
        )}
      </section>

      {/* 3. Auto-Selection Log (Clean Apple Inset Grouped List) */}
      <section className="space-y-2.5">
        <h3 className="px-1 text-[13.5px] font-semibold text-[var(--ink-2)]">
          自動選択の履歴（{autonomy.autoDecisions.length}）
        </h3>

        {autonomy.autoDecisions.length === 0 ? (
          <div className="apple-group px-5 py-6 text-[13.5px] text-[var(--ink-2)]">
            Orca からの質問に Mem0 の記憶で自動回答すると、判断結果がここに記録されます。
          </div>
        ) : (
          <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden">
            {autonomy.autoDecisions.map((dec) => {
              const isSent = dec.status === 'auto_sent';
              const isCompletedStop = dec.status === 'completed_no_action';
              const isUnsafe = dec.status === 'skipped_unsafe';
              const isBusy = busyDecisionId === dec.id;

              const statusColor =
                isSent || isCompletedStop
                  ? 'var(--done)'
                  : isUnsafe
                    ? 'var(--alert)'
                    : dec.status === 'failed'
                      ? 'var(--danger)'
                      : 'var(--accent)';

              const statusText = isCompletedStop
                ? '完了判断'
                : isSent
                  ? '自動送信済'
                  : isUnsafe
                    ? '手動確認待ち'
                    : dec.status === 'failed'
                      ? '送信エラー'
                      : '候補';

              return (
                <div key={dec.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--ink)]">{dec.projectName}</span>
                      <span className="text-[var(--ink-3)]">·</span>
                      <span className="font-medium" style={{ color: statusColor }}>
                        {statusText}
                      </span>
                      <span className="tabular-nums text-[var(--ink-3)]">
                        {dec.confidence}%
                      </span>
                    </div>
                    <span className="tabular-nums text-[12px] text-[var(--ink-3)]">
                      {formatShortDateTime(dec.createdAt)}
                    </span>
                  </div>

                  <p className="mt-1.5 text-[15px] font-medium text-[var(--ink)]">
                    {dec.questionHeadline}
                  </p>
                  {dec.selectedLabel && (
                    <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">
                      選択: <span className="font-medium text-[var(--ink)]">{dec.selectedLabel}</span>
                      {dec.reason ? ` — ${dec.reason}` : ''}
                    </p>
                  )}
                  {dec.error && (
                    <p className="mt-1 text-[12.5px]" style={{ color: 'var(--danger)' }}>
                      {dec.error}
                    </p>
                  )}

                  {dec.status === 'suggested' && runnerConnected && (
                    <div className="mt-3">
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
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[13px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>この選択で送信</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
