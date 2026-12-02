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

test('Autonomy DB and REST API manage proposals, option selection, execution, and auto-decisions', async () => {
  const app = createAppServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    runnerToken: 'test-token-autonomy',
  });
  await app.start();
  try {
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;

    const now = new Date().toISOString();
    app.db.upsertProposal({
      id: 'prop-1',
      projectName: 'ToDoDone',
      repoId: null,
      worktreeId: null,
      orcaSessionId: null,
      title: '改善案の自動提案と自動選択を見やすく表示',
      category: 'automation',
      problem: 'Mem0の知見を活かして先回り改善したい',
      memoryBasis: ['人間アクションを最小化したい'],
      options: [
        {
          id: 'opt-1',
          label: '自動選択済カードを表示してワンタップ実行',
          summary: '改善案タブに自動選択理由付きで表示する',
          pros: '安全かつ即実行できる',
          cons: '1タップだけ必要',
          specInstruction: '改善案タブを追加し、自動選択された案を1タップで実行できるようにする',
        },
        {
          id: 'opt-2',
          label: '完全自動で即時実行',
          summary: '提案と同時に自動でOrcaへ投入する',
          pros: '完全ハンズフリー',
          cons: '意図しない変更リスク',
          specInstruction: '提案生成と同時に自動実行する',
        },
      ],
      selectedOptionId: 'opt-1',
      selectedBy: 'auto',
      selectionReason: 'Mem0の好みと安全性のバランスから案1を自動選択',
      selectionConfidence: 88,
      selectionMemoryBasis: ['人間アクションを最小化したい'],
      status: 'selected',
      linkedTaskId: null,
      executionSummary: null,
      model: 'inkling-2-mini',
      createdAt: now,
      updatedAt: now,
    });

    app.db.upsertAutoDecision({
      id: 'dec-1',
      sessionId: 'sess-99',
      projectName: 'P2PP',
      sessionTitle: '保存機能の設計',
      questionHeadline: '保存方式の選択',
      questionSummary: 'ローカル自動保存とクラウド保存どちらにしますか？',
      actionKind: 'question',
      options: [
        { label: 'ブラウザ自動保存（無料・即時）', value: 'ブラウザ自動保存で進めて', recommended: true },
        { label: 'サーバーDB構築', value: 'サーバーDBで進めて' },
      ],
      selectedOptionIndex: 0,
      selectedLabel: 'ブラウザ自動保存（無料・即時）',
      selectedValue: 'ブラウザ自動保存で進めて',
      reason: 'Mem0よりクライアント完結・コストゼロを好む傾向があるため自動選択しました。',
      confidence: 92,
      memoryBasis: ['計算や保存はクライアント側完結を好む'],
      status: 'auto_sent',
      sentToOrca: true,
      error: null,
      model: 'inkling-2-mini',
      messageHash: 'hash-abc',
      createdAt: now,
    });

    const getRes = await fetch(`${base}/api/autonomy`);
    assert.equal(getRes.status, 200);
    const data = (await getRes.json()) as {
      autonomy: {
        proposals: Array<{ id: string; selectedOptionId: string; status: string }>;
        autoDecisions: Array<{ id: string; sentToOrca: boolean }>;
      };
    };
    assert.equal(data.autonomy.proposals.length, 1);
    assert.equal(data.autonomy.proposals[0].selectedOptionId, 'opt-1');
    assert.equal(data.autonomy.autoDecisions.length, 1);
    assert.equal(data.autonomy.autoDecisions[0].sentToOrca, true);

    const selRes = await fetch(`${base}/api/autonomy/proposals/prop-1/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ optionId: 'opt-2' }),
    });
    assert.equal(selRes.status, 200);
    const selData = (await selRes.json()) as { proposal: { selectedOptionId: string; selectedBy: string } };
    assert.equal(selData.proposal.selectedOptionId, 'opt-2');
    assert.equal(selData.proposal.selectedBy, 'user');

    const execRes = await fetch(`${base}/api/autonomy/proposals/prop-1/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(execRes.status, 200);
    const execData = (await execRes.json()) as {
      proposal: { status: string; linkedTaskId: string | null };
      task: { id: string; status: string };
    };
    assert.equal(execData.proposal.status, 'executing');
    assert.equal(execData.proposal.linkedTaskId, execData.task.id);
    assert.equal(execData.task.status, 'queued');

    const disRes = await fetch(`${base}/api/autonomy/proposals/prop-1/dismiss`, { method: 'POST' });
    assert.equal(disRes.status, 200);
    const disData = (await disRes.json()) as { proposal: { status: string } };
    assert.equal(disData.proposal.status, 'dismissed');

    // Major-issues-only gate: with no failing projects/tasks, POST /api/autonomy/propose
    // skips LLM generation and records a clear non-error note instead of inventing proposals.
    const propRes = await fetch(`${base}/api/autonomy/propose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 3, wait: true }),
    });
    assert.equal(propRes.status, 201);
    const propData = (await propRes.json()) as {
      ok: boolean;
      created: unknown[];
      autonomy: { lastProposalNote: string | null; lastProposalError: string | null };
    };
    assert.equal(propData.ok, true);
    assert.equal(propData.created.length, 0);
    assert.equal(propData.autonomy.lastProposalError, null);
    assert.match(propData.autonomy.lastProposalNote || '', /大きなバグや不整合/);
  } finally {
    await app.stop();
  }
});

test('Autonomy effectiveness evaluation auto-ranks high above unevaluated and demotes low proposals', async () => {
  const app = createAppServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    runnerToken: 'test-token-eff',
  });
  await app.start();
  try {
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const now = new Date().toISOString();

    // Seed three proposals across distinct projects/categories
    app.db.upsertProposal({
      id: 'p-low',
      projectName: 'FlakyProj',
      repoId: null,
      worktreeId: null,
      orcaSessionId: null,
      title: '失敗が続くワークフロー案',
      category: 'workflow',
      severity: 'major',
      problem: 'テスト用低効果案',
      memoryBasis: [],
      options: [
        { id: 'o1', label: '案1', summary: 's1', pros: 'p', cons: 'c', specInstruction: 'i1' },
      ],
      selectedOptionId: 'o1',
      selectedBy: 'auto',
      selectionReason: '自動選択',
      selectionConfidence: 80,
      selectionMemoryBasis: [],
      status: 'failed',
      linkedTaskId: null,
      executionSummary: '実行エラー',
      model: 'test',
      createdAt: now,
      updatedAt: '2026-12-03T04:00:00.000Z',
    });

    app.db.upsertProposal({
      id: 'p-uneval',
      projectName: 'FreshProj',
      repoId: null,
      worktreeId: null,
      orcaSessionId: null,
      title: '未実行の新規改善案',
      category: 'ux',
      severity: 'major',
      problem: '実行結果がまだない案',
      memoryBasis: [],
      options: [
        { id: 'o1', label: '案1', summary: 's1', pros: 'p', cons: 'c', specInstruction: 'i1' },
      ],
      selectedOptionId: 'o1',
      selectedBy: 'auto',
      selectionReason: '自動選択',
      selectionConfidence: 80,
      selectionMemoryBasis: [],
      status: 'selected',
      linkedTaskId: null,
      executionSummary: null,
      model: 'test',
      createdAt: now,
      updatedAt: '2026-12-03T03:00:00.000Z',
    });

    app.db.upsertProposal({
      id: 'p-high',
      projectName: 'ReliableProj',
      repoId: null,
      worktreeId: null,
      orcaSessionId: null,
      title: '高実績プロジェクトの安定化案',
      category: 'reliability',
      severity: 'major',
      problem: '高効果が見込まれる案',
      memoryBasis: [],
      options: [
        { id: 'o1', label: '案1', summary: 's1', pros: 'p', cons: 'c', specInstruction: 'i1' },
      ],
      selectedOptionId: 'o1',
      selectedBy: 'auto',
      selectionReason: '自動選択',
      selectionConfidence: 90,
      selectionMemoryBasis: [],
      status: 'selected',
      linkedTaskId: null,
      executionSummary: null,
      model: 'test',
      createdAt: now,
      updatedAt: '2026-12-03T01:00:00.000Z',
    });

    // Accumulate successful execution result for ReliableProj
    const doneTask = app.db.createTask({
      title: 'ReliableProj 修正完了',
      memo: 'ReliableProj fix',
      targetOrcaRepoName: 'ReliableProj',
      autoStart: false,
      autoWatch: false,
    });
    const patchedTask = app.db.patchTask(doneTask.id, { status: 'done' })!;
    app.hub.autonomy.onTaskFinished(patchedTask);

    // Record positive screen observation on p-high via REST API
    const obsRes = await fetch(`${base}/api/autonomy/proposals/p-high/observe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outcome: 'positive',
        source: 'screen_ui',
        summary: '画面上で動作改善を確認',
      }),
    });
    assert.equal(obsRes.status, 200);
    const obsData = (await obsRes.json()) as {
      ok: boolean;
      autonomy: {
        proposals: Array<{
          id: string;
          effectiveness?: {
            grade: string;
            priorityTier: string;
            score: number | null;
            demoted: boolean;
            basis: string[];
          } | null;
        }>;
      };
    };
    assert.equal(obsData.ok, true);

    // Must be automatically sorted: High -> Unevaluated -> Demoted (Low)
    assert.deepEqual(
      obsData.autonomy.proposals.map((p) => p.id),
      ['p-high', 'p-uneval', 'p-low'],
    );
    assert.equal(obsData.autonomy.proposals[0].effectiveness?.grade, 'high');
    assert.equal(obsData.autonomy.proposals[0].effectiveness?.priorityTier, 'high');
    assert.ok((obsData.autonomy.proposals[0].effectiveness?.basis.length ?? 0) >= 2);

    assert.equal(obsData.autonomy.proposals[1].effectiveness?.grade, 'unevaluated');
    assert.equal(obsData.autonomy.proposals[1].effectiveness?.priorityTier, 'low');
    assert.equal(obsData.autonomy.proposals[1].effectiveness?.score, null);

    assert.equal(obsData.autonomy.proposals[2].effectiveness?.grade, 'low');
    assert.equal(obsData.autonomy.proposals[2].effectiveness?.priorityTier, 'demoted');
    assert.equal(obsData.autonomy.proposals[2].effectiveness?.demoted, true);
  } finally {
    await app.stop();
  }
});
