import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeSlug, type AppSettings } from '@tododone/shared';
import { runProcess } from './exec.js';

export interface ScaffoldResult {
  slug: string;
  localPath: string;
  githubUrl: string | null;
  warnings: string[];
}

export async function checkGhReady(): Promise<boolean> {
  const res = await runProcess('gh', ['auth', 'status'], { timeoutMs: 8_000 });
  return res.exitCode === 0;
}

export function resolveUniqueProjectDir(rootDir: string, rawSlug: string): { slug: string; localPath: string } {
  const resolvedRoot = path.resolve(rootDir);
  fs.mkdirSync(resolvedRoot, { recursive: true });

  const baseSlug = sanitizeSlug(rawSlug);
  for (let i = 0; i < 50; i++) {
    const candidateSlug = i === 0 ? baseSlug : `${baseSlug}-${i + 1}`;
    const candidatePath = path.resolve(resolvedRoot, candidateSlug);
    // Strict containment check
    if (!candidatePath.startsWith(resolvedRoot + path.sep) && candidatePath !== resolvedRoot) {
      throw new Error(`不正なプロジェクトパスが生成されました: ${candidateSlug}`);
    }
    if (!fs.existsSync(candidatePath)) {
      return { slug: candidateSlug, localPath: candidatePath };
    }
  }

  const randomSlug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
  return { slug: randomSlug, localPath: path.resolve(resolvedRoot, randomSlug) };
}

export async function scaffoldProjectRepository(params: {
  settings: AppSettings;
  rawSlug: string;
  specMarkdown: string;
  originalMemo: string;
  onLog?: (msg: string) => void;
}): Promise<ScaffoldResult> {
  const { settings, rawSlug, specMarkdown, originalMemo, onLog } = params;
  const warnings: string[] = [];

  const { slug, localPath } = resolveUniqueProjectDir(settings.projectsRootDir, rawSlug);
  fs.mkdirSync(localPath, { recursive: true });
  fs.mkdirSync(path.join(localPath, '.tododone'), { recursive: true });

  fs.writeFileSync(path.join(localPath, 'SPEC.md'), specMarkdown, 'utf8');
  fs.writeFileSync(path.join(localPath, '.tododone', 'memo.txt'), originalMemo, 'utf8');
  fs.writeFileSync(
    path.join(localPath, '.gitignore'),
    [
      'node_modules/',
      'dist/',
      'build/',
      '.venv/',
      '__pycache__/',
      '*.pyc',
      '.env',
      '.env.local',
      '.DS_Store',
      'Thumbs.db',
      '',
    ].join('\n'),
    'utf8',
  );

  onLog?.(`プロジェクトフォルダを作成しました: ${localPath}`);

  // Initialize git repository with main branch
  let initRes = await runProcess('git', ['init', '-b', 'main'], { cwd: localPath });
  if (initRes.exitCode !== 0) {
    initRes = await runProcess('git', ['init'], { cwd: localPath });
  }
  if (initRes.exitCode !== 0) {
    throw new Error(`git init に失敗しました: ${initRes.stderr}`);
  }

  // Ensure git user identity exists locally so commit never fails on fresh environments
  const userName = await runProcess('git', ['config', 'user.name'], { cwd: localPath });
  if (!userName.stdout.trim()) {
    await runProcess('git', ['config', 'user.name', 'ToDoDone'], { cwd: localPath });
  }
  const userEmail = await runProcess('git', ['config', 'user.email'], { cwd: localPath });
  if (!userEmail.stdout.trim()) {
    await runProcess('git', ['config', 'user.email', 'tododone@local'], { cwd: localPath });
  }

  const addRes = await runProcess('git', ['add', '-A'], { cwd: localPath });
  if (addRes.exitCode !== 0) {
    throw new Error(`git add に失敗しました: ${addRes.stderr}`);
  }

  const commitRes = await runProcess(
    'git',
    ['commit', '-m', 'chore: initialize project with product specification (SPEC.md)'],
    { cwd: localPath },
  );
  if (commitRes.exitCode !== 0) {
    throw new Error(`初回 git commit に失敗しました: ${commitRes.stderr || commitRes.stdout}`);
  }

  onLog?.('Gitリポジトリを初期化し、SPEC.md を初回コミットしました。');

  let githubUrl: string | null = null;
  if (settings.githubAutoCreate) {
    const ghOk = await checkGhReady();
    if (!ghOk) {
      const warn = 'gh CLI が未ログインのため、GitHubリポジトリ自動作成をスキップしました。';
      warnings.push(warn);
      onLog?.(warn);
    } else {
      const visibilityFlag = settings.githubVisibility === 'public' ? '--public' : '--private';
      let ghName = slug;
      let ghRes = await runProcess(
        'gh',
        ['repo', 'create', ghName, visibilityFlag, '--source=.', '--remote=origin', '--push'],
        { cwd: localPath, timeoutMs: 45_000 },
      );

      // Retry with a unique short suffix if a repo with the same name already exists on GitHub
      if (ghRes.exitCode !== 0 && /already exists/i.test(ghRes.stderr + ghRes.stdout)) {
        ghName = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
        onLog?.(`GitHub上に同名リポジトリが存在したため ${ghName} として再試行します。`);
        ghRes = await runProcess(
          'gh',
          ['repo', 'create', ghName, visibilityFlag, '--source=.', '--remote=origin', '--push'],
          { cwd: localPath, timeoutMs: 45_000 },
        );
      }

      if (ghRes.exitCode === 0) {
        const urlMatch = (ghRes.stdout + '\n' + ghRes.stderr).match(/https:\/\/github\.com\/[^\s]+/);
        if (urlMatch) {
          githubUrl = urlMatch[0].replace(/\.git$/, '');
        } else {
          const viewRes = await runProcess('gh', ['repo', 'view', '--json', 'url'], {
            cwd: localPath,
            timeoutMs: 15_000,
          });
          if (viewRes.exitCode === 0) {
            try {
              const parsed = JSON.parse(viewRes.stdout) as { url?: string };
              githubUrl = parsed.url ?? null;
            } catch {
              // ignore
            }
          }
        }
        onLog?.(`GitHubプライベートリポジトリを作成し初回pushしました: ${githubUrl ?? ghName}`);
      } else {
        const warn = `GitHubリポジトリ自動作成に失敗しました（ローカルGitで続行）: ${(ghRes.stderr || ghRes.stdout).trim().slice(0, 200)}`;
        warnings.push(warn);
        onLog?.(warn);
      }
    }
  }

  return { slug, localPath, githubUrl, warnings };
}

export function writeFeedbackFile(localPath: string, iteration: number, feedbackMarkdown: string): string {
  const dir = path.join(localPath, '.tododone');
  fs.mkdirSync(dir, { recursive: true });
  const relPath = `.tododone/feedback-iter-${iteration}.md`;
  fs.writeFileSync(path.join(localPath, relPath), feedbackMarkdown, 'utf8');
  return relPath;
}
