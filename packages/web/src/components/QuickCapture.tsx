import React, { useState } from 'react';
import { Loader2, Plus, SlidersHorizontal } from 'lucide-react';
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
          rows={2}
          placeholder="メモを追加するだけ（Enterで追加 / Shift+Enterで改行）&#10;例：読書ページ記録アプリが欲しい / macuiの通知を改善したい"
          className="w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[14px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:bg-white focus:outline-none"
        />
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
            <span>このメモをローカルLLMの自動検知対象にする</span>
          </label>
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOptions((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium transition-colors ${
              showOptions
                ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-secondary)]'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" strokeWidth={1.75} />
            オプション
          </button>

          <span className="truncate text-[11.5px] text-[var(--ink-muted)]">
            {settings.autoDetectEnabled && autoWatch
              ? `追加の${settings.autoDetectDelaySeconds}秒後に自動検知`
              : '自動検知オフ（メモのみ追加）'}
          </span>
        </div>

        <button
          type="button"
          disabled={!memo.trim() || submitting}
          onClick={() => void addMemo()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
          ) : (
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          )}
          メモを追加
        </button>
      </div>
    </div>
  );
}
