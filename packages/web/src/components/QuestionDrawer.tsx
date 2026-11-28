import React, { useEffect, useState } from 'react';
import { Loader2, MessageSquare, Send, X } from 'lucide-react';
import type { ExtractedQuestion, OrcaSessionTranscript } from '@tododone/shared';
import { api } from '../api';

interface QuestionDrawerProps {
  sessionId: string;
  replyTarget: string | null;
  projectName: string;
  initialQuestion: ExtractedQuestion | null;
  fallbackMessage: string | null;
  runnerConnected: boolean;
  onAnswered: () => void;
  onOpenFullChat: () => void;
  onClose: () => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

export function QuestionDrawer({
  sessionId,
  replyTarget,
  projectName,
  initialQuestion,
  fallbackMessage,
  runnerConnected,
  onAnswered,
  onOpenFullChat,
  onClose,
  onToast,
}: QuestionDrawerProps) {
  const [transcript, setTranscript] = useState<OrcaSessionTranscript | null>(null);
  const [loading, setLoading] = useState(false);
  const [customText, setCustomText] = useState('');
  const [sending, setSending] = useState(false);

  // Fetch full recent transcript when opened so truncated summaries expand into full options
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
        // fall back cleanly to initialQuestion
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, runnerConnected]);

  const effectiveQuestion = transcript?.extractedQuestion ?? initialQuestion;
  const lastAssistantText =
    transcript?.entries
      .slice()
      .reverse()
      .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text)?.text ??
    fallbackMessage ??
    '';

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

  const options = effectiveQuestion?.options ?? [
    { label: 'はい、そのまま進めて', value: 'はい、その内容で進めてください。', recommended: true },
    { label: 'おすすめ案にお任せ', value: 'おすすめ案で進めてください。' },
  ];

  return (
    <div className="animate-drawer-drop border-t border-[var(--alert-border)] bg-[var(--alert-row)] px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
            <span className="font-mono-data inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--alert)] text-[12px] font-bold text-[var(--alert-ink)]">
              ?
            </span>
            <span>{projectName} からの質問</span>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ink-3)]" />}
          </div>
          <p className="text-[15px] font-medium leading-relaxed text-[var(--ink)]">
            {effectiveQuestion?.summary || lastAssistantText.slice(0, 260) || '確認・選択が必要です'}
          </p>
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

      {/* Tap-to-choose options (44px+ touch targets for iPad) */}
      <div className={`mt-3.5 grid gap-2 ${options.length === 2 || options.length === 4 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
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
            aria-label="回答を送信"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--alert)] px-4 text-[13.5px] font-semibold text-[var(--alert-ink)] transition-colors hover:bg-[var(--alert-hover)] disabled:opacity-40"
          >
            <Send className="h-4 w-4" strokeWidth={2} />
            <span>送信</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenFullChat}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink)]"
        >
          <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
          <span>会話全文</span>
        </button>
      </div>
    </div>
  );
}
