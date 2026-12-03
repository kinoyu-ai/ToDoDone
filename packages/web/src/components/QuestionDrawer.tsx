import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FlaskConical,
  Loader2,
  MessageSquare,
  MonitorSmartphone,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  extractCommandsFromMessage,
  mergeExtractedCommands,
  type AutoTestResult,
  type ExtractedQuestion,
  type HumanActionKind,
  type HumanActionPlan,
  type OrcaSessionTranscript,
} from '@tododone/shared';
import { api } from '../api';
import { CommandRunnerBlock } from './CommandRunnerBlock';

interface QuestionDrawerProps {
  sessionId: string;
  replyTarget: string | null;
  projectName: string;
  initialQuestion: ExtractedQuestion | null;
  initialAction?: HumanActionPlan | null;
  initialAutoTest?: AutoTestResult | null;
  fallbackMessage: string | null;
  runnerConnected: boolean;
  /** 'deck' renders the standalone Quizlet-layout Apple card with top progress rail; 'inline' renders nested inside a row */
  variant?: 'deck' | 'inline';
  queueIndex?: number;
  queueTotal?: number;
  onPrev?: () => void;
  onNext?: () => void;
  enableKeyboardShortcuts?: boolean;
  onAnswered: () => void;
  onDismiss?: () => Promise<void> | void;
  onOpenFullChat: () => void;
  onClose?: () => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

const ACTION_KIND_LABEL: Record<HumanActionKind, string> = {
  device_action: 'デバイス操作',
  question: '質問への回答',
  approval: '実行の確認',
  review: '仕上がり確認',
  none: '確認事項',
};

export function QuestionDrawer({
  sessionId,
  replyTarget,
  projectName,
  initialQuestion,
  initialAction = null,
  initialAutoTest = null,
  fallbackMessage,
  runnerConnected,
  variant = 'inline',
  queueIndex,
  queueTotal,
  onPrev,
  onNext,
  enableKeyboardShortcuts = false,
  onAnswered,
  onDismiss,
  onOpenFullChat,
  onClose,
  onToast,
}: QuestionDrawerProps) {
  const [transcript, setTranscript] = useState<OrcaSessionTranscript | null>(null);
  const [manualAction, setManualAction] = useState<HumanActionPlan | null>(null);
  const [manualAutoTest, setManualAutoTest] = useState<AutoTestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [autoSelecting, setAutoSelecting] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});
  const [customText, setCustomText] = useState('');
  const [sending, setSending] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  useEffect(() => {
    setTranscript(null);
    setManualAction(null);
    setManualAutoTest(null);
    setCheckedSteps({});
    setCustomText('');
    setSelectedIdx(null);
  }, [sessionId]);

  useEffect(() => {
    if (!runnerConnected) return;
    let alive = true;
    setLoading(true);
    api
      .readOrcaSession(sessionId, 12)
      .then((res) => {
        if (alive) setTranscript(res.transcript);
      })
      .catch(() => {
        // fall back cleanly to initialAction / initialQuestion
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, runnerConnected]);

  const pickBestAction = (): HumanActionPlan | null => {
    const candidates = [manualAction, transcript?.humanAction ?? null, initialAction].filter(
      (p): p is HumanActionPlan => Boolean(p),
    );
    const llmHit = candidates.find((p) => p.source === 'llm');
    return llmHit ?? candidates[0] ?? null;
  };

  const actionPlan = pickBestAction();
  const autoTest = manualAutoTest ?? transcript?.autoTest ?? initialAutoTest ?? null;
  const effectiveQuestion = transcript?.extractedQuestion ?? initialQuestion;
  const lastAssistantText =
    transcript?.entries
      .slice()
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text)?.text ??
    fallbackMessage ??
    '';

  const actionKind: HumanActionKind = actionPlan?.kind ?? 'question';
  const isDeviceAction = actionKind === 'device_action';
  const steps = actionPlan?.steps ?? [];
  const runnableCommands = mergeExtractedCommands(
    actionPlan?.commands ?? transcript?.commands,
    extractCommandsFromMessage(lastAssistantText),
  );

  const headline = actionPlan?.headline || `${projectName} からの確認`;
  const summary =
    actionPlan?.summary ||
    effectiveQuestion?.summary ||
    lastAssistantText.slice(0, 260) ||
    '確認・選択が必要です';

  const options =
    actionPlan && actionPlan.options.length > 0
      ? actionPlan.options
      : effectiveQuestion && effectiveQuestion.options.length > 0
        ? effectiveQuestion.options
        : isDeviceAction
          ? [
              {
                label: '操作を完了した・次へ進めて',
                value: '案内されたPC・デバイスの操作を完了しました。続けてください。',
                recommended: true,
              },
              {
                label: 'うまくいかなかった・別案を教えて',
                value: '操作を試しましたがうまくいきませんでした。確認ポイントか別案を教えてください。',
              },
            ]
          : [
              { label: 'はい、そのまま進めて', value: 'はい、その内容で進めてください。', recommended: true },
              { label: 'おすすめ案にお任せ', value: 'おすすめ案で進めてください。' },
            ];

  const handleAnalyzeNow = async () => {
    if (analyzing || !runnerConnected) return;
    setAnalyzing(true);
    try {
      const res = await api.analyzeOrcaSession(sessionId);
      if (res.humanAction) {
        setManualAction(res.humanAction);
        onToast('ローカルLLMで内容を整理しました');
      } else {
        onToast('解析対象の返答が見つかりませんでした', 'info');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleRunAutoTest = async () => {
    if (testing || !runnerConnected) return;
    setTesting(true);
    try {
      const res = await api.runOrcaSessionAutoTest(sessionId, true);
      setManualAutoTest(res.autoTest);
      if (res.autoTest.status === 'passed') {
        onToast('自動テストに合格しました');
      } else if (res.autoTest.status === 'bug_found') {
        onToast(
          res.autoTest.reportedToOrca
            ? 'バグを検出し、Orcaへ自動報告しました'
            : 'バグを検出しました',
          'error',
        );
      } else {
        onToast(res.autoTest.judgmentReason || '自動テスト対象外と判断されました');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setTesting(false);
    }
  };

  const sendAnswer = async (text: string, optionIdx?: number) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (typeof optionIdx === 'number') setSelectedIdx(optionIdx);
    setSending(true);
    try {
      await api.replyOrcaSession(sessionId, trimmed, {
        target: transcript?.replyTarget ?? replyTarget ?? `orca_session_id:${sessionId}`,
        subject: '回答',
        type: 'dispatch',
      });
      setCustomText('');
      onToast(`${projectName} へ回答を送信しました`);
      onAnswered();
    } catch (err) {
      setSelectedIdx(null);
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleAutoSelectNow = async () => {
    if (autoSelecting || !runnerConnected) return;
    setAutoSelecting(true);
    try {
      const res = await api.autoSelectOrcaSession(sessionId, true);
      if (res.decision?.sentToOrca) {
        onToast(`「${res.decision.selectedLabel}」を自動選択して送信しました`);
        onAnswered();
      } else if (res.decision) {
        onToast(
          res.decision.error ||
            `自動選択候補: ${res.decision.selectedLabel}（確認待ち）`,
          'info',
        );
      } else {
        onToast('自動選択できる選択肢が見つかりませんでした', 'info');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAutoSelecting(false);
    }
  };

  // Quizlet-style 1-4 keyboard shortcuts for instant selection (when not typing in a field)
  useEffect(() => {
    if (!enableKeyboardShortcuts) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || sending || !runnerConnected) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= Math.min(4, options.length)) {
        const chosen = options[num - 1];
        if (chosen) {
          e.preventDefault();
          void sendAnswer(chosen.value, num - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableKeyboardShortcuts, options, sending, runnerConnected]);

  const showProgressRail =
    variant === 'deck' && typeof queueIndex === 'number' && typeof queueTotal === 'number' && queueTotal > 0;
  const progressPct = showProgressRail
    ? Math.max(8, Math.round(((queueIndex! + 1) / queueTotal!) * 100))
    : 0;
  const canSendCustom = Boolean(customText.trim()) && !sending && runnerConnected;

  const containerClass =
    variant === 'deck'
      ? 'apple-group animate-drawer-drop overflow-hidden'
      : 'animate-drawer-drop border-t border-[var(--separator-inset)] bg-[var(--bg-surface)]';

  return (
    <div className={containerClass}>
      {/* Quizlet-inspired Top Progress Rail (styled 100% Apple Native) */}
      {showProgressRail && (
        <div className="flex items-center gap-3 border-b border-[var(--separator-inset)] px-5 py-3">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink-2)]">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--alert)' }}
            />
            <span>要対応</span>
          </div>

          <div className="h-[4px] flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${progressPct}%`,
                backgroundColor: 'var(--accent)',
              }}
            />
          </div>

          <span className="tabular-nums text-[12.5px] font-medium text-[var(--ink-3)]">
            {queueIndex! + 1} / {queueTotal}
          </span>

          {queueTotal! > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPrev}
                aria-label="前の質問"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--ink)]"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              </button>
              <button
                type="button"
                onClick={onNext}
                aria-label="次の質問"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-pressed)] hover:text-[var(--ink)]"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Upper Stage: Quizlet Prompt Zone (Generous Apple Breathing Room) */}
      <div className="px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] text-[var(--ink-2)]">
            <span
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12.5px] font-semibold"
              style={{
                backgroundColor: 'var(--alert-row)',
                color: 'var(--alert)',
              }}
            >
              {isDeviceAction ? (
                <MonitorSmartphone className="h-3.5 w-3.5" strokeWidth={2} />
              ) : (
                '?'
              )}
            </span>
            <span className="font-medium text-[var(--ink)]">{projectName}</span>
            <span className="text-[var(--ink-3)]">·</span>
            <span>{ACTION_KIND_LABEL[actionKind]}</span>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-3)]" />}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {actionPlan?.source !== 'llm' && (
              <button
                type="button"
                disabled={analyzing || !runnerConnected}
                onClick={() => void handleAnalyzeNow()}
                className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-tint)] disabled:opacity-40"
                title="ローカルLLMで要点を整理"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{analyzing ? '整理中…' : 'LLM整理'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={testing || !runnerConnected}
              onClick={() => void handleRunAutoTest()}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] disabled:opacity-40"
              title="自動テストを実行"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FlaskConical className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span className="hidden sm:inline">{testing ? 'テスト中…' : 'テスト'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenFullChat}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
            >
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">会話</span>
            </button>
            {onClose && variant === 'inline' && (
              <button
                type="button"
                onClick={onClose}
                aria-label="閉じる"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-3)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
              >
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>

        {/* Prompt Copy */}
        <div className="mt-4 space-y-2">
          <h3 className="text-[19px] font-semibold leading-snug tracking-[-0.02em] text-[var(--ink)] sm:text-[21px]">
            {headline}
          </h3>
          {summary && summary !== headline && (
            <p className="max-w-[68ch] text-[15px] leading-relaxed text-[var(--ink-2)]">
              {summary}
            </p>
          )}
        </div>

        {/* Quiet Auto-Test Notice (Calm 1-line check when passed; tinted card when bug/error/running) */}
        {autoTest && autoTest.status === 'passed' && (
          <div className="mt-3.5 flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--done)' }} />
            <span className="font-medium" style={{ color: 'var(--done)' }}>
              自動テスト合格
            </span>
            {autoTest.summary && (
              <>
                <span className="text-[var(--ink-3)]">·</span>
                <span className="truncate">{autoTest.summary}</span>
              </>
            )}
          </div>
        )}
        {autoTest &&
          autoTest.status !== 'idle' &&
          autoTest.status !== 'skipped' &&
          autoTest.status !== 'passed' && (
            <div
              className="mt-4 rounded-2xl px-4 py-3 text-[13px]"
              style={
                autoTest.status === 'bug_found' || autoTest.status === 'error'
                  ? { backgroundColor: 'var(--danger-bg)', color: 'var(--ink)' }
                  : { backgroundColor: 'var(--bg-surface-secondary)', color: 'var(--ink)' }
              }
            >
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {autoTest.status === 'bug_found' || autoTest.status === 'error' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} />
                ) : (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: 'var(--accent)' }} />
                )}
                <span>
                  {autoTest.status === 'bug_found'
                    ? `自動テストで不具合を検出（${autoTest.bugs.length}件）`
                    : autoTest.status === 'error'
                      ? '自動テストでエラーが発生'
                      : '自動テストを実行中…'}
                </span>
                {autoTest.reportedToOrca && (
                  <span className="text-[12px] text-[var(--ink-2)]">· Orca へ報告済</span>
                )}
              </div>
              {autoTest.summary && (
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-2)]">
                  {autoTest.summary}
                </p>
              )}
              {autoTest.bugs.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-[var(--danger-border)] pt-2">
                  {autoTest.bugs.map((b, idx) => (
                    <li key={idx} className="text-[12.5px] leading-snug">
                      <span className="font-medium text-[var(--ink)]">{b.title}: </span>
                      <span className="text-[var(--ink-2)]">{b.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

        {/* One-Touch Runnable Commands */}
        {runnableCommands.length > 0 && (
          <CommandRunnerBlock
            sessionId={sessionId}
            commands={runnableCommands}
            runnerConnected={runnerConnected}
            onSendResultToOrca={(txt) => sendAnswer(txt)}
            onToast={onToast}
          />
        )}

        {/* Apple Reminders-style Steps Checklist */}
        {steps.length > 0 && (
          <div className="mt-4 overflow-hidden rounded-2xl bg-[var(--bg-surface-secondary)]">
            <div className="flex items-center justify-between border-b border-[var(--separator-inset)] px-4 py-2.5 text-[12.5px] font-medium text-[var(--ink-2)]">
              <span>実行する手順</span>
              <span className="tabular-nums text-[var(--ink-3)]">
                {Object.values(checkedSteps).filter(Boolean).length} / {steps.length}
              </span>
            </div>
            <ol className="divide-y divide-[var(--separator-inset)]">
              {steps.map((step, idx) => {
                const done = Boolean(checkedSteps[idx]);
                return (
                  <li key={idx}>
                    <button
                      type="button"
                      onClick={() => setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                      className="flex min-h-[46px] w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span
                        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors"
                        style={
                          done
                            ? {
                                backgroundColor: 'var(--done-bright)',
                                borderColor: 'var(--done-bright)',
                                color: '#ffffff',
                              }
                            : {
                                borderColor: 'var(--border-strong)',
                                backgroundColor: 'transparent',
                              }
                        }
                      >
                        {done && <Check className="h-3.5 w-3.5" strokeWidth={2.6} />}
                      </span>
                      <span className="min-w-0 flex-1 text-[14px] leading-snug">
                        {step.target && (
                          <span className="mr-1.5 text-[12px] font-medium text-[var(--ink-3)]">
                            {step.target}
                          </span>
                        )}
                        <span
                          className={
                            done
                              ? 'text-[var(--ink-3)] line-through'
                              : 'text-[var(--ink)]'
                          }
                        >
                          {step.instruction}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>

      {/* Lower Stage: Quizlet 2×2 Numbered Choice Grid (100% Apple Native Look) */}
      <div className="border-t border-[var(--separator-inset)] px-5 py-5 sm:px-6">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[13px] font-medium text-[var(--ink-2)]">
            回答を選択
          </span>
          {enableKeyboardShortcuts && options.length <= 4 && (
            <span className="hidden text-[12px] text-[var(--ink-3)] sm:inline">
              数字キー 1–{options.length} で選択
            </span>
          )}
        </div>

        <div
          className={`grid gap-2.5 sm:gap-3 ${
            options.length >= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {options.map((opt, idx) => {
            const isSelected = selectedIdx === idx;
            const isRec = Boolean(opt.recommended);
            return (
              <button
                key={idx}
                type="button"
                data-selected={isSelected ? 'true' : 'false'}
                data-recommended={isRec ? 'true' : 'false'}
                disabled={sending || !runnerConnected}
                onClick={() => void sendAnswer(opt.value, idx)}
                className="apple-choice-tile group flex min-h-[60px] items-center gap-3.5 px-4 py-3.5 text-left disabled:opacity-45"
              >
                {/* Quizlet-style leading number badge, pure Apple circular geometry */}
                <span
                  className="tabular-nums flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold transition-colors"
                  style={
                    isSelected
                      ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }
                      : isRec
                        ? { backgroundColor: 'var(--accent-tint)', color: 'var(--accent)' }
                        : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)' }
                  }
                >
                  {isSelected && sending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isSelected ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                  ) : (
                    idx + 1
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-medium leading-snug text-[var(--ink)]">
                    {opt.label}
                  </div>
                  {isRec && (
                    <div className="mt-0.5 text-[12px] font-medium text-[var(--accent)]">
                      推奨
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Quizlet Bottom Utility Row: Sleek Capsule Custom Reply + Secondary Actions */}
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface-secondary)] py-1 pl-4 pr-1.5 transition-colors focus-within:border-[var(--accent)] focus-within:bg-[var(--bg-surface)]">
            <input
              type="text"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void sendAnswer(customText);
                }
              }}
              disabled={sending || !runnerConnected}
              placeholder="別の言葉で回答…"
              className="h-9 min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none disabled:opacity-50"
            />
            <button
              type="button"
              disabled={!canSendCustom}
              onClick={() => void sendAnswer(customText)}
              aria-label="回答を送信"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-[background-color,transform,opacity] active:scale-95 disabled:opacity-35"
              style={{
                backgroundColor: canSendCustom ? 'var(--accent)' : 'var(--bg-subtle)',
                color: canSendCustom ? 'var(--accent-ink)' : 'var(--ink-3)',
              }}
            >
              {sending && selectedIdx === null ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
              )}
            </button>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-1.5">
            {!isDeviceAction && (
              <button
                type="button"
                disabled={autoSelecting || sending || !runnerConnected}
                onClick={() => void handleAutoSelectNow()}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent-tint)] px-3.5 text-[13px] font-medium text-[var(--accent)] transition-colors hover:opacity-85 disabled:opacity-40"
                title="Mem0 の記憶をもとに自動選択して送信"
              >
                {autoSelecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cpu className="h-3.5 w-3.5" strokeWidth={1.9} />
                )}
                <span>{autoSelecting ? '選択中…' : 'Mem0で選択'}</span>
              </button>
            )}

            {onDismiss && (
              <button
                type="button"
                disabled={sending}
                onClick={() => void onDismiss()}
                className="inline-flex h-10 items-center rounded-full px-3.5 text-[13px] font-medium text-[var(--ink-3)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] disabled:opacity-40"
              >
                スキップ
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
