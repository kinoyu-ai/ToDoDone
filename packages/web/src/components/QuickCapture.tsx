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
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 sm:p-4">
      <div className="flex items-end gap-3">
        <textarea
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          aria-label="新しいアイデアメモ"
          placeholder="アイデアをメモ書き… プロジェクトは自動で検出し、仕様決定からテストまで進めます"
          className="min-h-[52px] flex-1 resize-none bg-transparent px-1 py-1 text-[16px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
        />

        <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
          <button
            type="button"
            onClick={() => setShowOptions((v) => !v)}
            aria-label="オプションを調整"
            title="エージェント・ループ回数を調整"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border transition-colors ${
              showOptions
                ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink)]'
                : 'border-transparent text-[var(--ink-3)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            disabled={!memo.trim() || submitting}
            onClick={() => void addMemo()}
            aria-label="メモを追加"
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[14px] font-medium text-[var(--btn-primary-fg)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-35"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            ) : (
              <CornerDownLeft className="h-4 w-4" strokeWidth={2} />
            )}
            <span className="hidden sm:inline">追加</span>
          </button>
        </div>
      </div>

      {showOptions && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[13px] text-[var(--ink-2)]">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <span className="text-[var(--ink-3)]">Agent</span>
              <select
                value={effectiveAgent}
                onChange={(e) => setAgent(e.target.value)}
                className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[13px] font-medium text-[var(--ink)]"
              >
                {agentOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2">
              <span className="text-[var(--ink-3)]">最大改善ループ</span>
              <select
                value={effectiveMaxIter}
                onChange={(e) => setMaxIterations(Number(e.target.value))}
                className="tabular-nums h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[13px] font-medium text-[var(--ink)]"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}回
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={autoWatch}
              onChange={(e) => setAutoWatch(e.target.checked)}
              className="h-4 w-4 accent-[var(--ink)]"
            />
            <span>自動でプロジェクト判定・指示する</span>
          </label>
        </div>
      )}
    </div>
  );
}
