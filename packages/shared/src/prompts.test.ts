import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoSelectOptionUserPrompt,
  buildDistillConversationsUserPrompt,
  buildImprovementProposalsUserPrompt,
  buildSpecUserPrompt,
  extractCommandsFromMessage,
  extractHumanActionHeuristic,
  extractJsonObject,
  extractProposalNoIssueReason,
  extractQuestionFromMessage,
  formatMem0ContextBlock,
  isDangerousCommand,
  normalizeAutoOptionSelection,
  normalizeAutoTestEvaluation,
  normalizeAutoTestJudgment,
  normalizeDistilledFacts,
  normalizeHumanActionPlan,
  normalizeImprovementProposals,
  normalizeSpecDocument,
  normalizeSpecFeedback,
  normalizeTriageDecision,
  renderSpecMarkdown,
  sanitizePromptForOrca,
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

test('normalizeHumanActionPlan normalizes device_action steps and guarantees completion tap option', () => {
  const plan = normalizeHumanActionPlan(
    {
      needsHumanAction: true,
      kind: 'device_action',
      headline: 'Tello起動とWi-Fi接続',
      summary: '実機テストを始めるため、ドローンの電源を入れてPCからWi-Fi接続してください。',
      steps: [
        { target: 'Tello本体', instruction: '電源ボタンを押して起動する' },
        { target: 'PC', instruction: 'Wi-Fi一覧から TELLO-XXXXXX を選んで接続する' },
      ],
      options: [],
    },
    'hash1234',
    'fallback',
    'qwen3-8b',
    'llm',
  );
  assert.equal(plan.needsHumanAction, true);
  assert.equal(plan.kind, 'device_action');
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].target, 'Tello本体');
  assert.ok(plan.options.length >= 2);
  assert.equal(plan.options[0].recommended, true);
  assert.equal(plan.source, 'llm');
});

test('extractHumanActionHeuristic detects PC and physical device steps without LLM', () => {
  const reply = [
    '準備が整いました！実機テストに進むため、以下をお願いします。',
    '- Tello本体の電源を入れて起動してください',
    '- Windows PC の Wi-Fi を TELLO-123456 に接続してください',
  ].join('\n');
  const plan = extractHumanActionHeuristic(reply, 'h999');
  assert.ok(plan);
  assert.equal(plan.needsHumanAction, true);
  assert.equal(plan.kind, 'device_action');
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.steps[0].target, 'Tello本体');
  assert.equal(plan.steps[1].target, 'PC');
  assert.equal(plan.source, 'heuristic');
});

test('normalizeAutoTestJudgment blocks auto-test when project has no runnable checks', () => {
  const res = normalizeAutoTestJudgment(
    { canAutoTest: true, reason: 'テストできそう', focusCheck: '動作確認' },
    { exists: true, detectedKind: 'unknown', hasRunnableTests: false, availableChecks: [], sampleFiles: [] },
  );
  assert.equal(res.canAutoTest, false);
});

test('normalizeAutoTestEvaluation enforces hard fail guard and synthesizes bug report', () => {
  const evalRes = normalizeAutoTestEvaluation(
    { passed: true, summary: '問題なさそう', bugs: [] },
    {
      overallPassed: false,
      detectedKind: 'node',
      commands: [
        {
          label: 'test',
          command: 'npm test',
          exitCode: 1,
          passed: false,
          durationMs: 420,
          stdout: '',
          stderr: 'AssertionError: expected 2 to equal 3',
        },
      ],
      runtimeProbe: { kind: 'none', notes: '' },
      filesSummary: ['package.json'],
      readmeExcerpt: '',
      executedAt: new Date().toISOString(),
    },
  );
  assert.equal(evalRes.passed, false);
  assert.equal(evalRes.bugs.length, 1);
  assert.match(evalRes.reportForOrca, /不具合/);
});

