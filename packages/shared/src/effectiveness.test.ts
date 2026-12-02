import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateProposalsEffectiveness,
  getProposalPriorityRank,
  sortProposalsByEffectiveness,
} from './effectiveness.js';
import type { ImprovementProposal, OrcaOverview, ProposalObservationRecord, Task } from './types.js';

function makeProposal(overrides: Partial<ImprovementProposal> = {}): ImprovementProposal {
  return {
    id: overrides.id ?? 'p-1',
    projectName: overrides.projectName ?? 'ProjectA',
    repoId: null,
    worktreeId: null,
    orcaSessionId: null,
    title: overrides.title ?? 'テスト改善案',
    category: overrides.category ?? 'reliability',
    severity: overrides.severity ?? 'major',
    issueEvidence: overrides.issueEvidence ?? '自動テストで不具合を検出',
    problem: 'テスト用の課題説明',
    memoryBasis: [],
    options: [
      {
        id: 'opt-1',
        label: '最小修正案',
        summary: '原因箇所だけ修正する',
        pros: '安全',
        cons: '範囲が狭い',
        specInstruction: '最小修正する',
      },
    ],
    selectedOptionId: 'opt-1',
    selectedBy: 'auto',
    selectionReason: '自動選択',
    selectionConfidence: 85,
    selectionMemoryBasis: [],
    status: overrides.status ?? 'selected',
    linkedTaskId: overrides.linkedTaskId ?? null,
    executionSummary: null,
    effectiveness: overrides.effectiveness ?? null,
    model: 'inkling-2-mini',
    createdAt: overrides.createdAt ?? '2026-12-03T01:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-03T01:00:00.000Z',
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Task',
    memo: 'memo',
    status: overrides.status ?? 'done',
    agent: 'antigravity',
    maxIterations: 3,
    currentIteration: 1,
    autoStart: true,
    specOnly: false,
    projectSlug: overrides.projectSlug ?? null,
    localPath: null,
    githubUrl: null,
    orcaRepoId: null,
    orcaWorktreeId: null,
    orcaSessionId: null,
    orcaHandle: null,
    orcaSurface: null,
    specJson: null,
    specMarkdown: null,
    lastError: overrides.lastError ?? null,
    pendingUserFeedback: null,
    autoWatch: true,
    detectAfter: null,
    lastProcessedMemo: null,
    triageAction: null,
    triageReason: null,
    targetOrcaRepoName: overrides.targetOrcaRepoName ?? null,
    createdAt: '2026-12-03T01:00:00.000Z',
    updatedAt: '2026-12-03T01:00:00.000Z',
  };
}

test('proposals with no execution results remain unevaluated and never get high priority', () => {
  const proposals = [makeProposal({ id: 'p-new', projectName: 'BrandNewApp', category: 'ux' })];
  const observations: ProposalObservationRecord[] = [
    {
      id: 'obs-1',
      proposalId: 'p-new',
      projectName: 'BrandNewApp',
      category: 'ux',
      source: 'screen_ui',
      outcome: 'positive',
      summary: '画面で閲覧された',
      createdAt: '2026-12-03T02:00:00.000Z',
    },
  ];

  const ranked = evaluateProposalsEffectiveness({
    proposals,
    tasks: [],
    observations,
  });

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].effectiveness?.grade, 'unevaluated');
  assert.equal(ranked[0].effectiveness?.priorityTier, 'low');
  assert.equal(ranked[0].effectiveness?.score, null);
  assert.equal(ranked[0].effectiveness?.demoted, false);
  assert.ok((ranked[0].effectiveness?.basis.length ?? 0) > 0);
  assert.match(ranked[0].effectiveness!.basis[0], /未評価/);
});

