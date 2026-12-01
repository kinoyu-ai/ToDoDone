import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type {
  ProjectTestabilityInfo,
  RuntimeProbeResult,
  TestCommandResult,
  TestReport,
} from '@tododone/shared';
import { killProcessTree, runShellCommand } from './exec.js';
import { probeUrlWithOrcaBrowser } from './orca.js';

interface VerifyConfig {
  kind?: 'web' | 'cli' | 'static' | 'library';
  installCommand?: string;
  buildCommand?: string;
  testCommand?: string;
  startCommand?: string;
  url?: string;
  cliCommand?: string;
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.tododone',
]);

function collectProjectFiles(rootDir: string, maxFiles = 120): string[] {
  const files: string[] = [];
  const walk = (dir: string, relBase: string) => {
    if (files.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), rel);
      } else {
        files.push(rel);
      }
    }
  };
  walk(rootDir, '');
  return files;
}

function readVerifyConfig(projectDir: string): VerifyConfig | null {
  const filePath = path.join(projectDir, '.tododone-verify.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as VerifyConfig;
  } catch {
    return null;
  }
}

function readReadmeExcerpt(projectDir: string): string {
  for (const name of ['README.md', 'readme.md', 'README.txt']) {
    const p = path.join(projectDir, name);
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, 'utf8').slice(0, 2500);
      } catch {
        // ignore
      }
    }
  }
  return '';
}

