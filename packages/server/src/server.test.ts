import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from './db.js';
import { createAppServer } from './index.js';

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
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { task: { id: string; status: string } };
    assert.equal(created.task.status, 'draft');

    const listRes = await fetch(`${base}/api/tasks`);
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as { tasks: Array<{ id: string }> };
    assert.equal(listed.tasks.length, 1);
    assert.equal(listed.tasks[0].id, created.task.id);
  } finally {
    await app.stop();
  }
});
