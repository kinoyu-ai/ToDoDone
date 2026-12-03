import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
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
import { AppleSwitch } from './AppleSwitch';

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
      className="fixed inset-0 z-50 flex justify-end sm:p-3"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="apple-sheet animate-sheet-in flex h-full w-full max-w-[540px] flex-col overflow-hidden sm:rounded-[26px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Translucent Apple Sheet Header */}
        <header className="liquid-glass-strong flex items-center justify-between border-b border-[var(--separator-inset)] px-5 py-3.5">
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--ink)]">Mem0 メモリ</h2>
            <p className="text-[12px] text-[var(--ink-2)]">
              過去の好み・方針・判断傾向を記憶します
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadMemories(query)}
              disabled={loading}
              aria-label="更新"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)]"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Engine Status Group */}
          <div className="apple-group overflow-hidden p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[14.5px] font-medium text-[var(--ink)]">
                {health?.ok ? (
                  <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--done)' }} />
                ) : (
                  <XCircle className="h-4 w-4" style={{ color: 'var(--danger)' }} />
                )}
                <span>
                  {health?.ok
                    ? `稼働中（${health.provider}）`
                    : health?.enabled === false
                      ? 'Mem0 はオフです'
                      : 'Mem0 に接続できません'}
                </span>
              </span>
              <span className="tabular-nums text-[13px] font-medium text-[var(--ink-2)]">
                {health?.totalMemories ?? 0} 件
              </span>
            </div>

            <p className="font-mono-data mt-1 truncate text-[12px] text-[var(--ink-3)]">
              {health?.ok
                ? `${health.llmModel || 'auto'} · ${health.embedderModel || 'default'}`
                : health?.error || '設定から Mem0 接続先を確認してください'}
            </p>

            {onDistill && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator-inset)] pt-3">
                <span className="text-[12.5px] text-[var(--ink-2)]">
                  {distillation?.running
                    ? `蒸留中… (${distillation.processedCount}件 / +${distillation.memoriesAdded}記憶)`
                    : distillation?.lastRunAt
                      ? `最終蒸留: ${distillation.totalScanned}件スキャン · +${distillation.memoriesAdded}記憶`
                      : '過去の Orca / Antigravity 対話から自動学習'}
                </span>
                <button
                  type="button"
                  disabled={!health?.ok || !runnerConnected || Boolean(distillation?.running)}
                  onClick={() => void onDistill(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[12.5px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {distillation?.running ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Brain className="h-3.5 w-3.5" />
                  )}
                  <span>{distillation?.running ? '蒸留中…' : '対話を蒸留'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Add Memory Group */}
          <form onSubmit={handleAdd} className="apple-group overflow-hidden">
            <div className="p-4">
              <label className="block text-[13px] font-medium text-[var(--ink-2)]">
                新しい記憶を追加
              </label>
              <textarea
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                rows={2}
                placeholder="好み・前提・ルールなどを自然に入力…"
                className="mt-2 w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
              />
            </div>

            <div className="divide-y divide-[var(--separator-inset)] border-t border-[var(--separator-inset)] bg-[var(--bg-surface-secondary)] px-4">
              <div className="flex items-center justify-between py-2.5 text-[13.5px]">
                <span className="text-[var(--ink)]">対象プロジェクト</span>
                <select
                  value={newProject}
                  onChange={(e) => setNewProject(e.target.value)}
                  className="bg-transparent text-right font-medium text-[var(--accent)] focus:outline-none"
                >
                  <option value="">全プロジェクト共通</option>
                  {usableProjects.map((p) => (
                    <option key={p.repoId} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between py-2.5 text-[13.5px]">
                <span className="text-[var(--ink)]">LLM で要点抽出</span>
                <AppleSwitch
                  checked={useLlmExtract}
                  onChange={setUseLlmExtract}
                  ariaLabel="LLM で要点抽出"
                />
              </div>

              <div className="flex justify-end py-2.5">
                <button
                  type="submit"
                  disabled={!newText.trim() || adding || !health?.ok}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[13.5px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-35"
                >
                  {adding ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" strokeWidth={2.2} />
                  )}
                  <span>記憶する</span>
                </button>
              </div>
            </div>
          </form>

          {/* Apple Capsule Search */}
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="flex h-10 flex-1 items-center gap-2 rounded-full bg-[var(--bg-surface)] px-3.5 shadow-xs">
              <Search className="h-4 w-4 text-[var(--ink-3)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="意味検索（例: UI方針、テスト）"
                className="flex-1 bg-transparent text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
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
              className="h-10 rounded-full bg-[var(--bg-subtle)] px-4 text-[13.5px] font-medium text-[var(--ink)] hover:bg-[var(--bg-pressed)] disabled:opacity-40"
            >
              検索
            </button>
          </form>

          {/* Memory List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 text-[13px] text-[var(--ink-2)]">
              <span>
                {query.trim()
                  ? `検索結果（${memories.length}件）`
                  : `保存済みの記憶（${memories.length}件）`}
              </span>
              {memories.length > 0 && !query.trim() && (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="text-[12.5px] font-medium hover:opacity-80"
                  style={{ color: 'var(--danger)' }}
                >
                  すべて削除
                </button>
              )}
            </div>

            {loading && memories.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-[var(--ink-2)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>読み込み中…</span>
              </div>
            ) : memories.length === 0 ? (
              <div className="apple-group px-5 py-10 text-center text-[14px] text-[var(--ink-2)]">
                {query.trim()
                  ? '一致する記憶が見つかりませんでした'
                  : 'まだ記憶がありません。日々の操作や上の入力から自動で蓄積されます。'}
              </div>
            ) : (
              <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden">
                {memories.map((m) => {
                  const projTag =
                    m.metadata && typeof m.metadata.project === 'string'
                      ? m.metadata.project
                      : null;
                  const catRaw =
                    m.metadata && typeof m.metadata.category === 'string'
                      ? m.metadata.category
                      : null;
                  const catLabel = catRaw ? CATEGORY_BADGE[catRaw] ?? catRaw : null;
                  return (
                    <div
                      key={m.id || m.memory}
                      className="flex items-start justify-between gap-3 px-4 py-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[14.5px] leading-relaxed text-[var(--ink)]">
                          {m.memory}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--ink-3)]">
                          {projTag && <span className="font-medium text-[var(--ink-2)]">{projTag}</span>}
                          {catLabel && <span style={{ color: 'var(--accent)' }}>{catLabel}</span>}
                          {typeof m.score === 'number' && (
                            <span className="tabular-nums" style={{ color: 'var(--done)' }}>
                              関連度 {Math.round(m.score * 100)}%
                            </span>
                          )}
                          {m.updatedAt && (
                            <span className="tabular-nums">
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
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition-colors hover:bg-[var(--danger-bg)] hover:text-[var(--danger)]"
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
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
