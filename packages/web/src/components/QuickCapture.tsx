import React, { useMemo, useState } from 'react';
import {
  CornerDownLeft,
  FolderGit2,
  FolderPlus,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AppSettings,
  CreateTaskInput,
  InstalledAgentInfo,
  OrcaProjectSummary,
} from '@tododone/shared';

interface QuickCaptureProps {
  settings: AppSettings;
  agents: InstalledAgentInfo[];
  projects: OrcaProjectSummary[];
  onCreate: (input: CreateTaskInput) => Promise<void>;
}

const FALLBACK_AGENTS: InstalledAgentInfo[] = [
  { id: 'antigravity', label: 'Antigravity', isDefault: true },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
];

const NEW_PROJECT_VALUE = '__new__';

export function QuickCapture({ settings, agents, projects, onCreate }: QuickCaptureProps) {
  const [memo, setMemo] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(NEW_PROJECT_VALUE);
  const [newProjectName, setNewProjectName] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [agent, setAgent] = useState('');
  const [maxIterations, setMaxIterations] = useState<number | null>(null);
  const [autoWatch, setAutoWatch] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const selectableProjects = useMemo(
    () => projects.filter((p) => !(p.name === '~' && p.totalAgentCount === 0)),
    [projects],
  );

  const selectedProject = useMemo(
    () =>
      selectedProjectId === NEW_PROJECT_VALUE
        ? null
        : selectableProjects.find((p) => p.repoId === selectedProjectId) ?? null,
    [selectedProjectId, selectableProjects],
  );

  const isNewProject = !selectedProject;
  const agentOptions = agents.length > 0 ? agents : FALLBACK_AGENTS;
  const effectiveAgent = agent || settings.defaultAgent || 'antigravity';
  const effectiveMaxIter = maxIterations ?? settings.defaultMaxIterations ?? 3;

  const addMemo = async () => {
    const trimmed = memo.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      if (selectedProject) {
        const mainWt =
          selectedProject.worktrees.find((w) => w.isMainWorktree) ?? selectedProject.worktrees[0];
        await onCreate({
          memo: trimmed,
          agent: effectiveAgent,
          maxIterations: effectiveMaxIter,
          autoStart: false,
          autoWatch,
          projectMode: 'existing',
          targetOrcaRepoId: selectedProject.repoId,
          targetOrcaWorktreeId: mainWt?.worktreeId ?? null,
          targetOrcaRepoName: selectedProject.name,
          targetLocalPath: mainWt?.path ?? selectedProject.path,
        });
      } else {
        await onCreate({
          memo: trimmed,
          agent: effectiveAgent,
          maxIterations: effectiveMaxIter,
          autoStart: false,
          autoWatch,
          projectMode: 'new',
          newProjectName: newProjectName.trim() || undefined,
        });
      }
      setMemo('');
      setNewProjectName('');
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

  const rootDirLabel = settings.projectsRootDir || 'D:\\AI\\Projects';

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 sm:p-4">
      {/* Human Project Selector Bar */}
      <div className="mb-2.5 flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--ink-2)]"
            aria-hidden="true"
          >
            {isNewProject ? (
              <FolderPlus className="h-4 w-4" strokeWidth={1.9} />
            ) : (
              <FolderGit2 className="h-4 w-4" strokeWidth={1.9} />
            )}
          </span>
          <select
            aria-label="対象プロジェクトを選択"
            value={selectedProject ? selectedProject.repoId : NEW_PROJECT_VALUE}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="h-10 min-w-[200px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13.5px] font-medium text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none sm:flex-initial"
          >
            <option value={NEW_PROJECT_VALUE}>＋ 新規プロジェクト作成</option>
            {selectableProjects.length > 0 && (
              <optgroup label="既存の Orca プロジェクト">
                {selectableProjects.map((p) => (
                  <option key={p.repoId} value={p.repoId}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {isNewProject ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              aria-label="新規フォルダ名（任意）"
              placeholder="フォルダ名（任意・空で自動命名）"
              className="h-10 min-w-[160px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:outline-none"
            />
            <span className="font-mono-data hidden shrink-0 text-[11.5px] text-[var(--ink-3)] md:inline">
              {rootDirLabel} + Git
            </span>
          </div>
        ) : (
          <span className="font-mono-data truncate text-[12px] text-[var(--ink-3)]">
            {selectedProject.path}
          </span>
        )}
      </div>

      {/* Zero-Friction Memo Textarea + Submit */}
      <div className="flex items-end gap-3">
        <textarea
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          aria-label="新しいアイデアメモ"
          placeholder={
            isNewProject
              ? `作りたいものをメモ書き… ${rootDirLabel} にフォルダ＆Git・Orcaを自動セットアップして開発します`
              : `「${selectedProject.name}」への要望・修正メモ… 仕様にまとめてOrcaへ指示します`
          }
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
            <span>メモ追加後に自動で開始する</span>
          </label>
        </div>
      )}
    </div>
  );
}
