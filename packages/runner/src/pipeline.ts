import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOrcaFeedbackPrompt,
  buildOrcaInitialPrompt,
  renderSpecMarkdown,
  type AppSettings,
  type SpecDocument,
  type Task,
  type TaskEvent,
  type TaskIteration,
  type TaskStatus,
} from '@tododone/shared';
import { scaffoldProjectRepository, writeFeedbackFile } from './git.js';
import { evaluateSpecWithLocalLlm, generateSpecWithLocalLlm, type HubLlmProxy } from './llm.js';
import {
  getAgentState,
  launchOrcaAgent,
  registerRepoInOrca,
  sendFeedbackToOrcaAgent,
  updateWorktreeComment,
  waitForAgentTurnComplete,
} from './orca.js';
import { runAutomatedVerification } from './tester.js';

export interface PipelineReporter {
  patchTask: (taskId: string, patch: Partial<Task>) => void;
  logEvent: (taskId: string, level: TaskEvent['level'], phase: string, message: string) => void;
  upsertIteration: (iter: TaskIteration) => void;
  finishTask: (taskId: string, finalStatus: TaskStatus, error?: string | null) => void;
}

export async function executeTaskPipeline(params: {
  task: Task;
  settings: AppSettings;
  mode: 'full' | 'spec_only' | 'continue_feedback';
  userFeedback?: string;
  hubProxy?: HubLlmProxy;
  isCancelled: () => boolean;
  reporter: PipelineReporter;
}): Promise<void> {
  const { settings, mode, userFeedback, hubProxy, isCancelled, reporter } = params;
  let task: Task = { ...params.task };

  const patch = (p: Partial<Task>) => {
    task = { ...task, ...p };
    reporter.patchTask(task.id, p);
  };
  const log = (level: TaskEvent['level'], phase: string, message: string) => {
    reporter.logEvent(task.id, level, phase, message);
  };

  try {
    // ------------------------------------------------------------------
    // Phase 1: Pure Product Specification via Local LLM (no tech orders)
    // ------------------------------------------------------------------
    let spec: SpecDocument | null = task.specJson;
    let specMarkdown: string | null = task.specMarkdown;

    if (!spec) {
      patch({ status: 'specifying', lastError: null });
      log('info', 'specifying', 'ローカルLLMで仕様書（技術指定なしの純粋なプロダクト仕様）を作成しています...');

      const generated = await generateSpecWithLocalLlm(settings, task.title, task.memo, hubProxy);
      if (isCancelled()) return;

      spec = generated.spec;
      specMarkdown = generated.markdown;

      patch({
        title: spec.title,
        projectSlug: spec.projectSlug,
        specJson: spec,
        specMarkdown,
      });
      log(
        'success',
        'specifying',
        `仕様書を作成しました（モデル: ${generated.model} / スラッグ: ${spec.projectSlug} / 受け入れ条件 ${spec.acceptanceCriteria.length}件）。`,
      );

      if (mode === 'spec_only') {
        reporter.finishTask(task.id, 'draft', null);
        return;
      }
    } else if (!specMarkdown) {
      specMarkdown = renderSpecMarkdown(spec, task.memo);
      patch({ specMarkdown });
    }

    if (isCancelled()) return;

    // ------------------------------------------------------------------
    // Phase 2: Folder, Git init, GitHub Private Repo, Orca Registration
    // ------------------------------------------------------------------
    if (!task.localPath || !fs.existsSync(task.localPath)) {
      patch({ status: 'scaffolding' });
      log('info', 'scaffolding', 'プロジェクトフォルダとGit/GitHubリポジトリを作成しています...');

      const scaffold = await scaffoldProjectRepository({
        settings,
        rawSlug: task.projectSlug || spec.projectSlug,
        specMarkdown: specMarkdown!,
        originalMemo: task.memo,
        onLog: (m) => log('info', 'scaffolding', m),
      });

      if (isCancelled()) return;

      patch({
        projectSlug: scaffold.slug,
        localPath: scaffold.localPath,
        githubUrl: scaffold.githubUrl,
      });

      for (const warn of scaffold.warnings) {
        log('warn', 'scaffolding', warn);
      }
    } else {
      // Ensure SPEC.md is synced if the user edited the spec before running
      fs.writeFileSync(path.join(task.localPath, 'SPEC.md'), specMarkdown!, 'utf8');
    }

    if (!task.orcaWorktreeId) {
      log('info', 'scaffolding', 'Orcaに新規リポジトリを登録しています...');
      const registered = await registerRepoInOrca(task.localPath!);
      if (isCancelled()) return;

      patch({
        orcaRepoId: registered.repoId,
        orcaWorktreeId: registered.worktreeId,
      });
      log('success', 'scaffolding', `Orcaにリポジトリを登録しました (${registered.repoId})。`);
    }

    // ------------------------------------------------------------------
    // Phase 3: Build -> Automated Test -> Local LLM Spec Review Loop
    // ------------------------------------------------------------------
    let nextIteration = Math.max(1, task.currentIteration + 1);
    let pendingFeedbackText: string | null =
      mode === 'continue_feedback' && userFeedback ? userFeedback : null;
    let pendingFeedbackKind: TaskIteration['kind'] =
      pendingFeedbackText ? 'user_feedback' : nextIteration === 1 ? 'initial' : 'auto_feedback';
    let lastCriteriaResults = undefined as undefined | Array<{ criterion: string; met: boolean; note: string }>;

    const agentTimeoutMs = Math.max(2, settings.agentTimeoutMinutes) * 60_000;

    while (nextIteration <= task.maxIterations) {
      if (isCancelled()) return;

      const iterId = crypto.randomUUID();
      const startedAt = new Date().toISOString();
      const isInitial = nextIteration === 1 && !pendingFeedbackText;
      const phaseStatus: TaskStatus = isInitial ? 'building' : 'fixing';

      patch({ status: phaseStatus, currentIteration: nextIteration, lastError: null });

      let instructionSent = '';
      let baselineUpdatedAt = Date.now();
      if (task.orcaSessionId) {
        const prevState = await getAgentState(task.orcaSessionId);
        if (prevState?.updatedAt) {
          baselineUpdatedAt = Math.max(baselineUpdatedAt, prevState.updatedAt);
        }
      }

      let launchInfo: { surface: 'chat' | 'terminal'; handle: string; sessionId: string | null };

      if (isInitial) {
        instructionSent = buildOrcaInitialPrompt(spec);
        log(
          'info',
          'building',
          `イテレーション ${nextIteration}/${task.maxIterations}: Orca経由で ${task.agent} エージェントに仕様書ベースの制作を指示しています...`,
        );
        await updateWorktreeComment(
          task.orcaWorktreeId!,
          `ToDoDone: 仕様実装中 (Iter ${nextIteration}/${task.maxIterations})`,
          'in-progress',
        );
        launchInfo = await launchOrcaAgent({
          agent: task.agent,
          worktreeId: task.orcaWorktreeId!,
          prompt: instructionSent,
        });
      } else {
        const feedbackBody =
          pendingFeedbackText ||
          '元の仕様書（SPEC.md）の受け入れ条件をすべて満たし、自動テストが通る状態に仕上げてください。';
        const feedbackRelPath = writeFeedbackFile(
          task.localPath!,
          nextIteration,
          [
            `# 仕様フィードバック (イテレーション ${nextIteration})`,
            '',
            feedbackBody,
            '',
          ].join('\n'),
        );
        instructionSent = buildOrcaFeedbackPrompt(
          spec,
          nextIteration,
          feedbackRelPath,
          feedbackBody,
          lastCriteriaResults,
        );
        // Save full feedback prompt into the file passed via --body-file
        const fullPromptPath = path.join(task.localPath!, '.tododone', `prompt-iter-${nextIteration}.md`);
        fs.writeFileSync(fullPromptPath, instructionSent, 'utf8');

        log(
          'info',
          'fixing',
          `イテレーション ${nextIteration}/${task.maxIterations}: 仕様フィードバックをOrcaエージェントへ送信しています...`,
        );
        await updateWorktreeComment(
          task.orcaWorktreeId!,
          `ToDoDone: フィードバック対応中 (Iter ${nextIteration}/${task.maxIterations})`,
          'in-progress',
        );
        launchInfo = await sendFeedbackToOrcaAgent({
          agent: task.agent,
          worktreeId: task.orcaWorktreeId!,
          handle: task.orcaHandle,
          sessionId: task.orcaSessionId,
          subject: `ToDoDone 仕様フィードバック (Iter ${nextIteration})`,
          bodyFilePath: fullPromptPath,
          fallbackPrompt: instructionSent,
          onLog: (m) => log('warn', 'fixing', m),
        });
      }

      patch({
        orcaSurface: launchInfo.surface,
        orcaHandle: launchInfo.handle,
        orcaSessionId: launchInfo.sessionId ?? task.orcaSessionId,
      });

      const iterationRecord: TaskIteration = {
        id: iterId,
        taskId: task.id,
        iteration: nextIteration,
        kind: pendingFeedbackKind,
        instructionSent,
        agentSummary: null,
        testReport: null,
        feedback: null,
        status: 'running',
        startedAt,
        finishedAt: null,
      };
      reporter.upsertIteration(iterationRecord);

      // Wait for Orca agent to finish this turn
      const turn = await waitForAgentTurnComplete({
        worktreeId: task.orcaWorktreeId!,
        sessionId: launchInfo.sessionId ?? task.orcaSessionId,
        handle: launchInfo.handle,
        surface: launchInfo.surface,
        baselineUpdatedAt,
        timeoutMs: agentTimeoutMs,
        isCancelled,
        onBlockedChange: (blocked) => {
          patch({ status: blocked ? 'blocked' : phaseStatus });
        },
        onLog: (m) => log('info', phaseStatus, m),
      });

      if (turn.cancelled || isCancelled()) {
        iterationRecord.status = 'failed';
        iterationRecord.finishedAt = new Date().toISOString();
        reporter.upsertIteration(iterationRecord);
        return;
      }

      if (turn.sessionId && turn.sessionId !== task.orcaSessionId) {
        patch({ orcaSessionId: turn.sessionId });
      }

      if (turn.timedOut) {
        const msg = `Orcaエージェントの作業がタイムアウト (${settings.agentTimeoutMinutes}分) しました。`;
        log('error', phaseStatus, msg);
        iterationRecord.status = 'failed';
        iterationRecord.finishedAt = new Date().toISOString();
        reporter.upsertIteration(iterationRecord);
        reporter.finishTask(task.id, 'needs_review', msg);
        return;
      }

      iterationRecord.agentSummary = turn.summary;
      reporter.upsertIteration(iterationRecord);
      log('success', phaseStatus, `イテレーション ${nextIteration} の制作作業が完了しました。自動テストへ進みます。`);

      // ------------------------------------------------------------------
      // Phase 4: Automated Testing & Runtime Probe
      // ------------------------------------------------------------------
      patch({ status: 'testing' });
      await updateWorktreeComment(
        task.orcaWorktreeId!,
        `ToDoDone: 自動テスト実行中 (Iter ${nextIteration})`,
        'in-progress',
      );
      log('info', 'testing', '自動テストと実動作プローブを実行しています...');

      const testReport = await runAutomatedVerification({
        projectDir: task.localPath!,
        timeoutSeconds: settings.testTimeoutSeconds,
        worktreeId: task.orcaWorktreeId,
        onLog: (m) => log('info', 'testing', m),
      });
      if (isCancelled()) return;

      iterationRecord.testReport = testReport;
      reporter.upsertIteration(iterationRecord);

      log(
        testReport.overallPassed ? 'success' : 'warn',
        'testing',
        `自動テスト結果: ${testReport.overallPassed ? 'PASS' : 'FAIL'} (実行コマンド ${testReport.commands.length}件 / プローブ: ${testReport.runtimeProbe.kind})`,
      );

      // ------------------------------------------------------------------
      // Phase 5: Local LLM Spec-Based Review & Feedback
      // ------------------------------------------------------------------
      patch({ status: 'reviewing' });
      log('info', 'reviewing', 'ローカルLLMが仕様書（受け入れ条件）に照らして評価・フィードバックを作成しています...');

      const review = await evaluateSpecWithLocalLlm(
        settings,
        spec,
        {
          iteration: nextIteration,
          agentSummary: turn.summary,
          testReport,
        },
        hubProxy,
      );
      if (isCancelled()) return;

      iterationRecord.feedback = review.feedback;
      iterationRecord.finishedAt = new Date().toISOString();
      iterationRecord.status = review.feedback.passed ? 'passed' : 'needs_revision';
      reporter.upsertIteration(iterationRecord);

      log(
        review.feedback.passed ? 'success' : 'warn',
        'reviewing',
        `仕様評価 (${review.model}): スコア ${review.feedback.score}/100 — ${review.feedback.summary}`,
      );

      if (review.feedback.passed) {
        await updateWorktreeComment(
          task.orcaWorktreeId!,
          `ToDoDone: 完了 (Score ${review.feedback.score}/100)`,
          'completed',
        );
        log('success', 'done', 'すべての受け入れ条件と自動テストを満たしました！タスクを完了（Done）にします。');
        reporter.finishTask(task.id, 'done', null);
        return;
      }

      // Prepare next feedback loop if iterations remain
      lastCriteriaResults = review.feedback.criteriaResults;
      pendingFeedbackText = review.feedback.feedbackForBuilder || review.feedback.summary;
      pendingFeedbackKind = 'auto_feedback';
      nextIteration++;

      if (nextIteration <= task.maxIterations) {
        log(
          'info',
          'feedback',
          `仕様未達のため、自動でフィードバックを返してイテレーション ${nextIteration}/${task.maxIterations} へ進みます。`,
        );
      }
    }

    // Reached maxIterations without passing
    await updateWorktreeComment(
      task.orcaWorktreeId!,
      `ToDoDone: 要確認 (上限 ${task.maxIterations}回到達)`,
      'in-review',
    );
    log(
      'warn',
      'needs_review',
      `最大フィードバック回数 (${task.maxIterations}回) に達しました。評価内容を確認し、必要に応じて追加フィードバックを送ってください。`,
    );
    reporter.finishTask(task.id, 'needs_review', null);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log('error', 'error', `パイプライン実行エラー: ${message}`);
    reporter.finishTask(task.id, 'failed', message);
  }
}
