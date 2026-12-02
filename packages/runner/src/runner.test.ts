import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '@tododone/shared';
import { resolveUniqueProjectDir, scaffoldProjectRepository } from './git.js';
import { scanLocalConversations } from './distiller.js';
import { runAutomatedVerification } from './tester.js';

test('resolveUniqueProjectDir avoids collisions and keeps path inside root', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tododone-test-'));
  try {
    const first = resolveUniqueProjectDir(tmpRoot, 'my-tool');
    assert.equal(first.slug, 'my-tool');
    fs.mkdirSync(first.localPath);

    const second = resolveUniqueProjectDir(tmpRoot, 'my-tool');
    assert.equal(second.slug, 'my-tool-2');
    assert.ok(second.localPath.startsWith(tmpRoot));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('scaffoldProjectRepository initializes local git repo with SPEC.md', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tododone-git-'));
  try {
    const result = await scaffoldProjectRepository({
      settings: {
        ...DEFAULT_SETTINGS,
        projectsRootDir: tmpRoot,
        githubAutoCreate: false,
      },
      rawSlug: 'sample-memo-app',
      specMarkdown: '# Sample App\n\n- [ ] (1) Works cleanly\n',
      originalMemo: 'シンプルなサンプルアプリ',
    });

    assert.equal(result.slug, 'sample-memo-app');
    assert.ok(fs.existsSync(path.join(result.localPath, 'SPEC.md')));
    assert.ok(fs.existsSync(path.join(result.localPath, '.git')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('runAutomatedVerification detects package.json test and static index.html', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tododone-verify-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'SPEC.md'), '# Test\n', 'utf8');
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        scripts: {
          test: 'node -e "console.log(\'all tests ok\')"',
        },
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><body><h1>Demo App</h1><button>Start</button></body></html>',
      'utf8',
    );

    const report = await runAutomatedVerification({
      projectDir: tmpDir,
      timeoutSeconds: 30,
    });

    assert.equal(report.overallPassed, true);
    assert.equal(report.commands.length, 1);
    assert.equal(report.commands[0].passed, true);
    assert.equal(report.runtimeProbe.httpStatus, 200);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('scanLocalConversations parses Antigravity CLI/IDE transcripts and deduplicates', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tododone-distill-'));
  try {
    const cliDir = path.join(tmpRoot, 'cli-brain');
    const ideDir = path.join(tmpRoot, 'ide-brain');
    const c1Log = path.join(cliDir, 'conv-1', '.system_generated', 'logs');
    const c2Log = path.join(ideDir, 'conv-2', '.system_generated', 'logs');
    const subagentLog = path.join(cliDir, 'sub-1', '.system_generated', 'logs');
    fs.mkdirSync(c1Log, { recursive: true });
    fs.mkdirSync(c2Log, { recursive: true });
    fs.mkdirSync(subagentLog, { recursive: true });

    fs.writeFileSync(
      path.join(c1Log, 'transcript.jsonl'),
      [
        JSON.stringify({
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-01T10:00:00Z',
          content: '<USER_REQUEST>\niPad mini 1st gen で見やすいシンプルなUIにしてほしい\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>',
        }),
        JSON.stringify({
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-01T10:01:00Z',
          content: 'ToDoDone のレガシーES5クライアントを作成しました。',
        }),
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(c2Log, 'transcript.jsonl'),
      [
        JSON.stringify({
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-11-20T10:00:00Z',
          content: '<USER_REQUEST>\nCloudflare Pages で無料公開したい。データは intel-server に置く。\n</USER_REQUEST>',
        }),
      ].join('\n'),
      'utf8',
    );
    // System-only subagent conversation must be skipped
    fs.writeFileSync(
      path.join(subagentLog, 'transcript.jsonl'),
      JSON.stringify({
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-01T10:00:00Z',
        content: 'Internal subagent prompt',
      }),
      'utf8',
    );

    const convs = await scanLocalConversations({
      antigravityCliBrainDir: cliDir,
      antigravityIdeBrainDir: ideDir,
      includeOrca: false,
    });

    assert.equal(convs.length, 2);
    assert.equal(convs[0].source, 'antigravity_cli');
    assert.match(convs[0].title, /iPad mini 1st gen/);
    assert.equal(convs[0].turns.length, 2);
    assert.equal(convs[1].source, 'antigravity_ide');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
