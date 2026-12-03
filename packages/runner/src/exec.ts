import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import type { CommandExecutionResult, CommandShellKind } from '@tododone/shared';

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
}

function buildSanitizedChildEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  // Never leak Orca session routing env vars into user/test child commands
  delete merged.ORCA_AGENT_SESSION_ID;
  delete merged.ORCA_SESSION_ID;
  delete merged.ORCA_TERMINAL_HANDLE;
  if (extra) {
    for (const [key, val] of Object.entries(extra)) {
      if (val === undefined) {
        delete merged[key];
      } else {
        merged[key] = val;
      }
    }
  }
  return merged;
}

export function runProcess(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<ExecResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 60_000;

  const mergedEnv: NodeJS.ProcessEnv = { ...process.env };
  if (options.env) {
    for (const [key, val] of Object.entries(options.env)) {
      if (val === undefined) {
        delete mergedEnv[key];
      } else {
        mergedEnv[key] = val;
      }
    }
  }

  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        cwd: options.cwd,
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: mergedEnv,
      },
      (err, stdout, stderr) => {
        const durationMs = Date.now() - started;
        if (!err) {
          resolve({
            exitCode: 0,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
            durationMs,
            timedOut: false,
          });
          return;
        }
        const killed = Boolean((err as NodeJS.ErrnoException & { killed?: boolean }).killed);
        const code = typeof (err as { code?: unknown }).code === 'number'
          ? (err as unknown as { code: number }).code
          : null;
        resolve({
          exitCode: code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') || err.message,
          durationMs,
          timedOut: killed,
        });
      },
    );
    child.stdin?.end();
  });
}

export function runShellCommand(
  commandLine: string,
  options: {
    cwd: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
  },
): Promise<ExecResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 120_000;

  return new Promise((resolve) => {
    const child = spawn(commandLine, {
      cwd: options.cwd,
      shell: true,
      windowsHide: true,
      env: {
        ...process.env,
        CI: 'true',
        FORCE_COLOR: '0',
        ...(options.env ?? {}),
      },
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 2 * 1024 * 1024;
    let timedOut = false;

    const append = (target: Buffer[], chunk: Buffer) => {
      if (totalBytes >= maxBytes) return;
      const take = chunk.subarray(0, maxBytes - totalBytes);
      totalBytes += take.length;
      target.push(take);
    };

    child.stdout?.on('data', (d: Buffer) => append(stdoutChunks, d));
    child.stderr?.on('data', (d: Buffer) => append(stderrChunks, d));

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: err.message,
        durationMs: Date.now() - started,
        timedOut,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        durationMs: Date.now() - started,
        timedOut,
      });
    });
  });
}

export function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
      // ignore cleanup errors
    });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

function findBinaryOnPath(names: string[]): string | null {
  const pathDirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((d) => d.trim())
    .filter(Boolean);
  for (const dir of pathDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Execute a single one-touch command from an Orca reply inside the project's worktree directory.
 */
export async function runOneTouchCommand(options: {
  command: string;
  cwd: string;
  shell?: CommandShellKind;
  timeoutSeconds?: number;
}): Promise<CommandExecutionResult> {
  const command = options.command.trim();
  const resolvedCwd = options.cwd && fs.existsSync(options.cwd) ? options.cwd : process.cwd();
  const timeoutMs = Math.max(5, Math.min(300, Math.round(options.timeoutSeconds ?? 90))) * 1000;
  const started = Date.now();
  const env = buildSanitizedChildEnv({
    CI: 'true',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
  });

  let bin: string;
  let args: string[];
  let usedShell: 'powershell' | 'cmd' | 'sh';

  if (process.platform === 'win32') {
    const pwsh = findBinaryOnPath(['pwsh.exe']);
    const looksPowerShell =
      options.shell === 'powershell' ||
      /(?:\.ps1\b|\.\s+\.\\|\$[A-Za-z_]|Get-|Set-|Invoke-|Start-|Stop-|Restart-)/i.test(command);
    const hasCmdChaining = /&&|\|\|/.test(command);

    if (options.shell === 'cmd' || (hasCmdChaining && !pwsh && !looksPowerShell)) {
      bin = process.env.ComSpec || 'cmd.exe';
      args = ['/d', '/s', '/c', command];
      usedShell = 'cmd';
    } else {
      bin = pwsh || 'powershell.exe';
      const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
      args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped];
      usedShell = 'powershell';
    }
  } else {
    bin = '/bin/sh';
    args = ['-c', command];
    usedShell = 'sh';
  }

  const execRes = await new Promise<ExecResult>((resolve) => {
    const child = spawn(bin, args, {
      cwd: resolvedCwd,
      shell: false,
      windowsHide: true,
      env,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 1024 * 1024;
    let timedOut = false;

    const append = (target: Buffer[], chunk: Buffer) => {
      if (totalBytes >= maxBytes) return;
      const take = chunk.subarray(0, maxBytes - totalBytes);
      totalBytes += take.length;
      target.push(take);
    };

    child.stdout?.on('data', (d: Buffer) => append(stdoutChunks, d));
    child.stderr?.on('data', (d: Buffer) => append(stderrChunks, d));
    child.stdin?.end();

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: err.message,
        durationMs: Date.now() - started,
        timedOut,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        durationMs: Date.now() - started,
        timedOut,
      });
    });
  });

  const maxOutChars = 16_000;
  const trimOutput = (s: string) =>
    s.length > maxOutChars ? `${s.slice(0, maxOutChars)}\n...(出力が長いため省略しました)` : s;

  return {
    command,
    cwd: resolvedCwd,
    shell: usedShell,
    exitCode: execRes.exitCode,
    passed: !execRes.timedOut && execRes.exitCode === 0,
    timedOut: execRes.timedOut,
    durationMs: execRes.durationMs,
    stdout: trimOutput(execRes.stdout),
    stderr: trimOutput(execRes.stderr),
    executedAt: new Date().toISOString(),
  };
}
