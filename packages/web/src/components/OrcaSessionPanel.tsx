import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  FolderGit2,
  GitBranch,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  extractCommandsFromMessage,
  mergeExtractedCommands,
  type AutoDecisionRecord,
  type AutoTestResult,
  type InstalledAgentInfo,
  type OrcaAgentSummary,
  type OrcaProjectSummary,
  type OrcaSessionTranscript,
  type OrcaTranscriptEntry,
  type OrcaWorktreeSummary,
} from '@tododone/shared';
import { api } from '../api';
import { formatRelativeTime } from '../statusMeta';
import { CommandRunnerBlock } from './CommandRunnerBlock';
import { MarkdownView } from './MarkdownView';

interface OrcaSessionPanelProps {
  project?: OrcaProjectSummary | null;
  worktree?: OrcaWorktreeSummary | null;
  session?: OrcaAgentSummary | null;
  sessionId?: string | null;
  agents: InstalledAgentInfo[];
  defaultAgent: string;
  runnerConnected: boolean;
  autoDecisions?: AutoDecisionRecord[];
  embedded?: boolean;
  onClose?: () => void;
  onSelectSession?: (sessionId: string) => void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
  onRefreshOverview?: () => Promise<void>;
}

type GroupedBlock =
  | { kind: 'message'; key: string; role: string; text: string }
  | { kind: 'tools'; key: string; tools: Array<{ name: string; state: string }> };

function groupTranscriptEntries(entries: OrcaTranscriptEntry[]): GroupedBlock[] {
  const blocks: GroupedBlock[] = [];
  for (const entry of entries) {
    if (entry.kind === 'tool') {
      const prev = blocks[blocks.length - 1];
      const toolItem = { name: entry.toolName || 'tool', state: entry.toolState || 'completed' };
      if (prev && prev.kind === 'tools') {
        prev.tools.push(toolItem);
      } else {
        blocks.push({ kind: 'tools', key: `tools-${entry.index}`, tools: [toolItem] });
      }
      continue;
    }
    if (entry.kind === 'message' && entry.text && entry.text.trim()) {
      blocks.push({
        kind: 'message',
        key: `msg-${entry.index}`,
        role: entry.role || 'assistant',
        text: entry.text,
      });
    }
  }
  return blocks;
}

export function orcaStateTone(state: string): { label: string; code: string; tone: 'live' | 'alert' | 'done' } {
  switch (state) {
    case 'working':
      return { label: '稼働中', code: 'LIVE', tone: 'live' };
    case 'waiting':
      return { label: '回答待ち', code: 'ASK', tone: 'alert' };
    case 'blocked':
      return { label: '確認待ち', code: 'ASK', tone: 'alert' };
    default:
      return { label: '待機', code: 'DONE', tone: 'done' };
  }
}

