import React, { useState } from 'react';
import { CornerDownLeft, Loader2, SlidersHorizontal } from 'lucide-react';
import type { AppSettings, CreateTaskInput, InstalledAgentInfo } from '@tododone/shared';

interface QuickCaptureProps {
  settings: AppSettings;
  agents: InstalledAgentInfo[];
  onCreate: (input: CreateTaskInput) => Promise<void>;
}

const FALLBACK_AGENTS: InstalledAgentInfo[] = [
  { id: 'antigravity', label: 'Antigravity', isDefault: true },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
];

export function QuickCapture({ settings, agents, onCreate }: QuickCaptureProps) {
  const [memo, setMemo] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [agent, setAgent] = useState('');
  const [maxIterations, setMaxIterations] = useState<number | null>(null);
  const [autoWatch, setAutoWatch] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const agentOptions = agents.length > 0 ? agents : FALLBACK_AGENTS;
  const effectiveAgent = agent || settings.defaultAgent || 'antigravity';
  const effectiveMaxIter = maxIterations ?? settings.defaultMaxIterations ?? 3;

  const addMemo = async () => {
    const trimmed = memo.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        memo: trimmed,
        agent: effectiveAgent,
        maxIterations: effectiveMaxIter,
        autoStart: false,
        autoWatch,
      });
      setMemo('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void addMemo();
    }
  };

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
      <div className="relative">
        <textarea
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={3}
          placeholder="思いついたことを書くだけ（Enterで追加）&#10;既存プロジェクトに合う内容は自動で振り分け、新規なら作ってテストまで進めます"
          className="w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 pr-10 text-[13.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:bg-white focus:outline-none"
        />
        <button
          type="button"
          disabled={!memo.trim() || submitting}
          onClick={() => void addMemo()}
          title="メモを追加 (Enter)"
          className="absolute bottom-2.5 right-2 flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent)] text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-30"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
          ) : (
            <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={2} />
          )}
        </button>
      </div>

      {showOptions && (
        <div className="mt-2 space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--ink-secondary)]">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5">
              <span>Agent</span>
              <select
                value={effectiveAgent}
                onChange={(e) => setAgent(e.target.value)}
                className="rounded border border-[var(--border-subtle)] bg-white px-2 py-1 text-[12px] font-medium text-[var(--ink-primary)]"
              >
                {agentOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5">
              <span>最大ループ</span>
              <select
                value={effectiveMaxIter}
                onChange={(e) => setMaxIterations(Number(e.target.value))}
                className="tabular-nums rounded border border-[var(--border-subtle)] bg-white px-2 py-1 text-[12px] font-medium text-[var(--ink-primary)]"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}回
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
            <input
              type="checkbox"
              checked={autoWatch}
              onChange={(e) => setAutoWatch(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>ローカルLLMによる自動振り分け・実行の対象にする</span>
          </label>
        </div>
      )}

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)]">
        <span className="truncate">
          {settings.autoDetectEnabled && autoWatch
            ? `プロジェクト選択不要 · 追加の${settings.autoDetectDelaySeconds}秒後に自動振り分け`
            : '自動検知オフ（メモのみ追加）'}
        </span>

        <button
          type="button"
          onClick={() => setShowOptions((v) => !v)}
          className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] transition-colors ${
            showOptions
              ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
              : 'hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-secondary)]'
          }`}
        >
          <SlidersHorizontal className="h-3 w-3" strokeWidth={1.75} />
          調整
        </button>
      </div>
    </div>
  );
}
