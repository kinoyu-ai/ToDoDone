import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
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
import { AppleSwitch } from './AppleSwitch';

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
        setModelError('ロード済みモデルが0件でした');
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
      className="fixed inset-0 z-50 flex justify-end sm:p-3"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="apple-sheet animate-sheet-in flex h-full w-full max-w-[540px] flex-col overflow-hidden sm:rounded-[26px]"
        role="dialog"
        aria-label="設定"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Translucent Apple Settings Header */}
        <header className="liquid-glass-strong flex h-14 shrink-0 items-center justify-between border-b border-[var(--separator-inset)] px-5">
          <h2 className="text-[17px] font-semibold text-[var(--ink)]">設定</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink)] transition-colors hover:bg-[var(--bg-pressed)]"
            aria-label="設定を閉じる"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </header>

        <form onSubmit={handleSave} className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* 1. Local LLM */}
          <section className="space-y-2">
            <h3 className="px-2 text-[13px] font-medium text-[var(--ink-2)]">ローカル LLM</h3>

            <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden">
              {/* Presets */}
              <div className="flex flex-wrap gap-1.5 px-4 py-3">
                {[
                  {
                    label: 'ninfer-inkling',
                    url: 'http://127.0.0.1:8083/v1',
                    node: 'server' as const,
                    model: 'inkling-2-mini',
                  },
                  {
                    label: 'ninfer-27b',
                    url: 'http://127.0.0.1:8083/v1',
                    node: 'server' as const,
                    model: 'qwen3.8-27b',
                  },
                  {
                    label: 'LM Studio',
                    url: 'http://127.0.0.1:1234/v1',
                    node: 'runner' as const,
                    model: '',
                  },
                  {
                    label: 'Ollama',
                    url: 'http://127.0.0.1:11434/v1',
                    node: 'runner' as const,
                    model: '',
                  },
                ].map((preset) => {
                  const active =
                    draft.llmBaseUrl === preset.url &&
                    draft.llmModel === preset.model &&
                    draft.llmExecutionNode === preset.node;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        update('llmBaseUrl', preset.url);
                        update('llmExecutionNode', preset.node);
                        update('llmModel', preset.model);
                      }}
                      className="rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors"
                      style={
                        active
                          ? { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }
                          : { backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-2)' }
                      }
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* Execution Node Segmented Control */}
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">実行ノード</span>
                <div className="inline-flex rounded-full bg-[var(--bg-subtle)] p-0.5 text-[12.5px] font-medium">
                  {(
                    [
                      { id: 'server', label: 'intel-server' },
                      { id: 'runner', label: 'TUF01' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => update('llmExecutionNode', opt.id)}
                      className={`rounded-full px-3 py-1 transition-all ${
                        draft.llmExecutionNode === opt.id
                          ? 'liquid-lens text-[var(--ink)]'
                          : 'text-[var(--ink-2)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">API URL</label>
                <input
                  type="text"
                  value={draft.llmBaseUrl}
                  onChange={(e) => update('llmBaseUrl', e.target.value)}
                  placeholder="http://127.0.0.1:8083/v1"
                  className="font-mono-data min-w-0 flex-1 bg-transparent text-right text-[13px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <label className="shrink-0 text-[14.5px] text-[var(--ink)]">モデル名</label>
                  <input
                    type="text"
                    value={draft.llmModel}
                    onChange={(e) => update('llmModel', e.target.value)}
                    placeholder="自動選択"
                    className="font-mono-data min-w-0 flex-1 bg-transparent text-right text-[13px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                  />
                </div>
                {models.length > 0 && (
                  <select
                    value={draft.llmModel}
                    onChange={(e) => update('llmModel', e.target.value)}
                    className="font-mono-data mt-2 h-9 w-full rounded-xl bg-[var(--bg-surface-secondary)] px-3 text-[12.5px] text-[var(--ink)]"
                  >
                    <option value="">取得したモデルから選択</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                )}
                {modelError && (
                  <p className="mt-1.5 text-[12px]" style={{ color: 'var(--danger)' }}>
                    {modelError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">API Key</label>
                <input
                  type="password"
                  value={draft.llmApiKey}
                  onChange={(e) => update('llmApiKey', e.target.value)}
                  placeholder="任意"
                  className="min-w-0 flex-1 bg-transparent text-right text-[13.5px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">Temperature</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="1.2"
                  value={draft.llmTemperature}
                  onChange={(e) => update('llmTemperature', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">LM Studio を自動起動</span>
                <AppleSwitch
                  checked={draft.autoStartLmStudio}
                  onChange={(v) => update('autoStartLmStudio', v)}
                  ariaLabel="LM Studio を自動起動"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <button
                  type="button"
                  onClick={() => void handleFetchModels()}
                  disabled={loadingModels}
                  className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--accent)] hover:opacity-80 disabled:opacity-45"
                >
                  {loadingModels && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>モデル一覧を取得</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestLlm()}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--accent)] hover:opacity-80 disabled:opacity-45"
                >
                  {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>接続テスト</span>
                </button>
              </div>

              {testResult && (
                <div className="px-4 py-3 text-[13px]">
                  <div
                    className="flex items-center gap-1.5 font-medium"
                    style={{ color: testResult.ok ? 'var(--done)' : 'var(--danger)' }}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                    <span>
                      {testResult.ok
                        ? `接続OK（${testResult.model} · ${testResult.latencyMs}ms）`
                        : '接続失敗'}
                    </span>
                  </div>
                  <p className="mt-1 break-all text-[12.5px] text-[var(--ink-2)]">
                    {testResult.ok ? testResult.replyPreview : testResult.error}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* 2. Mem0 Long-Term Memory & Autonomy */}
          <section className="space-y-2">
            <h3 className="px-2 text-[13px] font-medium text-[var(--ink-2)]">
              Mem0 メモリと自律判断
            </h3>

            <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">Mem0 メモリを使用</span>
                <AppleSwitch
                  checked={draft.mem0Enabled}
                  onChange={(v) => update('mem0Enabled', v)}
                  ariaLabel="Mem0 メモリを使用"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">Mem0 URL</label>
                <input
                  type="text"
                  value={draft.mem0BaseUrl}
                  onChange={(e) => update('mem0BaseUrl', e.target.value)}
                  placeholder="http://127.0.0.1:3771"
                  className="font-mono-data min-w-0 flex-1 bg-transparent text-right text-[13px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">User ID</label>
                <input
                  type="text"
                  value={draft.mem0UserId}
                  onChange={(e) => update('mem0UserId', e.target.value)}
                  className="font-mono-data min-w-0 flex-1 bg-transparent text-right text-[13px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">参照記憶数（上限）</label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={draft.mem0MaxResults}
                  onChange={(e) => update('mem0MaxResults', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="shrink-0 text-[14.5px] text-[var(--ink)]">Mem0 API Key</label>
                <input
                  type="password"
                  value={draft.mem0ApiKey}
                  onChange={(e) => update('mem0ApiKey', e.target.value)}
                  placeholder="セルフホスト時は空欄"
                  className="min-w-0 flex-1 bg-transparent text-right text-[13.5px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">対話を自動で蒸留</span>
                <AppleSwitch
                  checked={draft.autoDistillEnabled}
                  onChange={(v) => update('autoDistillEnabled', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">改善案を自動生成</span>
                <AppleSwitch
                  checked={draft.autoProposeEnabled}
                  onChange={(v) => update('autoProposeEnabled', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-[14.5px] text-[var(--ink)]">重大な不具合のみ提案</div>
                  <div className="text-[12px] text-[var(--ink-3)]">問題がなければ何もしない</div>
                </div>
                <AppleSwitch
                  checked={draft.proposeOnlyMajorIssues !== false}
                  onChange={(v) => update('proposeOnlyMajorIssues', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">選択肢を Mem0 で自動選択</span>
                <AppleSwitch
                  checked={draft.autoSelectOptionsEnabled}
                  onChange={(v) => update('autoSelectOptionsEnabled', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">完了判断時は追加対応しない</span>
                <AppleSwitch
                  checked={draft.stopWhenCompleted !== false}
                  onChange={(v) => update('stopWhenCompleted', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">改善案を Orca へ自動投入</span>
                <AppleSwitch
                  checked={draft.autoExecuteProposalsEnabled}
                  onChange={(v) => update('autoExecuteProposalsEnabled', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="text-[14.5px] text-[var(--ink)]">自律サイクル間隔（分）</label>
                <input
                  type="number"
                  min="10"
                  max="1440"
                  value={draft.autoProposeIntervalMinutes}
                  onChange={(e) => update('autoProposeIntervalMinutes', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* 3. Repository & Orca */}
          <section className="space-y-2">
            <h3 className="px-2 text-[13px] font-medium text-[var(--ink-2)]">
              リポジトリと自動実行
            </h3>

            <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">メモの自動検知</span>
                <AppleSwitch
                  checked={draft.autoDetectEnabled}
                  onChange={(v) => update('autoDetectEnabled', v)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="text-[14.5px] text-[var(--ink)]">保存親フォルダ</label>
                <input
                  type="text"
                  value={draft.projectsRootDir}
                  onChange={(e) => update('projectsRootDir', e.target.value)}
                  className="font-mono-data min-w-0 flex-1 bg-transparent text-right text-[13px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">GitHub を自動作成</span>
                <AppleSwitch
                  checked={draft.githubAutoCreate}
                  onChange={(v) => update('githubAutoCreate', v)}
                />
              </div>

              {draft.githubAutoCreate && (
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="text-[14.5px] text-[var(--ink)]">リポジトリ公開範囲</span>
                  <select
                    value={draft.githubVisibility}
                    onChange={(e) =>
                      update('githubVisibility', e.target.value as 'private' | 'public')
                    }
                    className="bg-transparent text-right text-[14px] font-medium text-[var(--accent)] focus:outline-none"
                  >
                    <option value="private">Private</option>
                    <option value="public">Public</option>
                  </select>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[14.5px] text-[var(--ink)]">既定エージェント</span>
                <select
                  value={draft.defaultAgent}
                  onChange={(e) => update('defaultAgent', e.target.value)}
                  className="bg-transparent text-right text-[14px] font-medium text-[var(--accent)] focus:outline-none"
                >
                  {agentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="text-[14.5px] text-[var(--ink)]">最大改善ループ回数</label>
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={draft.defaultMaxIterations}
                  onChange={(e) => update('defaultMaxIterations', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="text-[14.5px] text-[var(--ink)]">自動検知猶予（秒）</label>
                <input
                  type="number"
                  min="2"
                  max="120"
                  value={draft.autoDetectDelaySeconds}
                  onChange={(e) => update('autoDetectDelaySeconds', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="text-[14.5px] text-[var(--ink)]">テスト上限（秒）</label>
                <input
                  type="number"
                  min="15"
                  max="900"
                  value={draft.testTimeoutSeconds}
                  onChange={(e) => update('testTimeoutSeconds', Number(e.target.value))}
                  className="tabular-nums w-20 bg-transparent text-right text-[14px] text-[var(--ink-2)] focus:text-[var(--ink)] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* 4. Runner Status */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-2">
              <h3 className="text-[13px] font-medium text-[var(--ink-2)]">TUF01 Runner</h3>
              {runner.connected && (
                <button
                  type="button"
                  onClick={() => void handleRefreshRunner()}
                  disabled={refreshingRunner}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent)] hover:opacity-80"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingRunner ? 'animate-spin' : ''}`} />
                  <span>再スキャン</span>
                </button>
              )}
            </div>

            <div className="apple-group divide-y divide-[var(--separator-inset)] overflow-hidden text-[14px]">
              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-[var(--ink)]">接続状態</span>
                <span
                  className="font-medium"
                  style={{ color: runner.connected ? 'var(--done)' : 'var(--ink-3)' }}
                >
                  {runner.connected ? `オンライン（${runner.hostname}）` : 'オフライン'}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-[var(--ink)]">Orca Runtime</span>
                <span className="text-[var(--ink-2)]">
                  {runner.connected ? (runner.orcaReady ? '接続OK' : '停止中') : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-[var(--ink)]">GitHub CLI</span>
                <span className="text-[var(--ink-2)]">
                  {runner.connected ? (runner.ghReady ? '認証済' : '未認証') : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="shrink-0 text-[var(--ink)]">検出エージェント</span>
                <span className="font-mono-data truncate text-[12.5px] text-[var(--ink-2)]">
                  {runner.installedAgents.map((a) => a.id).join(', ') || '—'}
                </span>
              </div>
            </div>
          </section>
        </form>

        {/* Liquid Glass Footer Bar */}
        <div className="liquid-glass-strong flex items-center justify-end gap-2.5 border-t border-[var(--separator-inset)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-full px-4 text-[14px] font-medium text-[var(--ink-2)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSave(e)}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-[14px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>保存</span>
          </button>
        </div>
      </div>
    </div>
  );
}
