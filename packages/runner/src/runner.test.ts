import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '@tododone/shared';
import { resolveUniqueProjectDir, scaffoldProjectRepository } from './git.js';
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
