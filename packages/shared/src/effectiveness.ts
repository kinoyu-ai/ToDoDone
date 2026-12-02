import type {
  ImprovementProposal,
  ImprovementProposalCategory,
  OrcaOverview,
  ProposalEffectivenessEvaluation,
  ProposalEffectivenessGrade,
  ProposalObservationRecord,
  ProposalPriorityTier,
  Task,
  TaskIteration,
} from './types.js';

export interface EffectivenessEvaluationInput {
  proposals: ImprovementProposal[];
  tasks: Task[];
  iterationsByTaskId?: Record<string, TaskIteration[]>;
  orcaOverview?: OrcaOverview | null;
  observations?: ProposalObservationRecord[];
  nowIso?: string;
}

const CATEGORY_JA: Record<ImprovementProposalCategory, string> = {
  ux: '体験・UI',
  automation: '自動化',
  reliability: '安定性',
  workflow: '運用効率',
  feature: '新機能',
};

function normProject(name?: string | null): string {
  return (name || '').trim().toLowerCase();
}

interface WeightedSample {
  weight: number;
  value: number; // 0..100
}

function weightedAverage(samples: WeightedSample[]): number | null {
  let totalWeight = 0;
  let weightedSum = 0;
  for (const s of samples) {
    if (!Number.isFinite(s.weight) || s.weight <= 0) continue;
    totalWeight += s.weight;
    weightedSum += s.value * s.weight;
  }
  if (totalWeight <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(weightedSum / totalWeight)));
}

function taskMatchesProject(task: Task, projectKey: string): boolean {
  if (!projectKey) return false;
  const candidates = [task.targetOrcaRepoName, task.projectSlug, task.title]
    .map(normProject)
    .filter(Boolean);
  return candidates.some((c) => c === projectKey || c.includes(projectKey) || projectKey.includes(c));
}

function classifyExecutionScore(
  score: number,
): {
  grade: ProposalEffectivenessGrade;
  priorityTier: ProposalPriorityTier;
  demoted: boolean;
} {
  if (score >= 70) {
    return { grade: 'high', priorityTier: 'high', demoted: false };
  }
  if (score >= 45) {
    return { grade: 'medium', priorityTier: 'medium', demoted: false };
  }
  return { grade: 'low', priorityTier: 'demoted', demoted: true };
}

/**
 * Returns deterministic priority rank for automatic list sorting (smaller = higher in list):
 *   0: high priority (high effectiveness)
 *   1: medium priority (medium effectiveness)
 *   2: unevaluated (no execution results yet; NEVER high priority)
 *   3: demoted (low effectiveness automatically demoted to bottom)
 */
export function getProposalPriorityRank(proposal: ImprovementProposal): number {
  const eff = proposal.effectiveness;
  if (!eff || eff.grade === 'unevaluated') return 2;
  if (eff.priorityTier === 'high' || eff.grade === 'high') return 0;
  if (eff.priorityTier === 'medium' || eff.grade === 'medium') return 1;
  if (eff.demoted || eff.priorityTier === 'demoted' || eff.grade === 'low') return 3;
  return 2;
}

/**
 * Sorts improvement proposals automatically by evaluated effectiveness & priority:
 * High -> Medium -> Unevaluated -> Demoted (Low), breaking ties by score, sample count, and recency.
 */