export function OrcaSessionPanel({
  project,
  worktree,
  session,
  sessionId: explicitSessionId,
  agents,
  defaultAgent,
  runnerConnected,
  autoDecisions = [],
  embedded = false,
  onClose,
  onSelectSession,
  onToast,
  onRefreshOverview,
}: OrcaSessionPanelProps) {
  const activeSessionId = session?.orcaSessionId ?? explicitSessionId ?? null;
  const [transcript, setTranscript] = useState<OrcaSessionTranscript | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatAgent, setNewChatAgent] = useState(defaultAgent || 'antigravity');
  const [newChatPrompt, setNewChatPrompt] = useState('');
  const [launching, setLaunching] = useState(false);
  const [runningAutoTest, setRunningAutoTest] = useState(false);
  const [localAutoTest, setLocalAutoTest] = useState<AutoTestResult | null>(null);
  const [hoveredAutoKey, setHoveredAutoKey] = useState<string | null>(null);
  const [pinnedAutoKey, setPinnedAutoKey] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevEntryCountRef = useRef(0);

  useEffect(() => {
    if (!pinnedAutoKey) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-auto-popover-root="true"]')) return;
      setPinnedAutoKey(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedAutoKey(null);
        setHoveredAutoKey(null);
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pinnedAutoKey]);

  const fetchTranscript = useCallback(
    async (silent = false) => {
      if (!activeSessionId || !runnerConnected) return;
      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const res = await api.readOrcaSession(activeSessionId, 50);
        setTranscript(res.transcript);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [activeSessionId, runnerConnected],
  );

  useEffect(() => {
    setTranscript(null);
    setLoadError(null);
    setSendNotice(null);
    setShowNewChat(false);
    setHoveredAutoKey(null);
    setPinnedAutoKey(null);
    prevEntryCountRef.current = 0;
    if (activeSessionId && runnerConnected) {
      void fetchTranscript(false);
    }
  }, [activeSessionId, runnerConnected, fetchTranscript]);

  const currentState = transcript?.state ?? session?.state ?? 'done';
  useEffect(() => {
    if (!activeSessionId || !runnerConnected) return;
    const intervalMs = currentState === 'working' ? 4000 : 12000;
    const timer = setInterval(() => {
      void fetchTranscript(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [activeSessionId, runnerConnected, currentState, fetchTranscript]);

  const blocks = useMemo(
    () => groupTranscriptEntries(transcript?.entries ?? []),
    [transcript?.entries],
  );

  useEffect(() => {
    if (blocks.length > prevEntryCountRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: prevEntryCountRef.current === 0 ? 'auto' : 'smooth' });
      prevEntryCountRef.current = blocks.length;
    }
  }, [blocks.length]);

  const sendMessage = async (text: string) => {
    const message = text.trim();
    if (!message || !activeSessionId || sending) return;
    setSending(true);
    setSendNotice(null);
    try {
      const target = transcript?.replyTarget ?? session?.replyTarget ?? `orca_session_id:${activeSessionId}`;
      const res = await api.replyOrcaSession(activeSessionId, message, {
        target,
        subject: '回答',
        type: 'dispatch',
      });
      setReplyText('');
      if (res.result.warnings.length > 0) {
        setSendNotice(`送信済み（${res.result.warnings.join(' / ')}）`);
      } else {
        setSendNotice('Orcaへ送信しました');
      }
      onToast('回答を送信しました');
      setTimeout(() => {
        void fetchTranscript(true);
        void onRefreshOverview?.();
      }, 1000);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleLaunchNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetWorktreeId = worktree?.worktreeId ?? project?.worktrees[0]?.worktreeId;
    const prompt = newChatPrompt.trim();
    if (!targetWorktreeId || !prompt || launching) return;
    setLaunching(true);
    try {
      const res = await api.launchOrcaSession(targetWorktreeId, newChatAgent, prompt);
      setNewChatPrompt('');
      setShowNewChat(false);
      onToast(`新しい ${newChatAgent} セッションを起動しました`);
      await onRefreshOverview?.();
      if (res.launch.sessionId && onSelectSession) {
        onSelectSession(res.launch.sessionId);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLaunching(false);
    }
  };

  const agentOptions =
    agents.length > 0
      ? agents
      : [
          { id: 'antigravity', label: 'Antigravity', isDefault: true },
          { id: 'claude', label: 'Claude' },
          { id: 'codex', label: 'Codex' },
        ];

  const st = orcaStateTone(currentState);
  const canReply = transcript?.canReply ?? session?.canReply ?? Boolean(activeSessionId);
  const targetWorktree = worktree ?? project?.worktrees[0] ?? null;
  const extractedQuestion = transcript?.extractedQuestion ?? session?.extractedQuestion ?? null;

  // Project without active session -> start new chat
  if (!activeSessionId && project) {
    return (
      <div className="flex h-full flex-col bg-[var(--bg-ground)]">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderGit2 className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.75} />
              <h2 className="truncate text-[17px] font-semibold text-[var(--ink)]">{project.name}</h2>
            </div>
            <p className="font-mono-data mt-1 truncate text-[12px] text-[var(--ink-3)]">{project.path}</p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {targetWorktree ? (
            <form
              onSubmit={handleLaunchNewChat}
              className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[var(--ink)]">
                  新しいチャットを開始
                </span>
                <select
                  value={newChatAgent}
                  onChange={(e) => setNewChatAgent(e.target.value)}
                  className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[12.5px] text-[var(--ink)]"
                >
                  {agentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                value={newChatPrompt}
                onChange={(e) => setNewChatPrompt(e.target.value)}
                rows={4}
                placeholder={`${project.name} に対する要望や質問を入力`}
                className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!newChatPrompt.trim() || launching || !runnerConnected}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
                >
                  {launching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Orcaで開始
                </button>
              </div>
            </form>
          ) : (
            <p className="text-[13.5px] text-[var(--ink-2)]">ワークツリーが見つかりません</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-ground)]">
      {!embedded && (
        <header className="border-b border-[var(--border)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="font-mono-data inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11.5px] font-semibold"
                  style={
                    st.tone === 'alert'
                      ? { backgroundColor: 'var(--alert)', color: 'var(--alert-ink)' }
                      : st.tone === 'live'
                        ? { backgroundColor: 'var(--live-bg)', color: 'var(--live)' }
                        : { backgroundColor: 'var(--done-bg)', color: 'var(--done)' }
                  }
                >
                  {st.label}
                </span>
                <span className="font-mono-data text-[12px] text-[var(--ink-3)]">
                  {project?.name ?? transcript?.repo ?? session?.repo}
                </span>
                {(worktree?.branch || transcript?.workspace) && (
                  <span className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-3)]">
                    <GitBranch className="h-3 w-3" />
                    {worktree?.branch ?? transcript?.workspace}
                  </span>
                )}
              </div>

              <h2 className="mt-1.5 line-clamp-2 text-[16px] font-semibold leading-snug text-[var(--ink)]">
                {session?.title || transcript?.title || 'Orca セッション'}
              </h2>
              {session?.updatedAt ? (
                <p className="mt-0.5 text-[11.5px] text-[var(--ink-3)]">
                  更新 {formatRelativeTime(new Date(session.updatedAt).toISOString())}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {activeSessionId && (
                <button
                  type="button"
                  onClick={async () => {
                    if (runningAutoTest || !runnerConnected) return;
                    setRunningAutoTest(true);
                    try {
                      const res = await api.runOrcaSessionAutoTest(activeSessionId, true);
                      setLocalAutoTest(res.autoTest);
                      if (res.autoTest.status === 'passed') {
                        onToast('自動テストに合格しました');
                      } else if (res.autoTest.status === 'bug_found') {
                        onToast(
                          res.autoTest.reportedToOrca
                            ? 'バグを検出し、Orcaへ自動報告しました'
                            : '自動テストでバグを検出しました',
                          'error',
                        );
                      } else {
                        onToast(res.autoTest.judgmentReason || '自動テスト対象外です');
                      }
                      if (onRefreshOverview) void onRefreshOverview();
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : String(err), 'error');
                    } finally {
                      setRunningAutoTest(false);
                    }
                  }}
                  disabled={runningAutoTest || !runnerConnected}
                  title="自動テスト可能か判断して実行・バグ報告"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45"
                >
                  {runningAutoTest ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FlaskConical className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                  <span className="hidden sm:inline">自動テスト</span>
                </button>
              )}
              {targetWorktree && (
                <button
                  type="button"
                  onClick={() => setShowNewChat((v) => !v)}
                  title="新規チャット"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                >
                  <MessageSquarePlus className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchTranscript(false)}
                disabled={loading || !runnerConnected}
                title="最新化"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="閉じる"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-2)] hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>

          {(() => {
            const effectiveAutoTest = localAutoTest ?? transcript?.autoTest ?? session?.autoTest ?? null;
            if (!effectiveAutoTest) {
              return (
                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
                  <span className="font-semibold text-[var(--ink)]">自動テスト: 未実行</span>
                  <span className="ml-2">上の「自動テスト」ボタンから今すぐ実行できます。</span>
                </div>
              );
            }
            return (
              <div
                className="mt-3 rounded-xl border p-3 text-[12.5px]"
                style={
                  effectiveAutoTest.status === 'bug_found' || effectiveAutoTest.status === 'error'
                    ? { backgroundColor: 'var(--danger-bg)', borderColor: 'var(--danger-border)' }
                    : effectiveAutoTest.status === 'passed'
                      ? { backgroundColor: 'var(--done-bg)', borderColor: 'var(--done-border)' }
                      : { backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border)' }
                }
              >
                <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--ink)]">
                  {effectiveAutoTest.status === 'bug_found' || effectiveAutoTest.status === 'error' ? (
                    <AlertTriangle className="h-3.5 w-3.5" style={{ color: 'var(--danger)' }} />
                  ) : effectiveAutoTest.status === 'passed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--done)' }} />
                  ) : (
                    <FlaskConical className="h-3.5 w-3.5 text-[var(--ink-2)]" />
                  )}
                  <span>
                    {effectiveAutoTest.status === 'bug_found'
                      ? `自動テスト: バグ検出 (${effectiveAutoTest.bugs.length}件)`
                      : effectiveAutoTest.status === 'error'
                        ? '自動テスト: エラー'
                        : effectiveAutoTest.status === 'passed'
                          ? '自動テスト: 合格'
                          : effectiveAutoTest.status === 'running'
                            ? '自動テスト実行中...'
                            : effectiveAutoTest.status === 'judging'
                              ? '自動テスト構成を確認中...'
                              : '自動テスト: 対象外'}
                  </span>
                  {effectiveAutoTest.updatedAt && (
                    <span className="font-mono-data text-[11px] font-normal text-[var(--ink-3)]">
                      {new Date(effectiveAutoTest.updatedAt).toLocaleTimeString('ja-JP', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                  {effectiveAutoTest.reportedToOrca && (
                    <span className="font-mono-data rounded bg-[var(--ink)] px-1.5 py-0.5 text-[10.5px] text-[var(--bg-surface)]">
                      Orcaへ自動報告済
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[var(--ink-2)]">{effectiveAutoTest.summary}</p>
                {effectiveAutoTest.commandSummary.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {effectiveAutoTest.commandSummary.map((cmd, idx) => (
                      <span
                        key={idx}
                        className="font-mono-data rounded border border-[var(--border)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--ink-2)]"
                      >
                        {cmd}
                      </span>
                    ))}
                  </div>
                )}
                {effectiveAutoTest.bugs.length > 0 && (
                  <ul className="mt-1.5 space-y-1 border-t border-[var(--danger-border)] pt-1.5">
                    {effectiveAutoTest.bugs.map((b, idx) => (
                      <li key={idx}>
                        <span className="font-semibold text-[var(--ink)]">{b.title}: </span>
                        <span className="text-[var(--ink-2)]">{b.detail}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}

          {(() => {
            const lastAssistant = [...(transcript?.entries ?? [])]
              .reverse()
              .find((e) => e.kind === 'message' && e.role === 'assistant' && e.text)?.text;
            const cmds = mergeExtractedCommands(
              transcript?.commands ??
                transcript?.humanAction?.commands ??
                session?.commands ??
                session?.humanAction?.commands,
              extractCommandsFromMessage(lastAssistant ?? session?.lastAssistantMessage),
            );
            if (!activeSessionId || cmds.length === 0) return null;
            return (
              <CommandRunnerBlock
                sessionId={activeSessionId}
                commands={cmds}
                runnerConnected={runnerConnected}
                onSendResultToOrca={sendMessage}
                onToast={onToast}
              />
            );
          })()}

          {showNewChat && targetWorktree && (
            <form
              onSubmit={handleLaunchNewChat}
              className="mt-3 space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3"
            >
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[var(--ink)]">新しいチャットを開始</span>
                <select
                  value={newChatAgent}
                  onChange={(e) => setNewChatAgent(e.target.value)}
                  className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2 text-[12px] text-[var(--ink)]"
                >
                  {agentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                value={newChatPrompt}
                onChange={(e) => setNewChatPrompt(e.target.value)}
                rows={2}
                placeholder="新しく依頼したいこと・質問を入力"
                className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-[13.5px] text-[var(--ink)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewChat(false)}
                  className="rounded-lg px-3 py-1.5 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--bg-hover)]"
                >
                  閉じる
                </button>
                <button
                  type="submit"
                  disabled={!newChatPrompt.trim() || launching}
                  className="rounded-lg bg-[var(--btn-primary-bg)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--btn-primary-fg)] disabled:opacity-45"
                >
                  起動
                </button>
              </div>
            </form>
          )}
        </header>
      )}

      {/* Transcript */}
      <div className={`flex-1 overflow-y-auto ${embedded ? 'py-3' : 'p-5'} space-y-3`}>
        {!runnerConnected ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center text-[13.5px] text-[var(--ink-2)]">
            TUF01 Runner がオフラインのため会話を取得できません
          </div>
        ) : loading && !transcript ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-[var(--ink-2)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            会話を読み込み中…
          </div>
        ) : loadError ? (
          <div
            className="rounded-xl border p-3.5 text-[13px]"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger)',
            }}
          >
            {loadError}
          </div>
        ) : blocks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center text-[13.5px] text-[var(--ink-2)]">
            表示できる会話メッセージがありません
          </div>
        ) : (
          blocks.map((block, blockIdx) => {
            if (block.kind === 'tools') {
              const open = Boolean(expandedTools[block.key]);
              const running = block.tools.some((t) => t.state === 'running');
              const last = block.tools[block.tools.length - 1];
              return (
                <div
                  key={block.key}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] text-[var(--ink-2)]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedTools((prev) => ({ ...prev, [block.key]: !open }))}
                    className="flex w-full items-center gap-2 text-left"
                  >
                    {open ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    )}
                    {running ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--live)]" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    )}
                    <span className="tabular-nums">ツール操作 {block.tools.length}件</span>
                    <span className="font-mono-data truncate text-[11.5px] text-[var(--ink-3)]">
                      {last.name} ({last.state})
                    </span>
                  </button>
                  {open && (
                    <ul className="font-mono-data mt-1.5 space-y-0.5 pl-6 text-[11.5px] text-[var(--ink-3)]">
                      {block.tools.map((t, i) => (
                        <li key={i}>
                          {t.name} — {t.state}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            }

            if (block.role === 'system') {
              return (
                <div key={block.key} className="px-2 py-0.5 text-[11.5px] text-[var(--ink-3)]">
                  {block.text}
                </div>
              );
            }

            const isUser = block.role === 'user';
            const matchedDecision = isUser
              ? autoDecisions.find(
                  (d) =>
                    d.sessionId === activeSessionId &&
                    d.sentToOrca &&
                    d.selectedValue &&
                    block.text.includes(d.selectedValue.trim()),
                ) ?? null
              : null;
            const autoOpen = Boolean(
              matchedDecision && (hoveredAutoKey === block.key || pinnedAutoKey === block.key),
            );
            return (
              <div
                key={block.key}
                className={isUser ? 'flex items-start justify-end gap-2 pl-2' : 'mr-2'}
              >
                {isUser && matchedDecision && (
                  <div
                    data-auto-popover-root="true"
                    className="relative shrink-0 self-start pt-2.5"
                    onMouseEnter={() => setHoveredAutoKey(block.key)}
                    onMouseLeave={() =>
                      setHoveredAutoKey((prev) => (prev === block.key ? null : prev))
                    }
                  >
                    <button
                      type="button"
                      aria-label="自動選択の詳細を表示"
                      aria-expanded={autoOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPinnedAutoKey((prev) => (prev === block.key ? null : block.key));
                      }}
                      className={`font-mono-data inline-flex h-6 items-center rounded-md border px-1.5 text-[10px] font-bold tracking-[0.08em] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] ${
                        autoOpen
                          ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg-surface)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                      }`}
                    >
                      AUTO
                    </button>

                    {autoOpen && (
                      <div
                        role="tooltip"
                        className={`absolute left-0 z-30 w-72 max-w-[min(20rem,calc(100vw-3rem))] ${
                          blockIdx >= blocks.length - 2 && blocks.length > 1
                            ? 'bottom-full pb-1.5'
                            : 'top-full pt-1.5'
                        }`}
                      >
                        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-[12px] text-[var(--ink)] shadow-lg">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono-data rounded bg-[var(--ink)] px-1.5 py-0.5 text-[10px] font-bold tracking-[0.06em] text-[var(--bg-surface)]">
                                AUTO
                              </span>
                              <span className="font-mono-data text-[11px] font-semibold text-[var(--ink-2)]">
                                信頼度 {matchedDecision.confidence}%
                              </span>
                            </div>
                            <span className="text-[10.5px] text-[var(--ink-3)]">
                              {formatRelativeTime(matchedDecision.createdAt)}
                            </span>
                          </div>

                          {matchedDecision.selectedLabel && (
                            <div className="mt-2 font-semibold text-[var(--ink)]">
                              選択: {matchedDecision.selectedLabel}
                            </div>
                          )}

                          <p className="mt-1 leading-relaxed text-[var(--ink-2)]">
                            {matchedDecision.reason}
                          </p>

                          {matchedDecision.memoryBasis.length > 0 && (
                            <div className="mt-2 border-t border-[var(--border)] pt-2">
                              <div className="text-[10.5px] font-semibold text-[var(--ink-3)]">
                                根拠になった Mem0 記憶
                              </div>
                              <ul className="mt-1 space-y-1">
                                {matchedDecision.memoryBasis.map((m, i) => (
                                  <li
                                    key={i}
                                    className="rounded-md border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] leading-snug text-[var(--ink-2)]"
                                  >
                                    {m}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <article
                  className={`rounded-2xl border px-4 py-3 ${
                    isUser
                      ? 'min-w-0 flex-1 border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                      : 'border-[var(--border)] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--ink-3)]">
                    {isUser ? (
                      <>
                        <User className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>あなた</span>
                      </>
                    ) : (
                      <>
                        <Bot className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>{transcript?.agent ?? session?.agent ?? 'Agent'}</span>
                      </>
                    )}
                  </div>
                  <div className="text-[var(--ink)]">
                    <MarkdownView text={block.text} />
                  </div>
                </article>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Extracted tap choices + Reply bar */}
      {activeSessionId && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(replyText);
          }}
          className={`space-y-2.5 border-t border-[var(--border)] bg-[var(--bg-surface)] ${
            embedded ? 'pt-3' : 'p-4'
          }`}
        >
          {extractedQuestion && extractedQuestion.options.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {extractedQuestion.options.map((opt, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={sending || !runnerConnected || !canReply}
                  onClick={() => void sendMessage(opt.value)}
                  className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors disabled:opacity-45 ${
                    opt.recommended
                      ? 'border-[var(--alert-border)] bg-[var(--alert)] text-[var(--alert-ink)] hover:bg-[var(--alert-hover)]'
                      : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void sendMessage(replyText);
                }
              }}
              rows={2}
              disabled={sending || !runnerConnected || !canReply}
              placeholder={canReply ? '回答や追加の要望を入力（Ctrl+Enterで送信）' : '返信先ハンドルが未取得です'}
              className="flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--ink)] focus:bg-[var(--bg-surface)] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!replyText.trim() || sending || !runnerConnected || !canReply}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              送信
            </button>
          </div>
          {sendNotice && <p className="text-[12px] text-[var(--done)]">{sendNotice}</p>}
        </form>
      )}
    </div>
  );
}
