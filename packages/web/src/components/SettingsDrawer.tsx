import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  FolderGit2,
  Loader2,
  RefreshCw,
  Server,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  LlmModelInfo,
  LlmTestResult,
  RunnerStatus,
} from '@tododone/shared';
import { api } from '../api';

interface SettingsDrawerProps {
  open: boolean;
  settings: AppSettings;
  runner: RunnerStatus;
  onClose: () => void;
  onSaved: (settings: AppSettings) => void;
}

export function SettingsDrawer({
  open,
  settings,
  runner,
  onClose,
  onSaved,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [models, setModels] = useState<LlmModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshingRunner, setRefreshingRunner] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setTestResult(null);
      setModelError(null);
    }
  }, [open, settings]);

  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setModelError(null);
    try {
      const res = await api.fetchLlmModels(draft);
      setModels(res.models);
      if (res.models.length === 0) {
        setModelError('応答はありましたがロード済みモデルが0件です。');
      }
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestLlm = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlm(draft);
      setTestResult(res.result);
    } catch (err) {
      setTestResult({
        ok: false,
        node: draft.llmExecutionNode,
        baseUrl: draft.llmBaseUrl,
        model: draft.llmModel || '(auto)',
        latencyMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateSettings(draft);
      onSaved(res.settings);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshRunner = async () => {
    setRefreshingRunner(true);
    try {
      await api.refreshRunner();
    } finally {
      setRefreshingRunner(false);
    }
  };

  const agentOptions =
    runner.installedAgents.length > 0
      ? runner.installedAgents
      : [
          { id: 'antigravity', label: 'Antigravity', isDefault: true },
          { id: 'claude', label: 'Claude' },
          { id: 'codex', label: 'Codex' },
        ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]">
      <div
        className="flex h-full w-full max-w-[500px] flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-2xl"
        role="dialog"
        aria-label="システム設定"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4">
          <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">設定</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* Local LLM Section */}
          <section className="space-y-3.5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              <Cpu className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <span>ローカルLLM（仕様策定・仕様ベース評価）</span>
            </div>

            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                  OpenAI互換 API エンドポイント
                </label>
                <input
                  type="text"
                  value={draft.llmBaseUrl}
                  onChange={(e) => update('llmBaseUrl', e.target.value)}
                  placeholder="http://127.0.0.1:1234/v1"
                  className="font-mono-data w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[
                    { label: 'LM Studio (1234)', url: 'http://127.0.0.1:1234/v1', node: 'runner' as const },
                    { label: 'Ollama (11434)', url: 'http://127.0.0.1:11434/v1', node: 'runner' as const },
                    { label: 'intel-server Ollama', url: 'http://127.0.0.1:11434/v1', node: 'server' as const },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        update('llmBaseUrl', preset.url);
                        update('llmExecutionNode', preset.node);
                      }}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                  LLM 接続元ノード
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        id: 'runner',
                        title: 'TUF01 Runner 経由',
                        desc: 'TUF01のLM StudioやLAN先へ接続',
                      },
                      {
                        id: 'server',
                        title: 'intel-server Hub 経由',
                        desc: 'サーバー側ローカルLLMへ接続',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => update('llmExecutionNode', opt.id)}
                      className={`rounded-md border px-3 py-2 text-left transition-colors ${
                        draft.llmExecutionNode === opt.id
                          ? 'border-[var(--accent)] bg-[var(--accent-tint)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{opt.title}</div>
                      <div className="text-[11px] text-[var(--ink-secondary)]">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
                    モデル名（空欄なら自動選択）
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleFetchModels()}
                    disabled={loadingModels}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                  >
                    {loadingModels ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    モデル一覧を取得
                  </button>
                </div>

                <input
                  type="text"
                  value={draft.llmModel}
                  onChange={(e) => update('llmModel', e.target.value)}
                  placeholder="例: qwen/qwen3.6-35b-a3b / google/gemma-4-26b-a4b-qat"
                  className="font-mono-data w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
                />

                {models.length > 0 && (
                  <select
                    value={draft.llmModel}
                    onChange={(e) => update('llmModel', e.target.value)}
                    className="font-mono-data mt-2 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12.5px] text-[var(--ink-primary)]"
                  >
                    <option value="">（取得したモデルから選択…）</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                )}

                {modelError && (
                  <p className="mt-1.5 text-[12px] text-[var(--error)]">{modelError}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    API Key（任意）
                  </label>
                  <input
                    type="password"
                    value={draft.llmApiKey}
                    onChange={(e) => update('llmApiKey', e.target.value)}
                    placeholder="不要なら空欄"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px] text-[var(--ink-primary)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    Temperature
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="1.2"
                    value={draft.llmTemperature}
                    onChange={(e) => update('llmTemperature', Number(e.target.value))}
                    className="tabular-nums w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px] text-[var(--ink-primary)]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  checked={draft.autoStartLmStudio}
                  onChange={(e) => update('autoStartLmStudio', e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>TUF01で LM Studio サーバーが停止中なら自動起動（lms server start）を試みる</span>
              </label>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void handleTestLlm()}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  ローカルLLM疎通テスト
                </button>

                {testResult && (
                  <div
                    className={`mt-2.5 rounded-md border px-3 py-2 text-[12px] ${
                      testResult.ok
                        ? 'border-[#b9e1cc] bg-[var(--done-tint)] text-[var(--done)]'
                        : 'border-[#f3c6c3] bg-[var(--error-tint)] text-[var(--error)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {testResult.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {testResult.ok
                          ? `接続OK (${testResult.model} / ${testResult.latencyMs}ms)`
                          : '接続失敗'}
                      </span>
                    </div>
                    <p className="mt-1 break-all">
                      {testResult.ok ? testResult.replyPreview : testResult.error}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Repo & Orca Section */}
          <section className="space-y-3.5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              <FolderGit2 className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <span>リポジトリ・Orca・自動ループ設定</span>
            </div>

            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                  TUF01 プロジェクト保存先親フォルダ
                </label>
                <input
                  type="text"
                  value={draft.projectsRootDir}
                  onChange={(e) => update('projectsRootDir', e.target.value)}
                  className="font-mono-data w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--ink-primary)]"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-primary)]">
                  <input
                    type="checkbox"
                    checked={draft.githubAutoCreate}
                    onChange={(e) => update('githubAutoCreate', e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>GitHubリポジトリを自動作成・初回push（gh CLI）</span>
                </label>
                <select
                  value={draft.githubVisibility}
                  onChange={(e) => update('githubVisibility', e.target.value as 'private' | 'public')}
                  disabled={!draft.githubAutoCreate}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px]"
                >
                  <option value="private">Private</option>
                  <option value="public">Public</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    デフォルト Orca エージェント
                  </label>
                  <select
                    value={draft.defaultAgent}
                    onChange={(e) => update('defaultAgent', e.target.value)}
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[13px]"
                  >
                    {agentOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    デフォルト最大ループ回数
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={draft.defaultMaxIterations}
                    onChange={(e) => update('defaultMaxIterations', Number(e.target.value))}
                    className="tabular-nums w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    エージェント待機上限 (分)
                  </label>
                  <input
                    type="number"
                    min="2"
                    max="180"
                    value={draft.agentTimeoutMinutes}
                    onChange={(e) => update('agentTimeoutMinutes', Number(e.target.value))}
                    className="tabular-nums w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]">
                    テスト実行上限 (秒)
                  </label>
                  <input
                    type="number"
                    min="15"
                    max="900"
                    value={draft.testTimeoutSeconds}
                    onChange={(e) => update('testTimeoutSeconds', Number(e.target.value))}
                    className="tabular-nums w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
                <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-primary)]">
                  <input
                    type="checkbox"
                    checked={draft.autoDetectEnabled}
                    onChange={(e) => update('autoDetectEnabled', e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>メモ追加・追記をローカルLLMが自動で検知してOrcaへ指示する</span>
                </label>
                <div className="flex shrink-0 items-center gap-1 text-[12px] text-[var(--ink-secondary)]">
                  <span>猶予</span>
                  <input
                    type="number"
                    min="2"
                    max="120"
                    value={draft.autoDetectDelaySeconds}
                    onChange={(e) => update('autoDetectDelaySeconds', Number(e.target.value))}
                    className="tabular-nums w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px]"
                  />
                  <span>秒</span>
                </div>
              </div>
            </div>
          </section>

          {/* Runner Diagnostics */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                <Server className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                <span>TUF01 Runner 状態</span>
              </div>
              {runner.connected && (
                <button
                  type="button"
                  onClick={() => void handleRefreshRunner()}
                  disabled={refreshingRunner}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingRunner ? 'animate-spin' : ''}`} />
                  再スキャン
                </button>
              )}
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-[12.5px]">
              <dl className="grid grid-cols-2 gap-y-2">
                <dt className="text-[var(--ink-secondary)]">接続状態</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {runner.connected ? `オンライン (${runner.hostname})` : 'オフライン'}
                </dd>
                <dt className="text-[var(--ink-secondary)]">Orca Runtime</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {runner.connected ? (runner.orcaReady ? '接続OK' : '未検出 / 停止中') : '—'}
                </dd>
                <dt className="text-[var(--ink-secondary)]">GitHub CLI (gh)</dt>
                <dd className="font-medium text-[var(--ink-primary)]">
                  {runner.connected ? (runner.ghReady ? '認証済み' : '未認証') : '—'}
                </dd>
                <dt className="text-[var(--ink-secondary)]">検出エージェント</dt>
                <dd className="font-mono-data text-[12px] text-[var(--ink-primary)]">
                  {runner.installedAgents.map((a) => a.id).join(', ') || '—'}
                </dd>
              </dl>
            </div>
          </section>
        </form>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3.5 py-2 text-[13px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSave(e)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            設定を保存
          </button>
        </div>
      </div>
    </div>
  );
}
