import React, { useEffect, useState } from 'react';
import {
  Brain,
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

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
        setModelError('応答はありましたがロード済みモデルが0件です');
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
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="animate-sheet-in flex h-full w-full max-w-[520px] flex-col border-l border-[var(--border)] bg-[var(--bg-ground)]"
        role="dialog"
        aria-label="設定"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--bg-surface)] px-5">
          <h2 className="text-[16px] font-semibold text-[var(--ink)]">設定</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
            aria-label="設定を閉じる"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* Local LLM */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink)]">
              <Cpu className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.75} />
              <span>ローカルLLM（仕様策定・自動判定・仕様チェック）</span>
            </div>

            <div className="space-y-3.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-2)]">
                  OpenAI互換 API エンドポイント
                </label>
                <input
                  type="text"
                  value={draft.llmBaseUrl}
                  onChange={(e) => update('llmBaseUrl', e.target.value)}
                  placeholder="http://127.0.0.1:1234/v1"
                  className="font-mono-data h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    {
                      label: 'ninfer-inkling (intel:8083)',
                      url: 'http://127.0.0.1:8083/v1',
                      node: 'server' as const,
                      model: 'inkling-2-mini',
                    },
                    {
                      label: 'ninfer-27b (intel:8083)',
                      url: 'http://127.0.0.1:8083/v1',
                      node: 'server' as const,
                      model: 'qwen3.8-27b',
                    },
                    {
                      label: 'LM Studio (1234)',
                      url: 'http://127.0.0.1:1234/v1',
                      node: 'runner' as const,
                      model: '',
                    },
                    {
                      label: 'Ollama (11434)',
                      url: 'http://127.0.0.1:11434/v1',
                      node: 'runner' as const,
                      model: '',
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        update('llmBaseUrl', preset.url);
                        update('llmExecutionNode', preset.node);
                        if (preset.model !== undefined) {
                          update('llmModel', preset.model);
                        }
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-2)] hover:border-[var(--border-strong)] hover:text-[var(--ink)]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-2)]">
                  接続元ノード
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'runner', title: 'TUF01 Runner 経由', desc: 'TUF01のLM StudioやLAN先へ接続' },
                      { id: 'server', title: 'intel-server Hub 経由', desc: 'サーバー側ローカルLLMへ接続' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => update('llmExecutionNode', opt.id)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        draft.llmExecutionNode === opt.id
                          ? 'border-[var(--ink)] bg-[var(--bg-subtle)]'
                          : 'border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold text-[var(--ink)]">{opt.title}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[var(--ink-2)]">
                    モデル名（空欄なら自動選択）
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleFetchModels()}
                    disabled={loadingModels}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--live)] hover:underline disabled:opacity-50"
                  >
                    {loadingModels ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    モデル一覧を取得
                  </button>
                </div>

                <input
                  type="text"
                  value={draft.llmModel}
                  onChange={(e) => update('llmModel', e.target.value)}
                  placeholder="例: qwen/qwen3.6-35b-a3b / google/gemma-4-26b-a4b-qat"
                  className="font-mono-data h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none"
                />

                {models.length > 0 && (
                  <select
                    value={draft.llmModel}
                    onChange={(e) => update('llmModel', e.target.value)}
                    className="font-mono-data mt-2 h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[12.5px] text-[var(--ink)]"
                  >
                    <option value="">（取得したモデルから選択）</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                )}

                {modelError && <p className="mt-1.5 text-[12px] text-[var(--danger)]">{modelError}</p>}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    API Key（任意）
                  </label>
                  <input
                    type="password"
                    value={draft.llmApiKey}
                    onChange={(e) => update('llmApiKey', e.target.value)}
                    placeholder="不要なら空欄"
                    className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    Temperature
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="1.2"
                    value={draft.llmTemperature}
                    onChange={(e) => update('llmTemperature', Number(e.target.value))}
                    className="tabular-nums h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink-2)]">
                <input
                  type="checkbox"
                  checked={draft.autoStartLmStudio}
                  onChange={(e) => update('autoStartLmStudio', e.target.checked)}
                  className="h-4 w-4 accent-[var(--ink)]"
                />
                <span>TUF01で LM Studio 停止中なら自動起動を試みる</span>
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => void handleTestLlm()}
                  disabled={testing}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3.5 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  ローカルLLM疎通テスト
                </button>

                {testResult && (
                  <div
                    className="mt-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px]"
                    style={{
                      backgroundColor: testResult.ok ? 'var(--done-bg)' : 'var(--danger-bg)',
                      borderColor: testResult.ok ? 'var(--done-border)' : 'var(--danger-border)',
                      color: testResult.ok ? 'var(--done)' : 'var(--danger)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {testResult.ok ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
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

          {/* Mem0 Memory Engine */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink)]">
              <Brain className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.75} />
              <span>Mem0 長期メモリ</span>
            </div>

            <div className="space-y-3.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <label className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={draft.mem0Enabled}
                  onChange={(e) => update('mem0Enabled', e.target.checked)}
                  className="h-4 w-4 accent-[var(--ink)]"
                />
                <span>ローカルLLMで Mem0 の記憶（自動学習・関連記憶の参照）を使う</span>
              </label>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-2)]">
                  Mem0 エンドポイント URL
                </label>
                <input
                  type="text"
                  value={draft.mem0BaseUrl}
                  onChange={(e) => update('mem0BaseUrl', e.target.value)}
                  placeholder="http://127.0.0.1:3771"
                  className="font-mono-data h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                />
                <p className="mt-1 text-[11.5px] text-[var(--ink-3)]">
                  既定は intel-server-LZ 上のセルフホスト Mem0 OSS（<code className="font-mono-data">http://127.0.0.1:3771</code>）です。
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    User ID
                  </label>
                  <input
                    type="text"
                    value={draft.mem0UserId}
                    onChange={(e) => update('mem0UserId', e.target.value)}
                    placeholder="default"
                    className="font-mono-data h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    参照する記憶数（上限）
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={draft.mem0MaxResults}
                    onChange={(e) => update('mem0MaxResults', Number(e.target.value))}
                    className="tabular-nums h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                  Mem0 API Key（セルフホスト時は空欄でOK / Cloud 利用時のみ入力）
                </label>
                <input
                  type="password"
                  value={draft.mem0ApiKey}
                  onChange={(e) => update('mem0ApiKey', e.target.value)}
                  placeholder="セルフホスト時は不要"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                />
              </div>

              <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                <div className="text-[12px] font-semibold text-[var(--ink)]">
                  自律蒸留・自動改善案・選択肢の自動選択
                </div>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.autoDistillEnabled}
                    onChange={(e) => update('autoDistillEnabled', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>Orca / Antigravity の対話を定期的に Mem0 へ自動蒸留する</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.autoProposeEnabled}
                    onChange={(e) => update('autoProposeEnabled', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>Mem0 の記憶から改善案を自動で生成する</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.proposeOnlyMajorIssues !== false}
                    onChange={(e) => update('proposeOnlyMajorIssues', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>大きなバグや不整合がある場合のみ提案する（問題がなければ何もしない）</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.autoSelectOptionsEnabled}
                    onChange={(e) => update('autoSelectOptionsEnabled', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>改善案および Orca 質問の選択肢を Mem0 で自動選択する</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.stopWhenCompleted !== false}
                    onChange={(e) => update('stopWhenCompleted', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>完了と判断したらそれ以上なにもしない（Orca への追加送信・要対応表示を停止）</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink-2)]">
                  <input
                    type="checkbox"
                    checked={draft.autoExecuteProposalsEnabled}
                    onChange={(e) => update('autoExecuteProposalsEnabled', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>自動選択した改善案をそのまま Orca へ自動投入する（オフ時はアプリでワンタップ実行）</span>
                </label>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <label className="text-[12px] font-medium text-[var(--ink-2)]">
                    自律サイクル間隔（分）
                  </label>
                  <input
                    type="number"
                    min="10"
                    max="1440"
                    value={draft.autoProposeIntervalMinutes}
                    onChange={(e) => update('autoProposeIntervalMinutes', Number(e.target.value))}
                    className="tabular-nums h-9 w-28 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Repo & Orca */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink)]">
              <FolderGit2 className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.75} />
              <span>リポジトリ・Orca・自動ループ</span>
            </div>

            <div className="space-y-3.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-[var(--ink-2)]">
                  TUF01 プロジェクト保存先親フォルダ
                </label>
                <input
                  type="text"
                  value={draft.projectsRootDir}
                  onChange={(e) => update('projectsRootDir', e.target.value)}
                  className="font-mono-data h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-[13px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={draft.githubAutoCreate}
                    onChange={(e) => update('githubAutoCreate', e.target.checked)}
                    className="h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>GitHubリポジトリを自動作成・初回push</span>
                </label>
                <select
                  value={draft.githubVisibility}
                  onChange={(e) => update('githubVisibility', e.target.value as 'private' | 'public')}
                  disabled={!draft.githubAutoCreate}
                  className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[12.5px] text-[var(--ink)]"
                >
                  <option value="private">Private</option>
                  <option value="public">Public</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    既定 Orca エージェント
                  </label>
                  <select
                    value={draft.defaultAgent}
                    onChange={(e) => update('defaultAgent', e.target.value)}
                    className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[13px] text-[var(--ink)]"
                  >
                    {agentOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    最大改善ループ回数
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={draft.defaultMaxIterations}
                    onChange={(e) => update('defaultMaxIterations', Number(e.target.value))}
                    className="tabular-nums h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    自動検知猶予 (秒)
                  </label>
                  <input
                    type="number"
                    min="2"
                    max="120"
                    value={draft.autoDetectDelaySeconds}
                    onChange={(e) => update('autoDetectDelaySeconds', Number(e.target.value))}
                    className="tabular-nums h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[var(--ink-2)]">
                    テスト上限 (秒)
                  </label>
                  <input
                    type="number"
                    min="15"
                    max="900"
                    value={draft.testTimeoutSeconds}
                    onChange={(e) => update('testTimeoutSeconds', Number(e.target.value))}
                    className="tabular-nums h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--ink)]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 border-t border-[var(--border)] pt-3 text-[13px] text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={draft.autoDetectEnabled}
                  onChange={(e) => update('autoDetectEnabled', e.target.checked)}
                  className="h-4 w-4 accent-[var(--ink)]"
                />
                <span>メモ追加・追記を自動で検知して振り分け・実行する</span>
              </label>
            </div>
          </section>

          {/* Runner Diagnostics */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink)]">
                <Server className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.75} />
                <span>TUF01 Runner 状態</span>
              </div>
              {runner.connected && (
                <button
                  type="button"
                  onClick={() => void handleRefreshRunner()}
                  disabled={refreshingRunner}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--live)] hover:underline"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingRunner ? 'animate-spin' : ''}`} />
                  再スキャン
                </button>
              )}
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 text-[13px]">
              <dl className="grid grid-cols-2 gap-y-2.5">
                <dt className="text-[var(--ink-3)]">接続状態</dt>
                <dd className="font-medium text-[var(--ink)]">
                  {runner.connected ? `オンライン (${runner.hostname})` : 'オフライン'}
                </dd>
                <dt className="text-[var(--ink-3)]">Orca Runtime</dt>
                <dd className="font-medium text-[var(--ink)]">
                  {runner.connected ? (runner.orcaReady ? '接続OK' : '未検出 / 停止中') : '—'}
                </dd>
                <dt className="text-[var(--ink-3)]">GitHub CLI (gh)</dt>
                <dd className="font-medium text-[var(--ink)]">
                  {runner.connected ? (runner.ghReady ? '認証済み' : '未認証') : '—'}
                </dd>
                <dt className="text-[var(--ink-3)]">検出エージェント</dt>
                <dd className="font-mono-data text-[12px] text-[var(--ink)]">
                  {runner.installedAgents.map((a) => a.id).join(', ') || '—'}
                </dd>
              </dl>
            </div>
          </section>
        </form>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg-surface)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-xl px-4 text-[13.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSave(e)}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-5 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            設定を保存
          </button>
        </div>
      </div>
    </div>
  );
}