test('formatMem0ContextBlock deduplicates memories and injects into spec prompt', () => {
  const ctx = formatMem0ContextBlock([
    { id: '1', memory: 'iPad mini 1st gen (iOS 9) 互換を重視する', metadata: { project: 'ToDoDone' } },
    { id: '2', memory: 'iPad mini 1st gen (iOS 9) 互換を重視する' },
    { id: '3', memory: 'GitHub は private リポジトリで作成する' },
  ]);
  assert.match(ctx, /過去の記憶 \(Mem0/);
  assert.match(ctx, /\[ToDoDone\] iPad mini 1st gen/);
  assert.match(ctx, /GitHub は private/);
  const prompt = buildSpecUserPrompt('メモアプリ', 'シンプルなUIで作って', ctx);
  assert.match(prompt, /過去の記憶 \(Mem0/);
  assert.match(prompt, /シンプルなUIで作って/);
});

test('normalizeDistilledFacts deduplicates and validates categories', () => {
  const facts = normalizeDistilledFacts({
    facts: [
      { memory: 'iPad mini 1st gen (iOS 9) で動くUIを重視する', category: 'preference', project: 'ToDoDone', confidence: 92 },
      { memory: 'iPad mini 1st gen (iOS 9) で動くUIを重視する', category: 'preference', project: 'ToDoDone', confidence: 80 },
      { memory: 'intel-server-LZ 上で ToDoDone と Mem0 を常駐運用している', category: 'environment', project: 'ToDoDone', confidence: 110 },
      { memory: '短すぎ', category: 'invalid' },
    ],
  });
  assert.equal(facts.length, 2);
  assert.equal(facts[0].category, 'preference');
  assert.equal(facts[1].confidence, 100);
  const prompt = buildDistillConversationsUserPrompt([
    {
      id: 'ag-cli:1',
      source: 'antigravity_cli',
      project: 'ToDoDone',
      title: 'テスト会話',
      updatedAt: '2026-12-02T00:00:00Z',
      contentHash: 'abc',
      turnCount: 2,
      turns: [{ role: 'user', text: '自動でテストしてほしい' }],
    },
  ]);
  assert.match(prompt, /ToDoDone/);
  assert.match(prompt, /自動でテストしてほしい/);
});

test('normalizeImprovementProposals enforces major-issue gate, >=2 options, and avoids duplicate titles', () => {
  const drafts = normalizeImprovementProposals(
    {
      proposals: [
        {
          projectName: 'ToDoDone',
          title: '既存の改善案',
          category: 'reliability',
          severity: 'major',
          issueEvidence: '自動テストで失敗が継続している',
          problem: '重複なので除外されるべき',
          options: [{ id: 'a', label: '案A', summary: '説明A', pros: '利点', cons: '欠点', specInstruction: '指示A' }],
        },
        {
          projectName: 'ToDoDone',
          title: 'あると便利な微調整案',
          category: 'ux',
          severity: 'minor',
          issueEvidence: '見た目を少し良くできる',
          problem: '軽微な改善なので除外されるべき',
          options: [{ id: 'a', label: '案A', summary: '説明A', pros: '利点', cons: '欠点', specInstruction: '指示A' }],
        },
        {
          projectName: 'ToDoDone',
          title: '根拠なしの重大扱い案',
          category: 'reliability',
          severity: 'major',
          issueEvidence: '',
          problem: '具体的根拠がないため除外されるべき',
          options: [{ id: 'a', label: '案A', summary: '説明A', pros: '利点', cons: '欠点', specInstruction: '指示A' }],
        },
        {
          projectName: 'ToDoDone',
          title: '設定同期の不整合で保存値が戻る不具合',
          category: 'reliability',
          severity: 'major',
          issueEvidence: '自動テスト bug_found: 設定保存後にリロードすると既定値へ戻る',
          problem: '設定変更が永続化されず画面表示と不整合が起きている',
          memoryBasis: ['設定の整合性を重視'],
          options: [
            { id: 'opt-1', label: '保存直後にサーバー値で同期する', summary: '保存結果で画面を最新化する', pros: '不整合を確実に解消', cons: '確認が必要', specInstruction: '設定保存後にサーバー側の最新状態と画面を一致させてください。' },
          ],
        },
      ],
    },
    EMPTY_ORCA_OVERVIEW,
    ['既存の改善案'],
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].title, '設定同期の不整合で保存値が戻る不具合');
  assert.equal(drafts[0].severity, 'major');
  assert.ok(drafts[0].issueEvidence);
  assert.ok(drafts[0].options.length >= 2);

  // Empty result when no major bugs or inconsistencies exist
  const emptyRaw = {
    noIssueReason: '現在、対応が必要な大きなバグや不整合は確認されませんでした。',
    proposals: [],
  };
  assert.equal(normalizeImprovementProposals(emptyRaw, EMPTY_ORCA_OVERVIEW, []).length, 0);
  assert.equal(
    extractProposalNoIssueReason(emptyRaw),
    '現在、対応が必要な大きなバグや不整合は確認されませんでした。',
  );

  // Relaxed mode allows minor proposals when explicitly disabled
  const relaxed = normalizeImprovementProposals(
    {
      proposals: [
        {
          projectName: 'ToDoDone',
          title: 'ちょっとした便利機能',
          category: 'feature',
          severity: 'minor',
          problem: 'あると便利',
          options: [],
        },
      ],
    },
    EMPTY_ORCA_OVERVIEW,
    [],
    { onlyMajorIssues: false },
  );
  assert.equal(relaxed.length, 1);

  const prompt = buildImprovementProposalsUserPrompt({
    memories: [{ id: 'm1', memory: '確認なしで自動テストしたい' }],
    overview: EMPTY_ORCA_OVERVIEW,
    existingTitles: ['既存の改善案'],
    onlyMajorIssues: true,
  });
  assert.match(prompt, /確認なしで自動テストしたい/);
  assert.match(prompt, /未解決の大きなバグや重大な不整合/);
});

test('normalizeAutoOptionSelection enforces physical device_action safety guard', () => {
  const deviceResult = normalizeAutoOptionSelection(
    {
      canAutoSelect: true,
      selectedIndex: 0,
      confidence: 95,
      reason: '自動で進めたい',
      memoryBasis: ['自動化が好き'],
    },
    {
      mode: 'orca_question',
      projectName: 'tello-custom',
      headline: 'Telloの電源オン',
      contextSummary: 'ドローンの電源を入れてください',
      actionKind: 'device_action',
      options: [
        { label: '電源を入れた', recommended: true },
        { label: '後でやる' },
      ],
    },
  );
  assert.equal(deviceResult.canAutoSelect, false);
  assert.ok(deviceResult.safetyNote);

  const proposalResult = normalizeAutoOptionSelection(
    {
      canAutoSelect: false,
      selectedIndex: 99,
      confidence: 88,
      reason: 'おすすめ案に合致',
      memoryBasis: ['シンプルUI好み'],
    },
    {
      mode: 'proposal',
      projectName: 'ToDoDone',
      headline: 'UI改善',
      contextSummary: 'テスト',
      options: [
        { id: 'opt-1', label: '案1' },
        { id: 'opt-2', label: '案2', recommended: true },
      ],
    },
  );
  assert.equal(proposalResult.canAutoSelect, true);
  assert.equal(proposalResult.selectedIndex, 1);
  assert.equal(proposalResult.selectedOptionId, 'opt-2');
  const prompt = buildAutoSelectOptionUserPrompt({
    mode: 'proposal',
    projectName: 'ToDoDone',
    headline: 'UI改善',
    contextSummary: 'テスト',
    options: [{ id: 'opt-1', label: '案1' }],
  });
  assert.match(prompt, /改善案の選択肢自動決定/);
});

test('extractCommandsFromMessage extracts runnable commands and flags dangerous ones', () => {
  const reply = [
    '実装が完了しました。確認するには以下を実行してください:',
    '```powershell',
    '. .\\.tools\\env.ps1',
    'cargo test -- --nocapture',
    '```',
    'また、`npm run build` や `git reset --hard HEAD` も利用できます。',
    '```json',
    '{ "ok": true }',
    '```',
    'プレースホルダ `git checkout <branch>` や `AppStore.swift` は無視されます。',
  ].join('\n');

  const cmds = extractCommandsFromMessage(reply);
  assert.equal(cmds.length, 3);
  assert.equal(cmds[0].command, '. .\\.tools\\env.ps1; cargo test -- --nocapture');
  assert.equal(cmds[0].dangerous, false);
  assert.equal(cmds[1].command, 'npm run build');
  assert.equal(cmds[1].dangerous, false);
  assert.equal(cmds[2].command, 'git reset --hard HEAD');
  assert.equal(cmds[2].dangerous, true);
  assert.equal(isDangerousCommand('rm -rf /tmp/foo'), true);
  assert.equal(isDangerousCommand('npm test'), false);
});

test('completed judgment suppresses human action and auto-option replies (do nothing more)', () => {
  const plan = normalizeHumanActionPlan(
    {
      completed: true,
      needsHumanAction: false,
      kind: 'none',
      headline: '完了・対応不要',
      summary: 'すべて完了しました。追加対応は不要です。',
      options: [{ label: 'はい', value: 'はい' }],
    },
    'hash-done',
    '完了しました。確認するなら `npm test` を実行できます。',
  );
  assert.equal(plan.completed, true);
  assert.equal(plan.needsHumanAction, false);
  assert.equal(plan.options.length, 0);
  assert.equal(plan.commands?.length, 1);
  assert.equal(plan.commands?.[0].command, 'npm test');

  const heur = extractHumanActionHeuristic(
    'すべてのセットアップが完了しており、現時点で追加の対応や操作は不要です。',
    'hash-h',
  );
  assert.ok(heur);
  assert.equal(heur.completed, true);
  assert.equal(heur.needsHumanAction, false);

  const autoSel = normalizeAutoOptionSelection(
    {
      canAutoSelect: true,
      selectedIndex: 0,
      confidence: 92,
      reason: 'すでに完了しているため特になしを選択',
      memoryBasis: ['完了時は余計な変更をしない'],
    },
    {
      mode: 'orca_question',
      projectName: 'ToDoDone',
      headline: '追加の調整はありますか？',
      contextSummary: '実装完了後の任意確認',
      actionKind: 'question',
      options: [
        { label: '特になし・完了', detail: '追加の対応は不要です。このまま完了します。' },
        { label: 'さらに機能追加', detail: '追加機能を作る' },
      ],
    },
  );
  assert.equal(autoSel.completedNoAction, true);
  assert.equal(autoSel.canAutoSelect, false);
});

test('sanitizePromptForOrca removes auto-selection and Mem0 meta-noise while keeping clean prompt', () => {
  const dirtyReply = [
    '選択肢1：テスト追加なし・修正コードのみでコミットしてください',
    '',
    '（todoo が Mem0 の記憶に基づいて選択肢「修正のみでコミット」を自動選択しました: 過去発言に沿うため）',
  ].join('\n');
  assert.equal(
    sanitizePromptForOrca(dirtyReply),
    '選択肢1：テスト追加なし・修正コードのみでコミットしてください',
  );

  const dirtyProposalMemo = [
    '【自動改善案】改善案の効果測定と優先度付け',
    '選択した方針: 完全自動化を広げる',
    '',
    '効果の高い改善案を自動的に優先し、低効果の改善案は自動的に降格する。',
    '',
    '選定理由 (Mem0): ユーザーが「完全自動化を広げる」を選択しました。',
  ].join('\n');
  const cleanedMemo = sanitizePromptForOrca(dirtyProposalMemo);
  assert.ok(!/自動改善案/.test(cleanedMemo));
  assert.ok(!/Mem0/i.test(cleanedMemo));
  assert.ok(!/選択した方針/.test(cleanedMemo));
  assert.match(cleanedMemo, /効果の高い改善案を自動的に優先/);
});
