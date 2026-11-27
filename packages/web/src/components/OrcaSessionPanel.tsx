import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  User,
  Wrench,
} from 'lucide-react';
import type {
  InstalledAgentInfo,
  OrcaAgentSummary,
  OrcaProjectSummary,
  OrcaSessionTranscript,
  OrcaTranscriptEntry,
  OrcaWorktreeSummary,
} from '@tododone/shared';
import { api } from '../api';
import { formatRelativeTime } from '../statusMeta';

interface OrcaSessionPanelProps {
  project?: OrcaProjectSummary | null;
  worktree?: OrcaWorktreeSummary | null;
  session?: OrcaAgentSummary | null;
  sessionId?: string | null;
  agents: InstalledAgentInfo[];
  defaultAgent: string;
  runnerConnected: boolean;
  embedded?: boolean;
  onBackMobile?: () => void;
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

export function orcaStateBadge(state: string): { label: string; bg: string; fg: string; dot: string; active: boolean } {
  switch (state) {
    case 'working':
      return { label: '稼働中', bg: '#FBF0EB', fg: '#B84A27', dot: '#B84A27', active: true };
    case 'waiting':
      return { label: '回答待ち', bg: '#FEF6E7', fg: '#A15C07', dot: '#D97706', active: true };
    case 'blocked':
      return { label: '確認待ち', bg: '#FEF2F2', fg: '#B42318', dot: '#B42318', active: true };
    default:
      return { label: '完了 / 待機', bg: '#ECF7F1', fg: '#1B6B4A', dot: '#1B6B4A', active: false };
  }
}

const QUICK_REPLIES = [
  'はい、それで進めてください。',
  'おすすめ案でお願いします。',
  'もう少し詳しく教えてください。',
];

export function OrcaSessionPanel({
  project,
  worktree,
  session,
  sessionId: explicitSessionId,
  agents,
  defaultAgent,
  runnerConnected,
  embedded = false,
  onBackMobile,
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

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevEntryCountRef = useRef(0);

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
    prevEntryCountRef.current = 0;
    if (activeSessionId && runnerConnected) {
      void fetchTranscript(false);
    }
  }, [activeSessionId, runnerConnected, fetchTranscript]);

  // Auto-poll while session is working/waiting/blocked so answers & progress appear live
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

