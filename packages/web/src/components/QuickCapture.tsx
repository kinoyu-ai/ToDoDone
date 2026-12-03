import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  Folder,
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
import { AppleSwitch } from './AppleSwitch';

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
  const canSubmit = Boolean(memo.trim()) && !submitting;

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

  return (
    <div className="apple-group overflow-hidden">
      {/* Main Borderless Composer */}
      <div className="px-4 pt-4 pb-3 sm:px-5 sm:pt-4">
        <div className="flex items-end gap-3">
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            aria-label="新しいアイデアメモ"
            placeholder={
              isNewProject
                ? '作りたいものを1行でメモ…'
                : `${selectedProject.name} への要望や修正をメモ…`
            }
            className="min-h-[52px] flex-1 resize-none bg-transparent text-[16px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
          />

          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void addMemo()}
            aria-label="メモを追加"
            className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-[background-color,transform,opacity] duration-150 active:scale-95 disabled:opacity-30"
            style={{
              backgroundColor: canSubmit ? 'var(--accent)' : 'var(--bg-subtle)',
              color: canSubmit ? 'var(--accent-ink)' : 'var(--ink-3)',
            }}
          >
            {submitting ? (
              <Loader2 className="h-4.5 w-4.5 animate-spin" strokeWidth={2.2} />
            ) : (
              <ArrowUp className="h-5 w-5" strokeWidth={2.4} />
            )}
          </button>
        </div>

        {/* Quiet Inline Project Picker & Options Row */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator-inset)] pt-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="relative inline-flex items-center">
              <span
                className="pointer-events-none absolute left-3 text-[var(--accent)]"
                aria-hidden="true"
              >
                {isNewProject ? (
                  <FolderPlus className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <Folder className="h-3.5 w-3.5" strokeWidth={2} />
                )}
              </span>
              <select
                aria-label="対象プロジェクトを選択"
                value={selectedProject ? selectedProject.repoId : NEW_PROJECT_VALUE}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="h-8 appearance-none rounded-full bg-[var(--bg-subtle)] pl-8 pr-7 text-[13px] font-medium text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)] focus:outline-none"
              >
                <option value={NEW_PROJECT_VALUE}>新規プロジェクト</option>
                {selectableProjects.length > 0 && (
                  <optgroup label="既存のプロジェクト">
                    {selectableProjects.map((p) => (
                      <option key={p.repoId} value={p.repoId}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[var(--ink-3)]"
                strokeWidth={2}
              />
            </div>

            {isNewProject ? (
              <input
                type="text"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                aria-label="新規フォルダ名（任意）"
                placeholder="フォルダ名（任意）"
                className="h-8 min-w-[140px] max-w-[220px] flex-1 rounded-full bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:bg-[var(--bg-surface-secondary)] focus:outline-none"
              />
            ) : (
              <span className="font-mono-data hidden truncate text-[12px] text-[var(--ink-3)] sm:inline">
                {selectedProject.path}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowOptions((v) => !v)}
            aria-label="実行オプション"
            aria-expanded={showOptions}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors ${
              showOptions
                ? 'bg-[var(--accent-tint)] text-[var(--accent)]'
                : 'text-[var(--ink-2)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>オプション</span>
          </button>
        </div>
      </div>

      {/* Expandable Apple Grouped Options */}
      {showOptions && (
        <div className="animate-drawer-drop divide-y divide-[var(--separator-inset)] border-t border-[var(--separator-inset)] bg-[var(--bg-surface-secondary)] px-4 sm:px-5">
          <div className="flex items-center justify-between py-2.5 text-[14px]">
            <span className="text-[var(--ink)]">エージェント</span>
            <select
              value={effectiveAgent}
              onChange={(e) => setAgent(e.target.value)}
              className="rounded-lg bg-transparent py-1 pr-1 text-right text-[14px] font-medium text-[var(--accent)] focus:outline-none"
            >
              {agentOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between py-2.5 text-[14px]">
            <span className="text-[var(--ink)]">最大改善ループ</span>
            <select
              value={effectiveMaxIter}
              onChange={(e) => setMaxIterations(Number(e.target.value))}
              className="tabular-nums rounded-lg bg-transparent py-1 pr-1 text-right text-[14px] font-medium text-[var(--accent)] focus:outline-none"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}回
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between py-2.5 text-[14px]">
            <span className="text-[var(--ink)]">追加後に自動で開始</span>
            <AppleSwitch
              checked={autoWatch}
              onChange={setAutoWatch}
              ariaLabel="追加後に自動で開始"
            />
          </div>
        </div>
      )}
    </div>
  );
}
