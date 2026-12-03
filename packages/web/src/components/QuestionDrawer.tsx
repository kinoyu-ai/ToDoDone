import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FlaskConical,
  Loader2,
  MessageSquare,
  MonitorSmartphone,
  RefreshCw,
  Send,
  Sparkles,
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
  onAnswered: () => void;
  onDismiss?: () => Promise<void> | void;
  onOpenFullChat: () => void;
  onClose: () => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

const ACTION_KIND_LABEL: Record<HumanActionKind, string> = {
  device_action: 'PC・デバイス操作',
  question: '質問への回答',
  approval: '実行の確認・許可',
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

  // Fetch full recent transcript when opened so truncated summaries expand into full options/steps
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

  // Prefer LLM-analyzed action over heuristic fallback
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
        onToast('ローカルLLMで必要なアクションを整理しました');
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
            : 'バグを検出しました（詳細を確認してください）',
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

  const sendAnswer = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await api.replyOrcaSession(sessionId, trimmed, {
        target: transcript?.replyTarget ?? replyTarget ?? `orca_session_id:${sessionId}`,
        subject: 'todooからの回答',
        type: 'dispatch',
      });
      setCustomText('');
      onToast(`${projectName} へ回答を送信しました`);
      onAnswered();
    } catch (err) {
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
        onToast(`Mem0 に基づき「${res.decision.selectedLabel}」を自動選択・送信しました`);
        onAnswered();
      } else if (res.decision) {
        onToast(
          res.decision.error ||
            `自動選択候補: ${res.decision.selectedLabel}（安全のため手動確認待ち）`,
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

  return (
    <div className="animate-drawer-drop border-t border-[var(--alert-border)] bg-[var(--alert-row)] px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
            <span className="font-mono-data inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--alert)] text-[12px] font-bold text-[var(--alert-ink)]">
              {isDeviceAction ? <MonitorSmartphone className="h-3.5 w-3.5" strokeWidth={2.2} /> : '?'}
            </span>
            <span>{ACTION_KIND_LABEL[actionKind]}</span>
            <span className="text-[var(--ink-3)]">·</span>
            <span className="font-mono-data text-[11.5px] text-[var(--ink-2)]">{projectName}</span>
            {actionPlan?.source === 'llm' ? (
              <span className="font-mono-data rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                ローカルLLM整理
              </span>
            ) : (
              <button
                type="button"
                disabled={analyzing || !runnerConnected}
                onClick={() => void handleAnalyzeNow()}
                className="font-mono-data inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45"
                title="ローカルLLMで返答から必要な操作・質問を再整理する"
              >
                <RefreshCw className={`h-3 w-3 ${analyzing ? 'animate-spin' : ''}`} />
                <span>{analyzing ? 'LLM解析中...' : 'LLMで整理'}</span>
              </button>
            )}
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-3)]" />}
          </div>

          {actionPlan?.headline && (
            <p className="text-[15.5px] font-bold leading-snug text-[var(--ink)]">{headline}</p>
          )}
          <p className="text-[14.5px] font-medium leading-relaxed text-[var(--ink-2)]">{summary}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="質問パネルを閉じる"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Auto-Test Verification / Bug Report Card (always visible so user knows test state) */}
      {autoTest ? (
        <div
          className="mt-3 rounded-xl border p-3 text-[13px]"
          style={
            autoTest.status === 'bug_found' || autoTest.status === 'error'
              ? {
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--ink)',
                }
              : autoTest.status === 'passed'
                ? {
                    backgroundColor: 'var(--done-bg)',
                    borderColor: 'var(--done-border)',
                    color: 'var(--ink)',
                  }
                : {
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--ink)',
                  }
          }
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            {autoTest.status === 'bug_found' || autoTest.status === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} />
            ) : autoTest.status === 'passed' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--done)' }} />
            ) : (
              <FlaskConical className="h-4 w-4 shrink-0 text-[var(--ink-2)]" />
            )}
            <span>
              {autoTest.status === 'bug_found'
                ? `自動テストでバグ検出 (${autoTest.bugs.length}件)`
                : autoTest.status === 'error'
                  ? '自動テストエラー'
                  : autoTest.status === 'passed'
                    ? '自動テスト合格'
                    : autoTest.status === 'running'
                      ? '自動テスト実行中...'
                      : autoTest.status === 'judging'
                        ? '自動テスト構成を確認中...'
                        : '自動テスト: 対象外'}
            </span>
            {autoTest.updatedAt && (
              <span className="font-mono-data text-[11px] font-normal text-[var(--ink-3)]">
                {new Date(autoTest.updatedAt).toLocaleTimeString('ja-JP', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
            {autoTest.reportedToOrca && (
              <span className="font-mono-data rounded bg-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--bg-surface)]">
                Orcaへ自動報告済
              </span>
            )}
          </div>
          <p className="mt-1 leading-relaxed text-[var(--ink-2)]">{autoTest.summary}</p>
          {autoTest.commandSummary.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {autoTest.commandSummary.map((cmd, idx) => (
                <span
                  key={idx}
                  className="font-mono-data rounded border border-[var(--border)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]"
                >
                  {cmd}
                </span>
              ))}
            </div>
          )}
          {autoTest.bugs.length > 0 && (
            <ul className="mt-2 space-y-1.5 border-t border-[var(--danger-border)] pt-2">
              {autoTest.bugs.map((b, idx) => (
                <li key={idx} className="text-[12.5px] leading-snug">
                  <span className="font-semibold text-[var(--ink)]">{b.title}: </span>
                  <span className="text-[var(--ink-2)]">{b.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--ink)]">自動テスト: 未実行</span>
          <span className="ml-2">下の「自動テスト」ボタンから今すぐ実行できます。</span>
        </div>
      )}

      {/* One-Touch Runnable Commands found in reply */}
      {runnableCommands.length > 0 && (
        <CommandRunnerBlock
          sessionId={sessionId}
          commands={runnableCommands}
          runnerConnected={runnerConnected}
          onSendResultToOrca={sendAnswer}
          onToast={onToast}
        />
      )}

      {/* Physical / PC / Device Steps Checklist (when human action involves operating a PC or device) */}
      {steps.length > 0 && (
        <div className="mt-3.5 space-y-2 rounded-xl border border-[var(--alert-border)] bg-[var(--bg-surface)] p-3">
          <div className="flex items-center justify-between text-[11.5px] font-semibold text-[var(--ink-2)]">
            <span>人間側で行う操作（タップでチェック）</span>
            <span className="font-mono-data tabular-nums">
              {Object.values(checkedSteps).filter(Boolean).length}/{steps.length}
            </span>
          </div>
          <ol className="space-y-1.5">
            {steps.map((step, idx) => {
              const done = Boolean(checkedSteps[idx]);
              return (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                    className={`flex min-h-[44px] w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                      done
                        ? 'border-[var(--done-border)] bg-[var(--done-bg)] text-[var(--ink-2)]'
                        : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className={`font-mono-data mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                        done
                          ? 'bg-[var(--done)] text-white'
                          : 'bg-[var(--alert)] text-[var(--alert-ink)]'
                      }`}
                    >
                      {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : idx + 1}
                    </span>
                    <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
                      {step.target && (
                        <span className="font-mono-data mr-1.5 inline-block rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                          {step.target}
                        </span>
                      )}
                      <span className={done ? 'line-through opacity-75' : 'font-medium'}>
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

      {/* Tap-to-choose options (46px touch targets for iPad) */}
      <div
        className={`mt-3.5 grid gap-2 ${
          options.length === 2 || options.length === 4 ? 'sm:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {options.map((opt, idx) => (
          <button
            key={idx}
            type="button"
            disabled={sending || !runnerConnected}
            onClick={() => void sendAnswer(opt.value)}
            className={`flex min-h-[46px] items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left text-[14px] font-medium transition-colors disabled:opacity-45 ${
              opt.recommended
                ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <span className="leading-snug">{opt.label}</span>
            {sending ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : opt.recommended ? (
              <span className="font-mono-data shrink-0 text-[11px] opacity-80">おすすめ</span>
            ) : null}
          </button>
        ))}
      </div>

      {/* Optional free-form reply + link to full conversation */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-center gap-2">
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
            placeholder="別の言葉で答える場合はここに入力（Enterで送信）"
            className="h-11 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!customText.trim() || sending || !runnerConnected}
            onClick={() => void sendAnswer(customText)}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--alert)] px-4 text-[13.5px] font-semibold text-[var(--alert-ink)] hover:bg-[var(--alert-hover)] disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>送信</span>
          </button>
        </div>

        <div className="flex flex-wrap shrink-0 items-center gap-2">
          {!isDeviceAction && (
            <button
              type="button"
              disabled={autoSelecting || sending || !runnerConnected}
              onClick={() => void handleAutoSelectNow()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--live-border)] bg-[var(--live-bg)] px-3.5 text-[13px] font-semibold text-[var(--live)] disabled:opacity-45"
              title="Mem0 の記憶をもとに最適な選択肢を自動で選んで送信する"
            >
              {autoSelecting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" strokeWidth={1.9} />
              )}
              <span>{autoSelecting ? '自動選択中...' : 'Mem0自動選択'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={testing || !runnerConnected}
            onClick={() => void handleRunAutoTest()}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45"
            title="自動テスト可能か判定し、テスト実行・バグ報告を行う"
          >
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" strokeWidth={1.75} />}
            <span>{testing ? 'テスト中...' : '自動テスト'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenFullChat}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
            <span>会話全文</span>
          </button>

          {onDismiss && (
            <button
              type="button"
              disabled={sending}
              onClick={() => void onDismiss()}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45"
              title="この質問を無視して一覧から消す（次の返答が来たらまた表示されます）"
            >
              無視
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