function readPackageJson(projectDir: string): { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null {
  const p = path.join(projectDir, 'package.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  } catch {
    return null;
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function waitForHttp(url: string, timeoutMs = 15_000): Promise<{ status: number; body: string } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(t);
      const body = await res.text();
      return { status: res.status, body };
    } catch {
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return null;
}

async function serveStaticAndProbe(
  dir: string,
  worktreeId?: string | null,
): Promise<RuntimeProbeResult> {
  const mimeMap: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const rel = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
    const target = path.resolve(dir, `.${rel}`);
    if (target.startsWith(path.resolve(dir)) && fs.existsSync(target) && fs.statSync(target).isFile()) {
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': mimeMap[ext] ?? 'application/octet-stream' });
      fs.createReadStream(target).pipe(res);
      return;
    }
    const indexFallback = path.join(dir, 'index.html');
    if (fs.existsSync(indexFallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(indexFallback).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/`;

  try {
    const httpRes = await waitForHttp(url, 5000);
    const probe = await probeUrlWithOrcaBrowser(url, worktreeId).catch(() => null);
    const textPreview = httpRes ? stripHtmlToText(httpRes.body).slice(0, 1800) : '';
    const errBlock =
      probe && probe.consoleErrors.length > 0
        ? `[ブラウザ コンソールエラー ${probe.consoleErrors.length}件]\n${probe.consoleErrors.map((e) => `- ${e}`).join('\n')}`
        : '';
    const combinedSnapshot = [errBlock, probe?.snapshot ?? (textPreview ? `[HTMLテキスト抜粋]\n${textPreview}` : '')]
      .filter(Boolean)
      .join('\n\n') || undefined;
    return {
      kind: 'static',
      url,
      httpStatus: httpRes?.status,
      browserSnapshot: combinedSnapshot,
      notes:
        probe && probe.consoleErrors.length > 0
          ? `静的ビルド/HTMLを配信しOrcaブラウザで確認しましたが、JSコンソールエラーが ${probe.consoleErrors.length} 件発生しました。`
          : probe?.snapshot
            ? '静的ビルド/HTMLを一時配信し、Orca内蔵ブラウザで画面表示・コンソールエラー0件を確認しました。'
            : '静的ビルド/HTMLを一時配信し、HTTP応答とHTML内容を確認しました。',
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runWebServerProbe(
  projectDir: string,
  startCommand: string,
  url: string,
  worktreeId?: string | null,
): Promise<RuntimeProbeResult> {
  const child = spawn(startCommand, {
    cwd: projectDir,
    shell: true,
    windowsHide: true,
    env: { ...process.env, CI: 'true', BROWSER: 'none' },
  });

  let stderrTail = '';
  child.stderr?.on('data', (d: Buffer) => {
    stderrTail = (stderrTail + d.toString('utf8')).slice(-1500);
  });

  try {
    const httpRes = await waitForHttp(url, 18_000);
    if (!httpRes) {
      return {
        kind: 'web',
        url,
        notes: `Webサーバー起動 (${startCommand}) 後に ${url} へ接続できませんでした。${stderrTail ? `\nstderr: ${stderrTail}` : ''}`,
      };
    }

    const probe = await probeUrlWithOrcaBrowser(url, worktreeId).catch(() => null);
    const textPreview = stripHtmlToText(httpRes.body).slice(0, 1800);
    const errBlock =
      probe && probe.consoleErrors.length > 0
        ? `[ブラウザ コンソールエラー ${probe.consoleErrors.length}件]\n${probe.consoleErrors.map((e) => `- ${e}`).join('\n')}`
        : '';
    const combinedSnapshot = [errBlock, probe?.snapshot ?? (textPreview ? `[HTMLテキスト抜粋]\n${textPreview}` : '')]
      .filter(Boolean)
      .join('\n\n') || undefined;
    return {
      kind: 'web',
      url,
      httpStatus: httpRes.status,
      browserSnapshot: combinedSnapshot,
      notes:
        probe && probe.consoleErrors.length > 0
          ? `アプリを起動し HTTP ${httpRes.status} を確認しましたが、JSコンソールエラーが ${probe.consoleErrors.length} 件発生しました。`
          : probe?.snapshot
            ? `アプリを起動し HTTP ${httpRes.status} とOrcaブラウザの画面要素・コンソールエラー0件を確認しました。`
            : `アプリを起動し HTTP ${httpRes.status} の応答を確認しました。`,
    };
  } finally {
    killProcessTree(child.pid);
  }
}

function findExecutable(names: string[], extraDirs: string[] = []): string | null {
  const isWin = process.platform === 'win32';
  const pathDirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((d) => d.trim())
    .filter(Boolean);
  const searchDirs = [...extraDirs, ...pathDirs];
  const exts = isWin ? ['', '.exe', '.cmd', '.bat'] : [''];

  for (const dir of searchDirs) {
    if (!dir) continue;
    for (const name of names) {
      const hasExt = Boolean(path.extname(name));
      const candidates = hasExt ? [name] : exts.map((ext) => `${name}${ext}`);
      for (const candidate of candidates) {
        const full = path.join(dir, candidate);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            return full;
          }
        } catch {
          // ignore unreadable entries
        }
      }
    }
  }
  return null;
}

function findNpmBinary(): string | null {
  const extraDirs =
    process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs')]
      : ['/usr/local/bin', '/usr/bin'];
  return findExecutable(['npm'], extraDirs);
}

function findGoBinary(): string | null {
  const extraDirs =
    process.platform === 'win32'
      ? [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Go', 'bin'),
          path.join(os.homedir(), 'go', 'bin'),
        ]
      : ['/usr/local/go/bin', path.join(os.homedir(), 'go', 'bin'), '/usr/bin'];
  return findExecutable(['go'], extraDirs);
}

function buildPathPrependEnv(prependDir: string): NodeJS.ProcessEnv {
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const current = process.env[pathKey] ?? '';
  return {
    [pathKey]: current ? `${prependDir}${path.delimiter}${current}` : prependDir,
  };
}

function findCargoToolchain(projectDir: string): { cargoBin: string; env: NodeJS.ProcessEnv } | null {
  const localCargoHome = path.join(projectDir, '.tools', 'cargo');
  const localRustupHome = path.join(projectDir, '.tools', 'rustup');
  const localCargoBinDir = path.join(localCargoHome, 'bin');
  const localCargo = findExecutable(['cargo'], [localCargoBinDir]);
  if (localCargo) {
    const env: NodeJS.ProcessEnv = {
      ...buildPathPrependEnv(localCargoBinDir),
      CARGO_HOME: localCargoHome,
    };
    if (fs.existsSync(localRustupHome)) {
      env.RUSTUP_HOME = localRustupHome;
    }
    return { cargoBin: localCargo, env };
  }

  const userCargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const extraDirs = [path.join(userCargoHome, 'bin')];
  const systemCargo = findExecutable(['cargo'], extraDirs);
  if (!systemCargo) return null;
  const binDir = path.dirname(systemCargo);
  return {
    cargoBin: systemCargo,
    env: buildPathPrependEnv(binDir),
  };
}

function findVenvPytestCommand(projectDir: string): string | null {
  const candidates = [
    path.join(projectDir, '.venv', 'Scripts', 'pytest.exe'),
    path.join(projectDir, 'venv', 'Scripts', 'pytest.exe'),
    path.join(projectDir, '.venv', 'bin', 'pytest'),
    path.join(projectDir, 'venv', 'bin', 'pytest'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return `"${c}" -q`;
    }
  }
  return null;
}

function findPythonTestCommand(projectDir: string): { label: string; command: string; checkLabel: string } | null {
  const venvPytest = findVenvPytestCommand(projectDir);
  if (venvPytest) {
    return { label: 'pytest', command: venvPytest, checkLabel: 'pytest (.venv)' };
  }
  const pytestBin = findExecutable(['pytest']);
  if (pytestBin) {
    return { label: 'pytest', command: `"${pytestBin}" -q`, checkLabel: 'pytest' };
  }
  const pyBin = findExecutable(process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']);
  if (pyBin) {
    return {
      label: 'unittest',
      command: `"${pyBin}" -m unittest discover -v`,
      checkLabel: 'python unittest',
    };
  }
  return null;
}

function findDotnetBinary(): string | null {
  const extraDirs =
    process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'dotnet')]
      : ['/usr/local/share/dotnet', '/usr/bin'];
  return findExecutable(['dotnet'], extraDirs);
}

function findDotnetTestRunners(
  projectDir: string,
): Array<{ label: string; command: string; checkLabel: string }> {
  const dotnetBin = findDotnetBinary();
  if (!dotnetBin) return [];

  // Look for *.sln at root or *Test*.csproj within depth 3
  const testCsprojs: string[] = [];
  const walkCsproj = (dir: string, relBase: string, depth: number) => {
    if (depth > 3 || testCsprojs.length >= 6) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name) || entry.name === 'bin' || entry.name === 'obj') continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walkCsproj(path.join(dir, entry.name), rel, depth + 1);
      } else if (/tests?\.csproj$/i.test(entry.name)) {
        testCsprojs.push(rel);
      }
    }
  };
  walkCsproj(projectDir, '', 0);

  if (testCsprojs.length === 0) return [];

  const exeRunners: Array<{ label: string; command: string; checkLabel: string }> = [];
  let hasStandardSdkTest = false;

  for (const rel of testCsprojs) {
    try {
      const xml = fs.readFileSync(path.join(projectDir, rel), 'utf8');
      // Skip GUI test projects (WinForms / WPF) that require an interactive desktop
      if (/<UseWindowsForms>\s*true\s*<\/UseWindowsForms>/i.test(xml) || /<UseWPF>\s*true\s*<\/UseWPF>/i.test(xml)) {
        continue;
      }
      const isExeRunner =
        /<OutputType>\s*Exe\s*<\/OutputType>/i.test(xml) &&
        !/Microsoft\.NET\.Test\.Sdk/i.test(xml);
      if (isExeRunner) {
        const shortName = path.basename(rel, '.csproj');
        exeRunners.push({
          label: `dotnet (${shortName})`,
          command: `"${dotnetBin}" run --project "${rel}"`,
          checkLabel: `dotnet run (${shortName})`,
        });
      } else {
        hasStandardSdkTest = true;
      }
    } catch {
      // ignore unreadable csproj
    }
  }

  if (exeRunners.length > 0) return exeRunners.slice(0, 2);
  if (hasStandardSdkTest) {
    return [
      {
        label: 'dotnet test',
        command: `"${dotnetBin}" test --nologo --verbosity minimal`,
        checkLabel: 'dotnet test',
      },
    ];
  }
  return [];
}

function isRunnablePythonTestProject(projectDir: string, filesSummary: string[]): boolean {
  const hasRootManifest =
    fs.existsSync(path.join(projectDir, 'pyproject.toml')) ||
    fs.existsSync(path.join(projectDir, 'pytest.ini')) ||
    fs.existsSync(path.join(projectDir, 'setup.py')) ||
    fs.existsSync(path.join(projectDir, 'requirements.txt'));
  const hasRootTests =
    fs.existsSync(path.join(projectDir, 'tests')) ||
    filesSummary.some((f) => !f.includes('/') && (/^test_.*\.py$/i.test(f) || /_test\.py$/i.test(f)));
  if (!hasRootManifest && !hasRootTests) return false;

  // On Windows without a local .venv, skip native Linux CMake/CUDA repos (CMakeLists.txt + test.sh)
  if (
    process.platform === 'win32' &&
    !findVenvPytestCommand(projectDir) &&
    fs.existsSync(path.join(projectDir, 'CMakeLists.txt')) &&
    fs.existsSync(path.join(projectDir, 'test.sh')) &&
    !fs.existsSync(path.join(projectDir, 'tests'))
  ) {
    return false;
  }

  return filesSummary.some(
    (f) => /(^|\/)test_.*\.py$/i.test(f) || /_test\.py$/i.test(f),
  );
}

export function inspectProjectTestability(projectDir: string): ProjectTestabilityInfo {
  if (!projectDir || !fs.existsSync(projectDir)) {
    return {
      exists: false,
      detectedKind: 'unknown',
      hasRunnableTests: false,
      availableChecks: [],
      sampleFiles: [],
    };
  }

  const resolved = path.resolve(projectDir).toLowerCase();
  const home = path.resolve(os.homedir()).toLowerCase();
  if (resolved === home) {
    return {
      exists: true,
      detectedKind: 'home',
      hasRunnableTests: false,
      availableChecks: [],
      sampleFiles: [],
    };
  }

  const verifyConfig = readVerifyConfig(projectDir);
  const filesSummary = collectProjectFiles(projectDir, 120);
  const pkg = readPackageJson(projectDir);
  const checks: string[] = [];
  let detectedKind = verifyConfig?.kind ?? 'unknown';

  if (verifyConfig?.buildCommand) checks.push(`build: ${verifyConfig.buildCommand}`);
  if (verifyConfig?.testCommand) checks.push(`test: ${verifyConfig.testCommand}`);
  if (verifyConfig?.startCommand && verifyConfig?.url) checks.push(`web: ${verifyConfig.url}`);
  if (verifyConfig?.cliCommand) checks.push(`cli: ${verifyConfig.cliCommand}`);

  const hasNodeScripts = Boolean(
    pkg &&
      findNpmBinary() &&
      (pkg.scripts?.build || (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified'))),
  );

  if (checks.length === 0) {
    if (hasNodeScripts && pkg) {
      detectedKind = detectedKind === 'unknown' ? 'node' : detectedKind;
      if (pkg.scripts?.build) checks.push('npm run build');
      if (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified')) {
        checks.push('npm test');
      }
    } else if (isRunnablePythonTestProject(projectDir, filesSummary)) {
      detectedKind = detectedKind === 'unknown' ? 'python' : detectedKind;
      const pyRunner = findPythonTestCommand(projectDir);
      if (pyRunner) checks.push(pyRunner.checkLabel);
    } else if (fs.existsSync(path.join(projectDir, 'go.mod'))) {
      detectedKind = detectedKind === 'unknown' ? 'go' : detectedKind;
      if (findGoBinary()) checks.push('go test ./...');
    } else if (fs.existsSync(path.join(projectDir, 'Cargo.toml'))) {
      detectedKind = detectedKind === 'unknown' ? 'rust' : detectedKind;
      if (findCargoToolchain(projectDir)) checks.push('cargo test');
    } else {
      const dotnetRunners = findDotnetTestRunners(projectDir);
      if (dotnetRunners.length > 0) {
        detectedKind = detectedKind === 'unknown' ? 'dotnet' : detectedKind;
        for (const r of dotnetRunners) checks.push(r.checkLabel);
      }
    }
  }

  if (fs.existsSync(path.join(projectDir, 'dist', 'index.html'))) {
    if (detectedKind === 'unknown') detectedKind = 'web';
    checks.push('static probe: dist/index.html');
  } else if (fs.existsSync(path.join(projectDir, 'index.html'))) {
    if (detectedKind === 'unknown') detectedKind = 'static';
    checks.push('static probe: index.html');
  }

  return {
    exists: true,
    detectedKind,
    hasRunnableTests: checks.length > 0,
    availableChecks: checks,
    sampleFiles: filesSummary.slice(0, 20),
  };
}

export async function runAutomatedVerification(params: {
  projectDir: string;
  timeoutSeconds: number;
  worktreeId?: string | null;
  onLog?: (msg: string) => void;
}): Promise<TestReport> {
  const { projectDir, timeoutSeconds, worktreeId, onLog } = params;
  const timeoutMs = Math.max(15, timeoutSeconds) * 1000;
  const verifyConfig = readVerifyConfig(projectDir);
  const filesSummary = collectProjectFiles(projectDir);
  const readmeExcerpt = readReadmeExcerpt(projectDir);
  const pkg = readPackageJson(projectDir);
  const commands: TestCommandResult[] = [];

  const execAndRecord = async (label: string, command: string, env?: NodeJS.ProcessEnv) => {
    onLog?.(`検証コマンド実行中 [${label}]: ${command}`);
    const res = await runShellCommand(command, { cwd: projectDir, timeoutMs, env });
    const passed = !res.timedOut && res.exitCode === 0;
    commands.push({
      label,
      command,
      exitCode: res.exitCode,
      passed,
      durationMs: res.durationMs,
      stdout: res.stdout.slice(-4000),
      stderr: (res.timedOut ? `[TIMEOUT ${timeoutSeconds}s]\n` : '') + res.stderr.slice(-4000),
    });
    return passed;
  };

  let detectedKind = verifyConfig?.kind ?? 'unknown';

  const hasNodeScripts = Boolean(
    pkg &&
      findNpmBinary() &&
      (pkg.scripts?.build || (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified'))),
  );

  // 1. Optional dependency install
  if (verifyConfig?.installCommand) {
    await execAndRecord('install', verifyConfig.installCommand);
  } else if (hasNodeScripts && pkg && !fs.existsSync(path.join(projectDir, 'node_modules'))) {
    const hasDeps =
      Object.keys(pkg.dependencies ?? {}).length > 0 ||
      Object.keys(pkg.devDependencies ?? {}).length > 0;
    if (hasDeps) {
      await execAndRecord('npm install', 'npm install --no-audit --no-fund');
    }
  }

  // 2. Build & Test commands
  if (verifyConfig?.buildCommand || verifyConfig?.testCommand) {
    if (verifyConfig.buildCommand) {
      await execAndRecord('build', verifyConfig.buildCommand);
    }
    if (verifyConfig.testCommand) {
      await execAndRecord('test', verifyConfig.testCommand);
    }
  } else if (hasNodeScripts && pkg) {
    detectedKind = detectedKind === 'unknown' ? 'node' : detectedKind;
    if (pkg.scripts?.build) {
      await execAndRecord('build', 'npm run build');
    }
    if (pkg.scripts?.test && !pkg.scripts.test.includes('no test specified')) {
      await execAndRecord('test', 'npm test');
    }
  } else if (isRunnablePythonTestProject(projectDir, filesSummary)) {
    detectedKind = detectedKind === 'unknown' ? 'python' : detectedKind;
    const pyRunner = findPythonTestCommand(projectDir);
    if (pyRunner) {
      await execAndRecord(pyRunner.label, pyRunner.command);
    }
  } else if (fs.existsSync(path.join(projectDir, 'go.mod'))) {
    detectedKind = detectedKind === 'unknown' ? 'go' : detectedKind;
    const goBin = findGoBinary();
    if (goBin) {
      await execAndRecord('go test', `"${goBin}" test ./...`);
    }
  } else if (fs.existsSync(path.join(projectDir, 'Cargo.toml'))) {
    detectedKind = detectedKind === 'unknown' ? 'rust' : detectedKind;
    const cargo = findCargoToolchain(projectDir);
    if (cargo) {
      await execAndRecord('cargo test', `"${cargo.cargoBin}" test`, cargo.env);
    }
  } else {
    const dotnetRunners = findDotnetTestRunners(projectDir);
    if (dotnetRunners.length > 0) {
      detectedKind = detectedKind === 'unknown' ? 'dotnet' : detectedKind;
      for (const r of dotnetRunners) {
        await execAndRecord(r.label, r.command);
      }
    }
  }

  // 3. Runtime / UI / CLI smoke probe
  let runtimeProbe: RuntimeProbeResult = {
    kind: 'none',
    notes: '実行可能なWeb画面やCLIプローブ設定は検出されませんでした。',
  };

  if (verifyConfig?.startCommand && verifyConfig?.url) {
    detectedKind = 'web';
    onLog?.(`Webアプリを起動して画面を確認中: ${verifyConfig.url}`);
    runtimeProbe = await runWebServerProbe(
      projectDir,
      verifyConfig.startCommand,
      verifyConfig.url,
      worktreeId,
    );
  } else if (verifyConfig?.cliCommand) {
    detectedKind = 'cli';
    onLog?.(`CLI動作プローブを実行中: ${verifyConfig.cliCommand}`);
    const cliRes = await runShellCommand(verifyConfig.cliCommand, {
      cwd: projectDir,
      timeoutMs: Math.min(timeoutMs, 30_000),
    });
    runtimeProbe = {
      kind: 'cli',
      cliOutput: [cliRes.stdout, cliRes.stderr].filter(Boolean).join('\n').slice(0, 3500),
      notes: `CLIプローブ終了コード: ${cliRes.exitCode ?? 'timeout'}`,
    };
  } else {
    // Auto-detect static web entry points (dist/index.html or root index.html)
    const distDir = path.join(projectDir, 'dist');
    if (fs.existsSync(path.join(distDir, 'index.html'))) {
      detectedKind = 'web';
      onLog?.('ビルド済み dist/index.html を一時配信して画面を確認中...');
      runtimeProbe = await serveStaticAndProbe(distDir, worktreeId);
    } else if (fs.existsSync(path.join(projectDir, 'index.html'))) {
      detectedKind = 'static';
      onLog?.('index.html を一時配信して画面を確認中...');
      runtimeProbe = await serveStaticAndProbe(projectDir, worktreeId);
    }
  }

  // Check that real deliverables were created beyond initial scaffold files
  const substantiveFiles = filesSummary.filter(
    (f) => f !== 'SPEC.md' && f !== '.gitignore' && f !== '.tododone-verify.json',
  );
  const commandsAllPassed = commands.every((c) => c.passed);
  const hasBrowserConsoleErrors = Boolean(
    runtimeProbe.browserSnapshot?.includes('[ブラウザ コンソールエラー') ||
      runtimeProbe.notes?.includes('JSコンソールエラーが'),
  );
  const webProbeHealthy =
    runtimeProbe.kind === 'web' || runtimeProbe.kind === 'static'
      ? typeof runtimeProbe.httpStatus === 'number' &&
        runtimeProbe.httpStatus >= 200 &&
        runtimeProbe.httpStatus < 400 &&
        !hasBrowserConsoleErrors
      : true;
  const hasAnyVerification = commands.length > 0 || runtimeProbe.kind !== 'none';

  const overallPassed =
    substantiveFiles.length > 0 && commandsAllPassed && webProbeHealthy && hasAnyVerification;

  return {
    overallPassed,
    detectedKind,
    commands,
    runtimeProbe,
    filesSummary,
    readmeExcerpt,
    executedAt: new Date().toISOString(),
  };
}
