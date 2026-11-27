import React, { useState } from 'react';
import { ArrowUpRight, FileText, Loader2, Save } from 'lucide-react';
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
  const [title, setTitle] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [agent, setAgent] = useState('');
  const [maxIterations, setMaxIterations] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const agentOptions = agents.length > 0 ? agents : FALLBACK_AGENTS;
  const effectiveAgent = agent || settings.defaultAgent || 'antigravity';
  const effectiveMaxIter = maxIterations ?? settings.defaultMaxIterations ?? 3;

  const submit = async (mode: 'run' | 'spec_only' | 'draft') => {
    const trimmed = memo.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        title: title.trim() || undefined,
        memo: trimmed,
        agent: effectiveAgent,
        maxIterations: effectiveMaxIter,
        autoStart: mode !== 'draft',
        specOnly: mode === 'spec_only',
      });
      setMemo('');
      setTitle('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submit('run');
    }
  };

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
      <textarea
        value={memo}
        onChange={(e) => setMemo(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => setShowOptions(true)}
        rows={3}
        placeholder="作りたいものをそのままメモ書き…&#10;例：毎日の読書ページ数を記録して、今月の目標達成率がひと目で分かるシンプルな記録帳"
        className="w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[14px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] transition-colors focus:border-[var(--accent)] focus:bg-white focus:outline-none"
      />

      {showOptions && (
        <div className="mt-2 space-y-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="タイトル（省略可・ローカルLLMが自動命名）"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
            <label className="flex items-center gap-1.5">
              <span>Agent</span>
              <select
                value={effectiveAgent}
                onChange={(e) => setAgent(e.target.value)}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px] font-medium text-[var(--ink-primary)]"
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
                className="tabular-nums rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px] font-medium text-[var(--ink-primary)]"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}回
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!memo.trim() || submitting}
            onClick={() => void submit('draft')}
            className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            title="実行せずにメモだけ保存"
          >
            <Save className="h-3.5 w-3.5" strokeWidth={1.75} />
            下書き
          </button>
          <button
            type="button"
            disabled={!memo.trim() || submitting}
            onClick={() => void submit('spec_only')}
            className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            title="まずローカルLLMで仕様書だけ作って確認する"
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
            仕様だけ作成
          </button>
        </div>

        <button
          type="button"
          disabled={!memo.trim() || submitting}
          onClick={() => void submit('run')}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
          ) : (
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
          )}
          作成して開始
        </button>
      </div>
    </div>
  );
}
