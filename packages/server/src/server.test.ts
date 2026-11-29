import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from './db.js';
import { createAppServer, shouldServeLegacyUi } from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('AppDatabase CRUD for tasks, iterations, events, and settings', () => {
  const db = new AppDatabase(':memory:');
  try {
    const settings = db.updateSettings({
      llmBaseUrl: 'http://127.0.0.1:1234/v1',
      defaultMaxIterations: 4,
    });
    assert.equal(settings.defaultMaxIterations, 4);

    const task = db.createTask({
      memo: '集中できるポモドーロタイマーが欲しい',
      agent: 'antigravity',
    });
    assert.equal(task.status, 'draft');
    assert.equal(task.autoWatch, true);
    assert.ok(task.detectAfter);
    assert.equal(task.maxIterations, 4);

    const ev = db.addEvent(task.id, 'info', 'spec', '仕様書を作成中');
    assert.equal(ev.phase, 'spec');

    db.upsertIteration({
      id: 'iter-1',
      taskId: task.id,
      iteration: 1,
      kind: 'initial',
      instructionSent: 'SPEC.mdを実現してください',
      agentSummary: '実装完了しました',
      testReport: null,
      feedback: null,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
    });

    const detail = db.getTaskDetail(task.id);
    assert.ok(detail);
    assert.equal(detail.iterations.length, 1);
    assert.equal(detail.events.length, 1);

    assert.equal(db.deleteTask(task.id), true);
    assert.equal(db.getTask(task.id), null);
  } finally {
    db.close();
  }
});

