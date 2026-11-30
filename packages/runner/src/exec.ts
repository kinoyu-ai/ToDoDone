import { execFile, spawn } from 'node:child_process';

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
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
