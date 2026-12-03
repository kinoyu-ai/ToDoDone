import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Send,
  Terminal,
  XCircle,
} from 'lucide-react';
import type { CommandExecutionResult, ExtractedCommand } from '@tododone/shared';
import { api } from '../api';

interface CommandRunnerBlockProps {
  sessionId: string;
  commands: ExtractedCommand[];
  runnerConnected: boolean;
  onSendResultToOrca?: (text: string) => Promise<void> | void;
  onToast: (text: string, kind?: 'info' | 'error') => void;
}

function formatResultForOrca(res: CommandExecutionResult): string {
  const output = [res.stdout?.trim(), res.stderr?.trim()].filter(Boolean).join('\n').slice(0, 2400);
  const statusLine = res.passed
    ? `成功 (終了コード 0 / ${(res.durationMs / 1000).toFixed(1)}秒)`
    : res.timedOut
      ? `タイムアウト (${(res.durationMs / 1000).toFixed(1)}秒)`
      : `失敗 (終了コード ${res.exitCode ?? 'unknown'} / ${(res.durationMs / 1000).toFixed(1)}秒)`;
  return [
    `回答内のコマンドをワンタッチ実行しました。`,
    `コマンド: \`${res.command}\``,
    `結果: ${statusLine}`,
    output ? `\`\`\`\n${output}\n\`\`\`` : '(出力なし)',
  ].join('\n');
}

export function CommandRunnerBlock({
  sessionId,
  commands,
  runnerConnected,
  onSendResultToOrca,
  onToast,
}: CommandRunnerBlockProps) {
  const [runningId, setRunningId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, CommandExecutionResult>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);

  if (!commands || commands.length === 0) return null;

  const handleRun = async (cmd: ExtractedCommand) => {
    if (runningId || !runnerConnected) return;
    if (cmd.dangerous) {
      const ok = window.confirm(
        `影響が大きい可能性のあるコマンドです。実行しますか？\n\n${cmd.command}`,
      );
      if (!ok) return;
    }
    setRunningId(cmd.id);
    try {
      const res = await api.runOrcaSessionCommand(sessionId, {
        command: cmd.command,
        shell: cmd.shell,
      });
      setResults((prev) => ({ ...prev, [cmd.id]: res.result }));
      setExpanded((prev) => ({ ...prev, [cmd.id]: true }));
      if (res.result.passed) {
        onToast(`コマンド実行成功 (${(res.result.durationMs / 1000).toFixed(1)}s)`);
      } else {
        onToast(
          `コマンド失敗 (終了コード: ${res.result.exitCode ?? 'timeout'})`,
          'error',
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRunningId(null);
    }
  };

  const handleSendOutput = async (cmd: ExtractedCommand, res: CommandExecutionResult) => {
    if (!onSendResultToOrca || sendingId) return;
    setSendingId(cmd.id);
    try {
      await onSendResultToOrca(formatResultForOrca(res));
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="mt-4 overflow-hidden rounded-2xl bg-[var(--bg-surface-secondary)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--separator-inset)] px-4 py-2.5 text-[12.5px] font-medium text-[var(--ink-2)]">
        <span className="inline-flex items-center gap-1.5">
          <Terminal className="h-3.5 w-3.5 text-[var(--ink-2)]" strokeWidth={1.9} />
          <span>コマンドを実行</span>
        </span>
        <span className="tabular-nums text-[var(--ink-3)]">{commands.length}件</span>
      </div>

      <div className="divide-y divide-[var(--separator-inset)]">
        {commands.map((cmd) => {
          const isRunning = runningId === cmd.id;
          const res = results[cmd.id];
          const isOpen = Boolean(expanded[cmd.id]);
          const combinedOut = res
            ? [res.stdout?.trim(), res.stderr?.trim()].filter(Boolean).join('\n')
            : '';

          return (
            <div key={cmd.id} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[var(--ink)]">
                    <span>{cmd.label}</span>
                    {cmd.dangerous && (
                      <span
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium"
                        style={{ color: 'var(--danger)' }}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        注意
                      </span>
                    )}
                    {res && (
                      <span
                        className="tabular-nums inline-flex items-center gap-1 text-[12px] font-medium"
                        style={{ color: res.passed ? 'var(--done)' : 'var(--danger)' }}
                      >
                        {res.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {res.passed
                          ? `成功 ${(res.durationMs / 1000).toFixed(1)}s`
                          : `失敗 (${res.timedOut ? 'timeout' : `exit ${res.exitCode}`})`}
                      </span>
                    )}
                  </div>
                  <code className="font-mono-data mt-1 block truncate text-[12px] text-[var(--ink-2)]">
                    {cmd.command}
                  </code>
                </div>

                <button
                  type="button"
                  disabled={Boolean(runningId) || !runnerConnected}
                  onClick={() => void handleRun(cmd)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[13px] font-medium text-[var(--accent-ink)] transition-opacity hover:opacity-90 active:scale-95 disabled:opacity-40"
                >
                  {isRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3 fill-current" />
                  )}
                  <span>{isRunning ? '実行中…' : '実行'}</span>
                </button>
              </div>

              {res && (
                <div className="mt-2.5 border-t border-[var(--separator-inset)] pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) => ({ ...prev, [cmd.id]: !prev[cmd.id] }))
                      }
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      <span>{combinedOut ? '出力を表示' : '出力なし'}</span>
                    </button>

                    {onSendResultToOrca && (
                      <button
                        type="button"
                        disabled={sendingId === cmd.id || !runnerConnected}
                        onClick={() => void handleSendOutput(cmd, res)}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent-tint)] px-3 text-[12px] font-medium text-[var(--accent)] transition-opacity hover:opacity-85 disabled:opacity-40"
                      >
                        {sendingId === cmd.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        <span>結果を送信</span>
                      </button>
                    )}
                  </div>

                  {isOpen && combinedOut && (
                    <pre
                      className="font-mono-data mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-xl p-3 text-[11.5px] leading-relaxed"
                      style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
                    >
                      {combinedOut}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