test('HTTP API creates and lists tasks', async () => {
  const app = createAppServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    runnerToken: 'test-token-123456',
  });
  await app.start();
  try {
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;

    const createRes = await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memo: '毎日の水分摂取量を1タップで記録するアプリ',
        autoStart: false,
        projectMode: 'new',
        newProjectName: 'water-tracker',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      task: { id: string; status: string; triageAction: string; projectSlug: string | null };
    };
    assert.equal(created.task.status, 'draft');
    assert.equal(created.task.triageAction, 'new_project');
    assert.equal(created.task.projectSlug, 'water-tracker');

    const existingRes = await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memo: '設定ボタンをもう少し見やすくして',
        autoStart: false,
        projectMode: 'existing',
        targetOrcaRepoId: 'repo-existing-1',
        targetOrcaRepoName: 'ToDoDone',
        targetOrcaWorktreeId: 'repo-existing-1::D:/AI/Projects/ToDoDone',
        targetLocalPath: 'D:/AI/Projects/ToDoDone',
      }),
    });
    assert.equal(existingRes.status, 201);
    const existingTask = (await existingRes.json()) as {
      task: { id: string; triageAction: string; orcaRepoId: string | null; targetOrcaRepoName: string | null };
    };
    assert.equal(existingTask.task.triageAction, 'existing_project');
    assert.equal(existingTask.task.orcaRepoId, 'repo-existing-1');
    assert.equal(existingTask.task.targetOrcaRepoName, 'ToDoDone');

    const listRes = await fetch(`${base}/api/tasks`);
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as { tasks: Array<{ id: string }> };
    assert.equal(listed.tasks.length, 2);

    const bootRes = await fetch(`${base}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      tasks: Array<{ id: string }>;
      runner: { connected: boolean };
      settings: { autoDetectEnabled: boolean };
      orcaOverview: { projects: unknown[] };
    };
    assert.equal(boot.tasks.length, 2);
    assert.equal(typeof boot.runner.connected, 'boolean');
    assert.equal(typeof boot.settings.autoDetectEnabled, 'boolean');
    assert.ok(Array.isArray(boot.orcaOverview.projects));
  } finally {
    await app.stop();
  }
});

test('shouldServeLegacyUi routes iPad mini 1st gen (iOS 9) and old Safari to legacy UI', () => {
  const ipadMini1Ua =
    'Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13G36 Safari/601.1';
  const ios15Ua =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1';
  const modernIpadUa =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const chromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  assert.equal(shouldServeLegacyUi(ipadMini1Ua, new URLSearchParams()), true);
  assert.equal(shouldServeLegacyUi(ios15Ua, new URLSearchParams()), true);
  assert.equal(shouldServeLegacyUi(modernIpadUa, new URLSearchParams()), false);
  assert.equal(shouldServeLegacyUi(chromeUa, new URLSearchParams()), false);
  assert.equal(shouldServeLegacyUi(chromeUa, new URLSearchParams('legacy=1')), true);
  assert.equal(shouldServeLegacyUi(ipadMini1Ua, new URLSearchParams('modern=1')), false);
});

test('Server serves legacy.html for iPad mini 1st gen UA and legacy assets stay strict ES5 / iOS 9 CSS', async () => {
  const webPublicDir = path.resolve(__dirname, '../../web/public');
  const legacyJs = fs.readFileSync(path.join(webPublicDir, 'legacy.js'), 'utf8');
  const legacyCss = fs.readFileSync(path.join(webPublicDir, 'legacy.css'), 'utf8');

  // Strip comments and string literals in a single pass so http:// inside strings stays intact
  const stripJsCommentsAndStrings = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, (m) =>
      m.startsWith("'") ? "''" : m.startsWith('"') ? '""' : '',
    );
  const legacyJsCode = stripJsCommentsAndStrings(legacyJs);
  const legacyCssCode = legacyCss.replace(/\/\*[\s\S]*?\*\//g, '');

  // Strict ES5 checks (iOS 9.3.5 JavaScriptCore compatibility)
  assert.doesNotMatch(legacyJsCode, /\b(const|let|class|async|await)\b/);
  assert.doesNotMatch(legacyJsCode, /=>/);
  assert.doesNotMatch(legacyJsCode, /`/);
  assert.doesNotMatch(legacyJsCode, /\?\?/);
  assert.doesNotMatch(legacyJsCode, /\?\./);
  assert.doesNotMatch(legacyJsCode, /\bfetch\s*\(/);
  assert.doesNotMatch(legacyJsCode, /\.closest\s*\(/);
  assert.doesNotMatch(legacyJsCode, /Object\.assign\s*\(/);
  assert.doesNotMatch(legacyJsCode, /\.startsWith\s*\(/);
  assert.doesNotMatch(legacyJsCode, /\.includes\s*\(/);
  // Ensure JS parses cleanly
  assert.doesNotThrow(() => new Function(legacyJs));

  // Strict iOS 9.3.5 WebKit CSS checks
  assert.doesNotMatch(
    legacyCssCode,
    /@layer\b|@property\b|oklch\(|color-mix\(|display:\s*grid|\binset\s*:|\bgap\s*:|var\(--/i,
  );

  // Serve check using packages/web/public as stand-in dist dir
  const app = createAppServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    runnerToken: 'test-token-123456',
    webDistDir: webPublicDir,
  });
  await app.start();
  try {
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const res = await fetch(`${base}/`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13G36 Safari/601.1',
      },
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('/legacy.js'));
    assert.ok(!html.includes('type="module"'));

    // Dismiss Orca session question and confirm new replies resurface it
    app.hub.setOrcaOverview({
      projects: [
        {
          repoId: 'r1',
          name: 'demo',
          path: 'D:/AI/Projects/demo',
          kind: 'git',
          description: null,
          remoteUrl: null,
          activeAgentCount: 0,
          attentionCount: 1,
          totalAgentCount: 1,
          lastActivityAt: 1000,
          worktrees: [
            {
              worktreeId: 'wt1',
              repoId: 'r1',
              repo: 'demo',
              path: 'D:/AI/Projects/demo',
              branch: 'main',
              displayName: 'main',
              workspaceStatus: 'in-progress',
              comment: '',
              isMainWorktree: true,
              isActive: true,
              unread: true,
              lastActivityAt: 1000,
              agents: [
                {
                  orcaSessionId: 'sess-1',
                  kind: 'chat',
                  agent: 'antigravity',
                  state: 'done',
                  worktreeId: 'wt1',
                  repoId: 'r1',
                  repo: 'demo',
                  workspace: 'main',
                  title: 'Demo',
                  lastPrompt: null,
                  lastAssistantMessage: 'A案とB案どちらにしますか？',
                  replyTarget: 'orca_session_id:sess-1',
                  canReply: true,
                  needsAttention: true,
                  attentionReason: '質問あり',
                  unread: true,
                  updatedAt: 1000,
                },
              ],
            },
          ],
        },
      ],
      inboxQuestions: [
        {
          id: 'inb-1',
          type: 'question',
          subject: '確認',
          body: '進めますか？',
          from: 'agent',
          to: 'user',
          createdAt: new Date().toISOString(),
        },
      ],
      totalProjects: 1,
      activeAgents: 0,
      attentionCount: 2,
      updatedAt: new Date().toISOString(),
    });

    const disRes = await fetch(`${base}/api/orca/sessions/sess-1/dismiss`, { method: 'POST' });
    assert.equal(disRes.status, 200);
    const disData = (await disRes.json()) as {
      overview: { attentionCount: number; projects: Array<{ worktrees: Array<{ agents: Array<{ needsAttention: boolean }> }> }> };
    };
    assert.equal(disData.overview.projects[0].worktrees[0].agents[0].needsAttention, false);
    assert.equal(disData.overview.attentionCount, 1);

    const disInbRes = await fetch(`${base}/api/orca/inbox/inb-1/dismiss`, { method: 'POST' });
    assert.equal(disInbRes.status, 200);
    const disInbData = (await disInbRes.json()) as { overview: { attentionCount: number; inboxQuestions: unknown[] } };
    assert.equal(disInbData.overview.inboxQuestions.length, 0);
    assert.equal(disInbData.overview.attentionCount, 0);
  } finally {
    await app.stop();
  }
});