test('high effectiveness sorts to top, unevaluated in lower middle, low effectiveness demotes to bottom', () => {
  const highProp = makeProposal({
    id: 'p-high',
    projectName: 'GoodApp',
    category: 'reliability',
    status: 'selected',
    updatedAt: '2026-12-03T01:00:00.000Z',
  });
  const unevalProp = makeProposal({
    id: 'p-uneval',
    projectName: 'UnseenApp',
    category: 'feature',
    status: 'selected',
    updatedAt: '2026-12-03T03:00:00.000Z', // newer timestamp, but still must rank below high!
  });
  const lowProp = makeProposal({
    id: 'p-low',
    projectName: 'FlakyApp',
    category: 'workflow',
    status: 'failed',
    updatedAt: '2026-12-03T04:00:00.000Z', // newest timestamp, must still demote to bottom!
  });

  const tasks = [
    makeTask({ id: 't-good-1', targetOrcaRepoName: 'GoodApp', status: 'done' }),
    makeTask({ id: 't-good-2', targetOrcaRepoName: 'GoodApp', status: 'done' }),
    makeTask({ id: 't-bad-1', targetOrcaRepoName: 'FlakyApp', status: 'failed', lastError: 'build failed' }),
  ];

  const orcaOverview: OrcaOverview = {
    projects: [
      {
        repoId: 'r-good',
        name: 'GoodApp',
        path: 'D:\\AI\\Projects\\GoodApp',
        kind: 'git',
        description: null,
        remoteUrl: null,
        activeAgentCount: 0,
        attentionCount: 0,
        totalAgentCount: 1,
        lastActivityAt: 1000,
        worktrees: [
          {
            worktreeId: 'w1',
            repoId: 'r-good',
            repo: 'GoodApp',
            path: 'D:\\AI\\Projects\\GoodApp',
            branch: 'main',
            displayName: 'main',
            workspaceStatus: 'active',
            comment: '',
            isMainWorktree: true,
            isActive: true,
            unread: false,
            lastActivityAt: 1000,
            agents: [
              {
                orcaSessionId: 's1',
                kind: 'chat',
                agent: 'antigravity',
                state: 'done',
                worktreeId: 'w1',
                repoId: 'r-good',
                repo: 'GoodApp',
                workspace: 'main',
                title: 'GoodApp',
                lastPrompt: null,
                lastAssistantMessage: null,
                replyTarget: null,
                canReply: false,
                needsAttention: false,
                attentionReason: null,
                autoTest: {
                  status: 'passed',
                  canAutoTest: true,
                  judgmentReason: 'ok',
                  summary: '全テスト合格',
                  bugs: [],
                  reportedToOrca: false,
                  reportRound: 0,
                  commandSummary: ['npm test'],
                  messageHash: 'h1',
                  updatedAt: '2026-12-03T02:00:00.000Z',
                },
                unread: false,
                updatedAt: 1000,
              },
            ],
          },
        ],
      },
    ],
    inboxQuestions: [],
    totalProjects: 1,
    activeAgents: 0,
    attentionCount: 0,
    updatedAt: '2026-12-03T02:00:00.000Z',
  };

  const ranked = evaluateProposalsEffectiveness({
    proposals: [lowProp, unevalProp, highProp],
    tasks,
    orcaOverview,
  });

  assert.deepEqual(
    ranked.map((p) => p.id),
    ['p-high', 'p-uneval', 'p-low'],
  );

  assert.equal(ranked[0].effectiveness?.grade, 'high');
  assert.equal(ranked[0].effectiveness?.priorityTier, 'high');
  assert.equal(ranked[0].effectiveness?.demoted, false);
  assert.ok((ranked[0].effectiveness?.score ?? 0) >= 70);
  assert.ok(ranked[0].effectiveness?.basis.some((b) => b.includes('画面・自動テスト観測')));

  assert.equal(ranked[1].effectiveness?.grade, 'unevaluated');
  assert.equal(ranked[1].effectiveness?.priorityTier, 'low');

  assert.equal(ranked[2].effectiveness?.grade, 'low');
  assert.equal(ranked[2].effectiveness?.priorityTier, 'demoted');
  assert.equal(ranked[2].effectiveness?.demoted, true);
  assert.ok(ranked[2].effectiveness?.basis.some((b) => b.includes('自動降格')));
  assert.ok(getProposalPriorityRank(ranked[0]) < getProposalPriorityRank(ranked[1]));
  assert.ok(getProposalPriorityRank(ranked[1]) < getProposalPriorityRank(ranked[2]));
});

test('accumulating execution results and screen observations automatically updates priority', () => {
  const proposal = makeProposal({ id: 'p-dyn', projectName: 'DynApp', category: 'automation' });

  // Before execution history: unevaluated
  const before = evaluateProposalsEffectiveness({
    proposals: [proposal],
    tasks: [],
  });
  assert.equal(before[0].effectiveness?.grade, 'unevaluated');
  assert.equal(before[0].effectiveness?.priorityTier, 'low');

  // After successful execution + positive screen observation: promoted to high
  const afterSuccess = evaluateProposalsEffectiveness({
    proposals: [proposal],
    tasks: [makeTask({ id: 't-dyn', targetOrcaRepoName: 'DynApp', status: 'done' })],
    observations: [
      {
        id: 'obs-pos',
        proposalId: 'p-dyn',
        projectName: 'DynApp',
        category: 'automation',
        source: 'screen_ui',
        outcome: 'positive',
        summary: '画面上で改善効果を確認',
        createdAt: '2026-12-03T03:00:00.000Z',
      },
    ],
  });
  assert.equal(afterSuccess[0].effectiveness?.grade, 'high');
  assert.equal(afterSuccess[0].effectiveness?.priorityTier, 'high');
  assert.ok(afterSuccess[0].effectiveness?.basis.some((b) => b.includes('画面上の観測結果')));

  // After repeated failures + negative screen observation: demoted
  const afterFailure = evaluateProposalsEffectiveness({
    proposals: [proposal],
    tasks: [
      makeTask({ id: 't-dyn-f1', targetOrcaRepoName: 'DynApp', status: 'failed', lastError: 'error 1' }),
      makeTask({ id: 't-dyn-f2', targetOrcaRepoName: 'DynApp', status: 'failed', lastError: 'error 2' }),
    ],
    observations: [
      {
        id: 'obs-neg',
        proposalId: 'p-dyn',
        projectName: 'DynApp',
        category: 'automation',
        source: 'screen_ui',
        outcome: 'negative',
        summary: '画面上で改善効果なし',
        createdAt: '2026-12-03T04:00:00.000Z',
      },
    ],
  });
  assert.equal(afterFailure[0].effectiveness?.grade, 'low');
  assert.equal(afterFailure[0].effectiveness?.priorityTier, 'demoted');
  assert.equal(afterFailure[0].effectiveness?.demoted, true);

  // sortProposalsByEffectiveness preserves priority order directly
  const sorted = sortProposalsByEffectiveness([afterFailure[0], before[0], afterSuccess[0]]);
  assert.equal(sorted[0].effectiveness?.priorityTier, 'high');
  assert.equal(sorted[1].effectiveness?.grade, 'unevaluated');
  assert.equal(sorted[2].effectiveness?.priorityTier, 'demoted');
});