export function sortProposalsByEffectiveness(
  proposals: ImprovementProposal[],
): ImprovementProposal[] {
  return [...proposals].sort((a, b) => {
    const rankDiff = getProposalPriorityRank(a) - getProposalPriorityRank(b);
    if (rankDiff !== 0) return rankDiff;

    const scoreA = a.effectiveness?.score ?? -1;
    const scoreB = b.effectiveness?.score ?? -1;
    if (scoreA !== scoreB) return scoreB - scoreA;

    const samplesA = a.effectiveness?.evaluatedSamples ?? 0;
    const samplesB = b.effectiveness?.evaluatedSamples ?? 0;
    if (samplesA !== samplesB) return samplesB - samplesA;

    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/**
 * Automatically evaluates the effectiveness and priority of every improvement proposal
 * from accumulated past execution outcomes and on-screen / runtime observation signals,
 * and returns a new array already sorted by priority.
 */
export function evaluateProposalsEffectiveness(
  input: EffectivenessEvaluationInput,
): ImprovementProposal[] {
  const {
    proposals,
    tasks,
    iterationsByTaskId = {},
    orcaOverview = null,
    observations = [],
    nowIso = new Date().toISOString(),
  } = input;

  const taskById = new Map<string, Task>();
  for (const t of tasks) {
    taskById.set(t.id, t);
  }

  // Pre-collect Orca auto-test screen/runtime observations per project
  const orcaAutoTestByProject = new Map<
    string,
    { passed: number; failed: number; summaries: string[] }
  >();
  if (orcaOverview?.projects) {
    for (const proj of orcaOverview.projects) {
      if (proj.name === '~') continue;
      const key = normProject(proj.name);
      const entry = orcaAutoTestByProject.get(key) ?? { passed: 0, failed: 0, summaries: [] };
      for (const wt of proj.worktrees) {
        for (const ag of wt.agents) {
          if (!ag.autoTest) continue;
          if (ag.autoTest.status === 'passed') {
            entry.passed += 1;
            if (ag.autoTest.summary) entry.summaries.push(`合格: ${ag.autoTest.summary.slice(0, 60)}`);
          } else if (ag.autoTest.status === 'bug_found' || ag.autoTest.status === 'error') {
            entry.failed += 1;
            if (ag.autoTest.summary) entry.summaries.push(`不具合: ${ag.autoTest.summary.slice(0, 60)}`);
          }
        }
      }
      if (entry.passed > 0 || entry.failed > 0) {
        orcaAutoTestByProject.set(key, entry);
      }
    }
  }

  const evaluated = proposals.map((proposal): ImprovementProposal => {
    const projKey = normProject(proposal.projectName);
    const execSamples: WeightedSample[] = [];
    const obsSamples: WeightedSample[] = [];
    const basis: string[] = [];

    let directExecCount = 0;
    let directSuccessCount = 0;
    let historySuccessCount = 0;
    let historyFailCount = 0;
    let historyDismissCount = 0;
    let taskDoneCount = 0;
    let taskFailCount = 0;

    // 1. Direct execution result on this proposal itself (highest weight)
    if (proposal.status === 'applied') {
      execSamples.push({ weight: 3.0, value: 95 });
      directExecCount += 1;
      directSuccessCount += 1;
    } else if (proposal.status === 'failed') {
      execSamples.push({ weight: 3.0, value: 10 });
      directExecCount += 1;
    } else if (proposal.status === 'dismissed') {
      execSamples.push({ weight: 2.0, value: 20 });
      directExecCount += 1;
    }

    // Linked task execution & runtime/screen probe observations
    const linkedTask = proposal.linkedTaskId ? taskById.get(proposal.linkedTaskId) : undefined;
    if (linkedTask) {
      if (linkedTask.status === 'done' && proposal.status !== 'applied') {
        execSamples.push({ weight: 3.0, value: 95 });
        directExecCount += 1;
        directSuccessCount += 1;
      } else if (
        (linkedTask.status === 'failed' || linkedTask.status === 'blocked') &&
        proposal.status !== 'failed'
      ) {
        execSamples.push({ weight: 3.0, value: 15 });
        directExecCount += 1;
      }
      const iters = iterationsByTaskId[linkedTask.id] ?? [];
      for (const iter of iters) {
        if (iter.testReport) {
          obsSamples.push({
            weight: 2.0,
            value: iter.testReport.overallPassed ? 95 : 15,
          });
        }
        if (iter.feedback) {
          obsSamples.push({
            weight: 2.0,
            value: iter.feedback.passed ? 95 : 20,
          });
        }
      }
    }

    // 2. Accumulated past execution results from peer proposals (same project and/or category)
    for (const peer of proposals) {
      if (peer.id === proposal.id) continue;
      const sameProject = projKey !== '' && normProject(peer.projectName) === projKey;
      const sameCategory = peer.category === proposal.category;
      if (!sameProject && !sameCategory) continue;

      const weight = sameProject && sameCategory ? 2.0 : sameProject ? 1.4 : 0.9;

      if (peer.status === 'applied') {
        execSamples.push({ weight, value: 92 });
        historySuccessCount += 1;
      } else if (peer.status === 'failed') {
        execSamples.push({ weight, value: 12 });
        historyFailCount += 1;
      } else if (peer.status === 'dismissed') {
        execSamples.push({ weight: weight * 0.85, value: 22 });
        historyDismissCount += 1;
      }

      // Include runtime/screen verification from peer linked task iterations
      if (peer.linkedTaskId) {
        const peerIters = iterationsByTaskId[peer.linkedTaskId] ?? [];
        for (const iter of peerIters) {
          if (iter.testReport) {
            obsSamples.push({
              weight: weight * 0.8,
              value: iter.testReport.overallPassed ? 90 : 20,
            });
          }
        }
      }
    }

    // 3. Accumulated past task execution results for the same project
    for (const task of tasks) {
      if (proposal.linkedTaskId && task.id === proposal.linkedTaskId) continue;
      if (!taskMatchesProject(task, projKey)) continue;
      if (task.status === 'done') {
        execSamples.push({ weight: 1.0, value: 88 });
        taskDoneCount += 1;
      } else if (task.status === 'failed' || task.status === 'blocked') {
        const isRestartNotice =
          typeof task.lastError === 'string' &&
          /(?:サーバー再起動|中断されました|キャンセル|cancelled)/i.test(task.lastError);
        if (!isRestartNotice) {
          execSamples.push({ weight: 1.0, value: 18 });
          taskFailCount += 1;
        }
      }

      const iters = iterationsByTaskId[task.id] ?? [];
      for (const iter of iters) {
        if (iter.testReport) {
          obsSamples.push({
            weight: 0.7,
            value: iter.testReport.overallPassed ? 88 : 22,
          });
        }
      }
    }

    // 4. On-screen / UI observation records (user & screen verification signals)
    let positiveScreenObs = 0;
    let negativeScreenObs = 0;
    let neutralScreenObs = 0;
    for (const obs of observations) {
      const sameProposal = obs.proposalId === proposal.id;
      const sameProject = projKey !== '' && normProject(obs.projectName) === projKey;
      const sameCategory = obs.category === proposal.category;
      if (!sameProposal && !sameProject && !sameCategory) continue;

      const weight = sameProposal ? 2.4 : sameProject && sameCategory ? 1.3 : sameProject ? 0.9 : 0.6;
      if (obs.outcome === 'positive') {
        obsSamples.push({ weight, value: 94 });
        positiveScreenObs += 1;
      } else if (obs.outcome === 'negative') {
        obsSamples.push({ weight, value: 14 });
        negativeScreenObs += 1;
      } else {
        obsSamples.push({ weight: weight * 0.5, value: 50 });
        neutralScreenObs += 1;
      }
    }

    // Live Orca project auto-test observations
    const orcaObs = orcaAutoTestByProject.get(projKey);
    if (orcaObs) {
      for (let i = 0; i < orcaObs.passed; i++) {
        obsSamples.push({ weight: 0.9, value: 90 });
      }
      for (let i = 0; i < orcaObs.failed; i++) {
        obsSamples.push({ weight: 0.9, value: 20 });
      }
    }

    const totalExecCount =
      directExecCount + historySuccessCount + historyFailCount + historyDismissCount + taskDoneCount + taskFailCount;
    const totalObsCount =
      obsSamples.length;

    // Criterion 4: Proposals with NO execution results MUST remain 'unevaluated' and NEVER get high priority.
    if (totalExecCount === 0) {
      const unevalBasis = [
        '過去の実行結果がまだ蓄積されていないため「未評価」です（高優先度にはなりません）。',
      ];
      if (orcaObs) {
        unevalBasis.push(
          `画面・自動テスト観測参考: 合格 ${orcaObs.passed}件 / 不具合 ${orcaObs.failed}件（実行結果の蓄積後に評価へ反映）`,
        );
      } else if (positiveScreenObs + negativeScreenObs + neutralScreenObs > 0) {
        unevalBasis.push(
          `画面観測 ${positiveScreenObs + negativeScreenObs + neutralScreenObs}件を記録済み（実行結果の蓄積後に評価へ反映）`,
        );
      }
      const evaluation: ProposalEffectivenessEvaluation = {
        grade: 'unevaluated',
        priorityTier: 'low',
        score: null,
        evaluatedSamples: 0,
        executionSuccessRate: null,
        observedPassRate: totalObsCount > 0 ? weightedAverage(obsSamples) : null,
        demoted: false,
        basis: unevalBasis,
        updatedAt: nowIso,
      };
      return {
        ...proposal,
        effectiveness: evaluation,
      };
    }

    const executionSuccessRate = weightedAverage(execSamples) ?? 50;
    const observedPassRate = weightedAverage(obsSamples);

    let score =
      observedPassRate !== null
        ? Math.round(executionSuccessRate * 0.65 + observedPassRate * 0.35)
        : executionSuccessRate;

    // Modest bump for verified critical/major bugs only when not low-effectiveness
    if ((proposal.severity === 'critical' || proposal.severity === 'major') && score >= 50) {
      score = Math.min(100, score + 4);
    }
    score = Math.max(0, Math.min(100, score));

    const { grade, priorityTier, demoted } = classifyExecutionScore(score);

    // Build clear, human-readable basis (Criterion 6)
    if (directExecCount > 0) {
      basis.push(
        `この案の実行結果: ${
          proposal.status === 'applied' || directSuccessCount > 0
            ? '反映・完了（高評価）'
            : proposal.status === 'failed'
              ? '実行エラー（低評価）'
              : '見送り・不採用（低評価）'
        }`,
      );
    }
    const peerTotal = historySuccessCount + historyFailCount + historyDismissCount;
    if (peerTotal > 0) {
      const catLabel = CATEGORY_JA[proposal.category] ?? proposal.category;
      basis.push(
        `類似・過去改善案の実行履歴（${proposal.projectName} / ${catLabel}）: 反映 ${historySuccessCount}件 · 失敗 ${historyFailCount}件 · 見送り ${historyDismissCount}件`,
      );
    }
    if (taskDoneCount + taskFailCount > 0) {
      basis.push(
        `対象プロジェクトの過去タスク実行結果: 完了 ${taskDoneCount}件 / 失敗・中断 ${taskFailCount}件`,
      );
    }
    if (positiveScreenObs + negativeScreenObs + neutralScreenObs > 0) {
      basis.push(
        `画面上の観測結果: 効果あり ${positiveScreenObs}件 · 中立 ${neutralScreenObs}件 · 低効果 ${negativeScreenObs}件`,
      );
    }
    if (orcaObs) {
      basis.push(
        `画面・自動テスト観測（${proposal.projectName}）: 合格 ${orcaObs.passed}件 / 不具合 ${orcaObs.failed}件`,
      );
    }
    if (demoted) {
      basis.push('効果スコアが基準未満のため、一覧の下位へ自動降格しました。');
    }

    const evaluation: ProposalEffectivenessEvaluation = {
      grade,
      priorityTier,
      score,
      evaluatedSamples: totalExecCount + totalObsCount,
      executionSuccessRate,
      observedPassRate,
      demoted,
      basis: basis.slice(0, 4),
      updatedAt: nowIso,
    };

    return {
      ...proposal,
      effectiveness: evaluation,
    };
  });

  return sortProposalsByEffectiveness(evaluated);
}