  const handleSendReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const message = replyText.trim();
    if (!message || !activeSessionId || sending) return;
    setSending(true);
    setSendNotice(null);
    try {
      const target = transcript?.replyTarget ?? session?.replyTarget ?? `orca_session_id:${activeSessionId}`;
      const res = await api.replyOrcaSession(activeSessionId, message, {
        target,
        subject: 'ToDoDoneからの回答・メッセージ',
        type: 'dispatch',
      });
      setReplyText('');
      if (res.result.warnings.length > 0) {
        setSendNotice(`送信済み（注意: ${res.result.warnings.join(' / ')}）`);
      } else {
        setSendNotice('Orcaエージェントへ送信しました。応答を待機しています…');
      }
      onToast('Orcaへ回答・メッセージを送信しました。');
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
      onToast(`新しい ${newChatAgent} セッションをOrcaで起動しました。`);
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

  const badge = orcaStateBadge(currentState);
  const canReply = transcript?.canReply ?? session?.canReply ?? Boolean(activeSessionId);
  const targetWorktree = worktree ?? project?.worktrees[0] ?? null;

  // Project overview (when a project has no session selected yet or user toggled new chat)
  if (!activeSessionId && project) {
    return (
      <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
        <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="max-w-[860px]">
            <div className="flex items-center gap-2">
              {onBackMobile && (
                <button
                  type="button"
                  onClick={onBackMobile}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] lg:hidden"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  一覧
                </button>
              )}
              <FolderGit2 className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <h1 className="text-[19px] font-semibold text-[var(--ink-primary)]">{project.name}</h1>
            </div>
            <p className="font-mono-data mt-1 text-[12px] text-[var(--ink-muted)]">{project.path}</p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="max-w-[860px] space-y-5">
            {targetWorktree ? (
              <form
                onSubmit={handleLaunchNewChat}
                className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                    このプロジェクトで新しいOrcaエージェントを開始
                  </h2>
                  <select
                    value={newChatAgent}
                    onChange={(e) => setNewChatAgent(e.target.value)}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[12px] font-medium"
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
                  placeholder={`${project.name} に対する依頼や質問を入力…`}
                  className="w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[14px] leading-relaxed text-[var(--ink-primary)] focus:border-[var(--accent)] focus:bg-white focus:outline-none"
                />

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!newChatPrompt.trim() || launching || !runnerConnected}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                  >
                    {launching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Orcaで開始する
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-8 text-center text-[13.5px] text-[var(--ink-secondary)]">
                このプロジェクトにアクティブなワークツリーが見つかりません。
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
      {!embedded && (
        <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="max-w-[860px]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {onBackMobile && (
                    <button
                      type="button"
                      onClick={onBackMobile}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] lg:hidden"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      一覧
                    </button>
                  )}

                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                    style={{ backgroundColor: badge.bg, color: badge.fg }}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${badge.active ? 'animate-status-dot' : ''}`}
                      style={{ backgroundColor: badge.dot }}
                    />
                    {badge.label}
                  </span>

                  <span className="font-mono-data rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11.5px] text-[var(--ink-secondary)]">
                    {transcript?.agent ?? session?.agent ?? 'agent'}
                  </span>

                  {(project?.name || transcript?.repo || session?.repo) && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--ink-secondary)]">
                      <FolderGit2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      {project?.name ?? transcript?.repo ?? session?.repo}
                    </span>
                  )}

                  {(worktree?.branch || transcript?.workspace || session?.workspace) && (
                    <span className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-muted)]">
                      <GitBranch className="h-3.5 w-3.5" strokeWidth={1.75} />
                      {worktree?.branch ?? transcript?.workspace ?? session?.workspace}
                    </span>
                  )}
                </div>

                <h1 className="mt-1.5 line-clamp-2 text-[18px] font-semibold leading-snug text-[var(--ink-primary)]">
                  {session?.title || transcript?.title || 'Orca セッション'}
                </h1>

                {session?.updatedAt ? (
                  <p className="mt-1 text-[11.5px] text-[var(--ink-muted)]">
                    最終更新 {formatRelativeTime(new Date(session.updatedAt).toISOString())}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {targetWorktree && (
                  <button
                    type="button"
                    onClick={() => setShowNewChat((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                    新規チャット
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void fetchTranscript(false)}
                  disabled={loading || !runnerConnected}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  更新
                </button>
              </div>
            </div>

            {/* Inline New Chat Drawer */}
            {showNewChat && targetWorktree && (
              <form
                onSubmit={handleLaunchNewChat}
                className="mt-3 space-y-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3"
              >
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {project?.name ?? session?.repo} で新しいチャットを開始
                  </span>
                  <select
                    value={newChatAgent}
                    onChange={(e) => setNewChatAgent(e.target.value)}
                    className="rounded border border-[var(--border-subtle)] bg-white px-2 py-0.5 text-[12px]"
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
                  placeholder="新しく依頼したいこと・質問を入力…"
                  className="w-full resize-none rounded border border-[var(--border-subtle)] bg-white px-3 py-2 text-[13px] focus:border-[var(--accent)] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewChat(false)}
                    className="rounded px-2.5 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                  >
                    閉じる
                  </button>
                  <button
                    type="submit"
                    disabled={!newChatPrompt.trim() || launching}
                    className="inline-flex items-center gap-1 rounded bg-[var(--accent)] px-3 py-1 text-[12px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {launching ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    起動
                  </button>
                </div>
              </form>
            )}
          </div>
        </header>
      )}

      {/* Attention Banner for waiting / blocked / questions */}
      {(currentState === 'blocked' || currentState === 'waiting' || session?.needsAttention) && (
        <div className="border-b border-[#f2d6a7] bg-[var(--warn-tint)] px-6 py-2.5 text-[12.5px] text-[var(--warn)]">
          <div className="flex max-w-[860px] items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              {currentState === 'blocked'
                ? 'エージェントが確認・入力待ち (blocked) です。下の回答欄から返答を送るか、選択肢・権限ダイアログが出ている場合はOrca画面で確認してください。'
                : currentState === 'waiting'
                  ? 'エージェントが回答を待っています。下の欄からそのまま回答を送信できます。'
                  : `${session?.attentionReason ?? '確認事項があります'}。最新メッセージを確認して下の欄から回答できます。`}
            </span>
          </div>
        </div>
      )}

      {/* Conversation Transcript */}
      <div className={`flex-1 overflow-y-auto ${embedded ? 'py-4' : 'px-6 py-5'}`}>
        <div className="max-w-[860px] space-y-3.5">
          {embedded && (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
                  style={{ backgroundColor: badge.bg, color: badge.fg }}
                >
                  {badge.label}
                </span>
                <span className="font-mono-data text-[11.5px] text-[var(--ink-muted)]">
                  {activeSessionId}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void fetchTranscript(false)}
                disabled={loading || !runnerConnected}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                会話を更新
              </button>
            </div>
          )}

          {!runnerConnected ? (
            <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-10 text-center text-[13.5px] text-[var(--ink-secondary)]">
              TUF01 Runner が未接続のため、Orcaセッションを読み込めません。
            </div>
          ) : loading && !transcript ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[13.5px] text-[var(--ink-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              会話履歴を読み込んでいます…
            </div>
          ) : loadError ? (
            <div className="rounded-md border border-[#f3c6c3] bg-[var(--error-tint)] px-4 py-3 text-[13px] text-[var(--error)]">
              {loadError}
            </div>
          ) : blocks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-10 text-center text-[13.5px] text-[var(--ink-secondary)]">
              まだ表示できる会話メッセージがありません。下の入力欄からメッセージを送れます。
            </div>
          ) : (
            blocks.map((block) => {
              if (block.kind === 'tools') {
                const open = Boolean(expandedTools[block.key]);
                const running = block.tools.some((t) => t.state === 'running');
                const last = block.tools[block.tools.length - 1];
                return (
                  <div
                    key={block.key}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/70 px-3 py-1.5 text-[12px] text-[var(--ink-secondary)]"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTools((prev) => ({ ...prev, [block.key]: !open }))}
                      className="flex w-full items-center gap-2 text-left"
                    >
                      {open ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                      )}
                      {running ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                      ) : (
                        <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
                      )}
                      <span className="tabular-nums">
                        ツール操作 {block.tools.length}件
                      </span>
                      <span className="font-mono-data truncate text-[11.5px] text-[var(--ink-muted)]">
                        最新: {last.name} ({last.state})
                      </span>
                    </button>
                    {open && (
                      <ul className="font-mono-data mt-1.5 space-y-0.5 pl-6 text-[11.5px] text-[var(--ink-muted)]">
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

              const isUser = block.role === 'user';
              const isSystem = block.role === 'system';

              if (isSystem) {
                return (
                  <div
                    key={block.key}
                    className="px-2 py-1 text-[11.5px] text-[var(--ink-muted)]"
                  >
                    {block.text}
                  </div>
                );
              }

              return (
                <article
                  key={block.key}
                  className={`rounded-lg border px-4 py-3 ${
                    isUser
                      ? 'ml-6 border-[#ecc8ba] bg-[var(--accent-tint)]/75'
                      : 'mr-2 border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--ink-secondary)]">
                    {isUser ? (
                      <>
                        <User className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} />
                        <span>あなた</span>
                      </>
                    ) : (
                      <>
                        <Bot className="h-3.5 w-3.5 text-[var(--ink-secondary)]" strokeWidth={2} />
                        <span>{transcript?.agent ?? session?.agent ?? 'Agent'}</span>
                      </>
                    )}
                  </div>
                  <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                    {block.text}
                  </div>
                </article>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Reply / Answer Composer */}
      {activeSessionId && (
        <form
          onSubmit={handleSendReply}
          className={`border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
            embedded ? 'pt-3' : 'px-6 py-3.5'
          }`}
        >
          <div className="max-w-[860px] space-y-2">
            {/* Quick one-tap answer chips (great for mobile/iPhone) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_REPLIES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={sending || !runnerConnected || !canReply}
                  onClick={() => setReplyText(preset)}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-[11.5px] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] disabled:opacity-45"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleSendReply();
                  }
                }}
                rows={2}
                disabled={sending || !runnerConnected || !canReply}
                placeholder={
                  canReply
                    ? '質問への回答や追加の指示を入力…（Ctrl+Enter で送信）'
                    : 'このセッションは現在スリープ中または返信先ハンドルが未取得です。'
                }
                className="flex-1 resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-[13.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent)] focus:bg-white focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!replyText.trim() || sending || !runnerConnected || !canReply}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                回答を送信
              </button>
            </div>

            {sendNotice && (
              <p className="text-[12px] text-[var(--done)]">{sendNotice}</p>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
