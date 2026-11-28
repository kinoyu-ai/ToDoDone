import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonObject,
  extractQuestionFromMessage,
  normalizeSpecDocument,
  normalizeSpecFeedback,
  normalizeTriageDecision,
  renderSpecMarkdown,
  sanitizeSlug,
} from './prompts.js';
import { EMPTY_ORCA_OVERVIEW } from './types.js';

test('extractJsonObject strips think blocks and markdown fences', () => {
  const raw = `<think>
Let me plan the JSON output carefully. {not real}
</think>
Here is the spec:
\`\`\`json
{
  "projectSlug": "focus-timer",
  "title": "集中タイマー",
  "acceptanceCriteria": ["開始できる", "終了を通知する",]
}
\`\`\``;

  const parsed = extractJsonObject<{ projectSlug: string; title: string; acceptanceCriteria: string[] }>(raw);
  assert.equal(parsed.projectSlug, 'focus-timer');
  assert.equal(parsed.title, '集中タイマー');
  assert.deepEqual(parsed.acceptanceCriteria, ['開始できる', '終了を通知する']);
});

test('sanitizeSlug normalizes unsafe characters and falls back cleanly', () => {
  assert.equal(sanitizeSlug('  My Cool_App!! 2026  '), 'my-cool-app-2026');
  assert.equal(sanitizeSlug('../evil/path'), 'evil-path');
  assert.match(sanitizeSlug('日本語だけ', 'seed99'), /^project-/);
});

test('normalizeSpecFeedback enforces hard guard when tests fail', () => {
  const spec = normalizeSpecDocument(
    {
      projectSlug: 'memo-box',
      title: 'メモ箱',
      acceptanceCriteria: ['メモを追加できる', '再読み込みしても残る'],
    },
    'メモ箱',
    'メモ箱が欲しい',
  );

  const feedback = normalizeSpecFeedback(
    {
      passed: true,
      score: 98,
      summary: '良さそう',
      criteriaResults: [
        { criterion: 'メモを追加できる', met: true, note: 'OK' },
        { criterion: '再読み込みしても残る', met: true, note: 'OK' },
      ],
    },
    spec,
    false,
  );

  assert.equal(feedback.passed, false);
  assert.ok(feedback.score <= 79);
  assert.ok(feedback.feedbackForBuilder.length > 0);
});

test('renderSpecMarkdown includes checklist and original memo', () => {
  const spec = normalizeSpecDocument({ title: '読書ログ', projectSlug: 'reading-log' }, '読書ログ', '読んだ本を記録したい');
  const md = renderSpecMarkdown(spec, '読んだ本を記録したい');
  assert.match(md, /# 読書ログ/);
  assert.match(md, /- \[ \] \(1\)/);
  assert.match(md, /読んだ本を記録したい/);
});

test('normalizeTriageDecision falls back to new_project when target IDs are invalid', () => {
  const decision = normalizeTriageDecision(
    {
      action: 'existing_project',
      targetRepoId: 'non-existent-repo',
      reason: '既存プロジェクトっぽい',
    },
    EMPTY_ORCA_OVERVIEW,
    '新しいメモアプリが欲しい',
  );
  assert.equal(decision.action, 'new_project');
  assert.equal(decision.targetRepoId, null);
});

test('extractQuestionFromMessage parses numbered options and question summary', () => {
  const sample = [
    '### 次にどう進めましょうか？',
    '',
    '1. **ルーター直結（Stationモード）** を今すぐ実装する（おすすめ）',
    '2. **子機ルーター経由のブリッジ** 向けに最適化する',
    '',
    'どちらで進めましょうか？',
  ].join('\n');
  const extracted = extractQuestionFromMessage(sample);
  assert.ok(extracted);
  assert.match(extracted.summary, /どちらで進めましょうか/);
  assert.equal(extracted.options.length, 2);
  assert.equal(extracted.options[0].recommended, true);
  assert.match(extracted.options[0].label, /ルーター直結/);
});
