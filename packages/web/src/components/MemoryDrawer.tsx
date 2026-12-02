import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DistillationStatus,
  Mem0HealthStatus,
  Mem0MemoryItem,
  OrcaProjectSummary,
} from '@tododone/shared';
import { api } from '../api';

interface MemoryDrawerProps {
  open: boolean;
  projects: OrcaProjectSummary[];
  distillation?: DistillationStatus;
  runnerConnected?: boolean;
  onDistill?: (force?: boolean) => Promise<void>;
  onClose: () => void;
  onHealthChange?: (health: Mem0HealthStatus) => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

const CATEGORY_BADGE: Record<string, string> = {
  preference: '好み・方針',
  environment: '環境・構成',
  project_context: 'プロジェクト',
  decision_pattern: '判断傾向',
  pain_point: '改善課題',
};

export function MemoryDrawer({
  open,
  projects,
  distillation,
  runnerConnected = false,
  onDistill,
  onClose,
  onHealthChange,
  onToast,
}: MemoryDrawerProps) {
  const [health, setHealth] = useState<Mem0HealthStatus | null>(null);
  const [memories, setMemories] = useState<Mem0MemoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [newText, setNewText] = useState('');
  const [newProject, setNewProject] = useState('');
  const [useLlmExtract, setUseLlmExtract] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadMemories = useCallback(
    async (searchText?: string) => {
      setLoading(true);
      try {
        const res = await api.getMemories(searchText);
        setHealth(res.health);
        setMemories(res.memories);
        onHealthChange?.(res.health);
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        setLoading(false);
      }
    },
    [onHealthChange, onToast],
  );

  useEffect(() => {
    if (open) {
      void loadMemories(query);
    }
  }, [open, loadMemories]);

  if (!open) return null;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadMemories(query);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text || adding) return;
    setAdding(true);
    try {
      const res = await api.addMemory({
        text,
        project: newProject.trim() || undefined,
        infer: useLlmExtract,
      });
      setNewText('');
      setHealth(res.health);
      onHealthChange?.(res.health);
      onToast('Mem0 に記憶を追加しました');
      await loadMemories(query);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!id || deletingId) return;
    setDeletingId(id);
    try {
      const res = await api.deleteMemory(id);
      setHealth(res.health);
      onHealthChange?.(res.health);
      setMemories((prev) => prev.filter((m) => m.id !== id));
      onToast('記憶を削除しました');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm('保存されている Mem0 の記憶をすべて削除しますか？')) return;
    try {
      const res = await api.clearMemories();
      setHealth(res.health);
      onHealthChange?.(res.health);
      setMemories([]);
      onToast('すべての記憶を削除しました');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const usableProjects = projects.filter((p) => p.name !== '~');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="animate-sheet-in flex h-full w-full max-w-[540px] flex-col border-l border-[var(--border)] bg-[var(--bg-ground)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Brain className="h-4.5 w-4.5 text-[var(--ink)]" strokeWidth={1.9} />
            <div>
              <h2 className="text-[16px] font-semibold text-[var(--ink)]">Mem0 メモリ</h2>
              <p className="text-[12px] text-[var(--ink-3)]">
                ローカルLLMが過去の好み・方針・テスト知見を自動で記憶・参照します
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadMemories(query)}
              disabled={loading}
              aria-label="更新"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Status Card */}
          <div
            className="rounded-2xl border px-4 py-3 text-[12.5px]"
            style={
              health?.ok
                ? {
                    backgroundColor: 'var(--done-bg)',
                    borderColor: 'var(--done-border)',
                    color: 'var(--ink)',
                  }
                : {
                    backgroundColor: 'var(--danger-bg)',
                    borderColor: 'var(--danger-border)',
                    color: 'var(--ink)',
                  }
            }
          >
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                {health?.ok ? (
                  <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--done)' }} />
                ) : (
                  <XCircle className="h-4 w-4" style={{ color: 'var(--danger)' }} />
                )}
                <span>
                  {health?.ok
                    ? `Mem0 稼働中 (${health.provider})`
                    : health?.enabled === false
                      ? 'Mem0 メモリはオフです'
                      : 'Mem0 に接続できません'}
                </span>
              </span>
              <span className="font-mono-data tabular-nums text-[12px]">
                {health?.totalMemories ?? 0} 件
              </span>
            </div>
            <p className="font-mono-data mt-1 truncate text-[11px] text-[var(--ink-2)]">
              {health?.ok
                ? `Embed: ${health.embedderModel || 'default'} · LLM: ${health.llmModel || 'auto'}`
                : health?.error || '設定から Mem0 接続先を確認してください'}
            </p>
            {onDistill && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
                <span className="text-[11.5px] text-[var(--ink-2)]">
                  {distillation?.running
                    ? `対話を蒸留中... (${distillation.processedCount}件処理 / +${distillation.memoriesAdded}件)`
                    : distillation?.lastRunAt
                      ? `最終蒸留: スキャン ${distillation.totalScanned}件 · +${distillation.memoriesAdded}記憶`
                      : 'Orca / Antigravity の過去対話を自動で蒸留できます'}
                </span>
                <button
                  type="button"
                  disabled={!health?.ok || !runnerConnected || Boolean(distillation?.running)}
                  onClick={() => void onDistill(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-3 text-[12px] font-semibold text-[var(--btn-primary-fg)] disabled:opacity-45"
                >
                  {distillation?.running ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{distillation?.running ? '蒸留中…' : '対話を蒸留'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Add Memory Form */}
          <form
            onSubmit={handleAdd}
            className="space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4"
          >
            <label className="block text-[12.5px] font-semibold text-[var(--ink)]">
              新しい記憶を追加（好み・前提・ルールなど）
            </label>
            <textarea
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              rows={2}
              placeholder="例: iPad mini 1st gen (iOS 9) でも表示できるシンプルなUIにしてほしい"
              className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={newProject}
                  onChange={(e) => setNewProject(e.target.value)}
                  className="h-9 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[12px] text-[var(--ink)]"
                >
                  <option value="">全プロジェクト共通</option>
                  {usableProjects.map((p) => (
                    <option key={p.repoId} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
                  <input
                    type="checkbox"
                    checked={useLlmExtract}
                    onChange={(e) => setUseLlmExtract(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--ink)]"
                  />
                  <span>LLMで要点抽出</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={!newText.trim() || adding || !health?.ok}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-[12.5px] font-semibold text-[var(--btn-primary-fg)] disabled:opacity-40"
              >
                {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                <span>記憶する</span>
              </button>
            </div>
          </form>

          {/* Semantic Search */}
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="flex h-10 flex-1 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3">
              <Search className="h-4 w-4 text-[var(--ink-3)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="意味検索（例: iPad の互換性、テスト方針）"
                className="flex-1 bg-transparent text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    void loadMemories('');
                  }}
                  className="text-[var(--ink-3)] hover:text-[var(--ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading || !health?.ok}
              className="h-10 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              検索
            </button>
          </form>

          {/* Memory List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-3)]">
              <span>{query.trim() ? `検索結果 (${memories.length}件)` : `保存済みの記憶 (${memories.length}件)`}</span>
              {memories.length > 0 && !query.trim() && (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="text-[11.5px] text-[var(--danger)] hover:underline"
                >
                  すべて削除
                </button>
              )}
            </div>

            {loading && memories.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-[var(--ink-3)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>読み込み中...</span>
              </div>
            ) : memories.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-8 text-center text-[13px] text-[var(--ink-3)]">
                {query.trim()
                  ? '一致する記憶が見つかりませんでした。'
                  : 'まだ記憶がありません。メモの追加や質問への回答、上の入力欄から自動で蓄積されます。'}
              </div>
            ) : (
              memories.map((m) => {
                const projTag =
                  m.metadata && typeof m.metadata.project === 'string' ? m.metadata.project : null;
                const catRaw =
                  m.metadata && typeof m.metadata.category === 'string' ? m.metadata.category : null;
                const catLabel = catRaw ? CATEGORY_BADGE[catRaw] ?? catRaw : null;
                return (
                  <div
                    key={m.id || m.memory}
                    className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] leading-relaxed text-[var(--ink)]">{m.memory}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                        {projTag && (
                          <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--ink-2)]">
                            {projTag}
                          </span>
                        )}
                        {catLabel && (
                          <span className="rounded bg-[var(--live-bg)] px-1.5 py-0.5 font-medium text-[var(--live)]">
                            {catLabel}
                          </span>
                        )}
                        {typeof m.score === 'number' && (
                          <span className="font-mono-data rounded bg-[var(--done-bg)] px-1.5 py-0.5 text-[var(--done)]">
                            関連度 {Math.round(m.score * 100)}%
                          </span>
                        )}
                        {m.updatedAt && (
                          <span className="font-mono-data">
                            {new Date(m.updatedAt).toLocaleString('ja-JP', {
                              month: '2-digit',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                    {m.id && (
                      <button
                        type="button"
                        disabled={deletingId === m.id}
                        onClick={() => void handleDelete(m.id)}
                        aria-label="記憶を削除"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
                      >
                        {deletingId === m.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
