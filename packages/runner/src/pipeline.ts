import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildOrcaFeedbackPrompt,
  buildOrcaInitialPrompt,
  normalizeSpecDocument,
  renderSpecMarkdown,
  sanitizePromptForOrca,
  sanitizeSlug,
  type AppSettings,
  type RunTaskMode,
  type SpecDocument,
  type Task,
  type TaskEvent,
  type TaskIteration,
  type TaskStatus,
} from '@tododone/shared';
import { scaffoldProjectRepository, writeFeedbackFile } from './git.js';
import {
  evaluateSpecWithLocalLlm,
  extractMemoUpdateFeedbackWithLocalLlm,
  generateSpecWithLocalLlm,
  triageMemoWithLocalLlm,
  type HubLlmProxy,
} from './llm.js';
import {
  getAgentState,
  getOrcaOverview,
  launchOrcaAgent,
  registerRepoInOrca,
  sendFeedbackToOrcaAgent,
  sendMessageToOrcaSession,
  updateWorktreeComment,
  waitForAgentTurnComplete,
} from './orca.js';
import { runAutomatedVerification } from './tester.js';

export interface PipelineReporter {
  patchTask: (taskId: string, patch: Partial<Task>) => void;
  logEvent: (taskId: string, level: TaskEvent['level'], phase: string, message: string) => void;
  upsertIteration: (iter: TaskIteration) => void;
  finishTask: (taskId: string, finalStatus: TaskStatus, error?: string | null) => void;
  onOrcaChanged?: () => void;
}

export async function executeTaskPipeline(params: {
  task: Task;
  settings: AppSettings;
  mode: RunTaskMode;
  userFeedback?: string;
  memoryContext?: string | null;
  hubProxy?: HubLlmProxy;
  isCancelled: () => boolean;
  reporter: PipelineReporter;
}): Promise<void> {
  const { settings, mode, userFeedback, memoryContext, hubProxy, isCancelled, reporter } = params;
  let task: Task = { ...params.task };
  let autoInjectedFeedback: string | null = null;
  let routedToExistingProject = false;

  const patch = (p: Partial<Task>) => {
    task = { ...task, ...p };
    reporter.patchTask(task.id, p);
  };
  const log = (level: TaskEvent['level'], phase: string, message: string) => {
    reporter.logEvent(task.id, level, phase, message);
  };

  try {
    // ------------------------------------------------------------------
    // Phase 0: Resolve Human-Selected Project (Existing vs New) or Memo Update
    // ------------------------------------------------------------------
    if (mode === 'auto_update' && (task.localPath || task.orcaWorktreeId)) {
      patch({ status: 'triaging', lastError: null, detectAfter: null });
      log('info', 'triaging', 'メモへの追記内容をローカルLLMが解析しています...');

      let extracted: { hasActionableChange: boolean; summary: string; specFeedback: string; model: string };
      try {
        extracted = await extractMemoUpdateFeedbackWithLocalLlm(
          settings,
          task.title,
          task.lastProcessedMemo ?? '',
          task.memo,
          hubProxy,
          memoryContext,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log('warn', 'triaging', `ローカルLLMに接続できなかったため追記メモをそのまま反映します (${msg.slice(0, 120)})。`);
        extracted = {
          hasActionableChange: true,
          summary: 'メモの追記内容を反映します',
          specFeedback: task.memo,
          model: 'fallback',
        };
      }
      if (isCancelled()) return;

      patch({ lastProcessedMemo: task.memo });
      if (!extracted.hasActionableChange) {
        log('info', 'triaging', `追加の仕様変更なしと判断しました (${extracted.summary})。`);
        reporter.finishTask(task.id, task.currentIteration > 0 ? 'done' : 'memo_only', null);
        return;
      }

      const bumpedMax = Math.max(task.maxIterations, task.currentIteration + 2);
      patch({ maxIterations: bumpedMax });
      autoInjectedFeedback = extracted.specFeedback;
      log(
        'success',
        'triaging',
        `追記から仕様フィードバックを作成しました (${extracted.model}): ${extracted.summary}`,
      );
    } else if (task.triageAction === 'existing_project' || task.orcaRepoId) {
      // Human explicitly selected an existing Orca project — honor it directly without LLM project guessing
      patch({ lastProcessedMemo: task.memo, detectAfter: null, lastError: null });
      routedToExistingProject = true;

      const overview = await getOrcaOverview().catch(() => null);
      const targetProj = overview?.projects.find(
        (p) =>
          (task.orcaRepoId && p.repoId === task.orcaRepoId) ||
          (task.targetOrcaRepoName && p.name === task.targetOrcaRepoName),
      );
      const targetWt =
        targetProj?.worktrees.find((w) => w.worktreeId === task.orcaWorktreeId) ??
        targetProj?.worktrees.find((w) => w.isMainWorktree) ??
        targetProj?.worktrees[0];

      if (targetProj && targetWt) {
        const latestAgent = targetWt.agents[0];
        patch({
          localPath: task.localPath || targetWt.path,
          orcaRepoId: targetProj.repoId,
          orcaWorktreeId: task.orcaWorktreeId || targetWt.worktreeId,
          orcaSessionId: task.orcaSessionId || latestAgent?.orcaSessionId || null,
          orcaHandle: task.orcaHandle || latestAgent?.replyTarget || null,
          targetOrcaRepoName: targetProj.name,
          projectSlug: targetProj.name,
        });
        log(
          'info',
          'triaging',
          `選択された既存プロジェクト「${targetProj.name}」に対して仕様ベースの指示を準備しています...`,
        );
      } else if (!task.orcaWorktreeId || !task.localPath) {
        throw new Error(
          `選択された既存プロジェクト (${task.targetOrcaRepoName || task.orcaRepoId}) がOrca上に見つかりませんでした。`,
        );
      }
      autoInjectedFeedback = task.memo;
    } else if (task.triageAction === 'new_project') {
      // Human explicitly chose "Create New Project" — create folder in D:\AI\Projects + Git + Orca
      patch({ lastProcessedMemo: task.memo, detectAfter: null, lastError: null });
      log(
        'info',
        'triaging',
        `新規プロジェクトとして ${settings.projectsRootDir} にフォルダ作成とGit/Orcaセットアップを行います。`,
      );
    } else if (mode === 'auto_detect') {
      patch({ status: 'triaging', lastError: null, detectAfter: null });
      log('info', 'triaging', '追加されたメモをローカルLLMが自動検知し、最適なアクションを判定しています...');

      const overview = await getOrcaOverview().catch(() => ({
        projects: [],
        inboxQuestions: [],
        totalProjects: 0,
        activeAgents: 0,
        attentionCount: 0,
        updatedAt: null,
      }));
      const { decision, model } = await triageMemoWithLocalLlm(
        settings,
        task.title,
        task.memo,
        overview,
        hubProxy,
      );
      if (isCancelled()) return;

      patch({
        lastProcessedMemo: task.memo,
        triageAction: decision.action,
        triageReason: decision.reason,
      });

      log('info', 'triaging', `自動判定 (${model}): ${decision.action} — ${decision.reason}`);

      if (decision.action === 'memo_only') {
        log('info', 'memo_only', '開発・Orca作業対象外のメモとして保持します（必要なら「Orcaで作る」から開始できます）。');
        reporter.finishTask(task.id, 'memo_only', null);
        return;
      }

      if (decision.action === 'reply_session' && decision.targetSessionId) {
        const ownerProj = overview.projects.find((p) =>
          p.worktrees.some((w) => w.agents.some((a) => a.orcaSessionId === decision.targetSessionId)),
        );
        const targetAgent = ownerProj?.worktrees
          .flatMap((w) => w.agents)
          .find((a) => a.orcaSessionId === decision.targetSessionId);
        const targetAddr = targetAgent?.replyTarget ?? `orca_session_id:${decision.targetSessionId}`;

        patch({
          orcaRepoId: ownerProj?.repoId ?? null,
          orcaWorktreeId: targetAgent?.worktreeId ?? null,
          orcaSessionId: decision.targetSessionId,
          orcaHandle: targetAddr,
          targetOrcaRepoName: ownerProj?.name ?? null,
        });

        log('info', 'building', `Orcaセッション (${ownerProj?.name ?? decision.targetSessionId}) へ回答を自動送信しています...`);
        const sent = await sendMessageToOrcaSession({
          target: targetAddr,
          body: sanitizePromptForOrca(decision.specInstruction || task.memo) || task.memo,
          subject: `回答: ${task.title}`,
          type: 'dispatch',
        });
        if (!sent.ok) {
          throw new Error(sent.detail || 'Orcaセッションへの自動回答に失敗しました。');
        }
        log('success', 'done', 'Orcaセッションへ自動で回答を送信しました。');
        reporter.finishTask(task.id, 'done', null);
        return;
      }

      if (decision.action === 'existing_project' && decision.targetRepoId) {
        const targetProj = overview.projects.find((p) => p.repoId === decision.targetRepoId);
        const targetWt = targetProj?.worktrees[0];
        if (targetProj && targetWt) {
          routedToExistingProject = true;
          const targetAgent = decision.targetSessionId
            ? targetWt.agents.find((a) => a.orcaSessionId === decision.targetSessionId)
            : targetWt.agents[0];
          patch({
            localPath: targetWt.path,
            orcaRepoId: targetProj.repoId,
            orcaWorktreeId: targetWt.worktreeId,
            orcaSessionId: targetAgent?.orcaSessionId ?? null,
            orcaHandle: targetAgent?.replyTarget ?? null,
            targetOrcaRepoName: targetProj.name,
            projectSlug: targetProj.name,
          });
          autoInjectedFeedback = decision.specInstruction || task.memo;
          log(
            'success',
            'triaging',
            `既存のOrcaプロジェクト「${targetProj.name}」へ自動で仕様ベースの指示を送ります。`,
          );
        }
      }
    } else if (!task.lastProcessedMemo) {
      patch({ lastProcessedMemo: task.memo, detectAfter: null });
    }

    // ------------------------------------------------------------------
    // Phase 1: Pure Product Specification via Local LLM (no tech orders)
    // ------------------------------------------------------------------
    let spec: SpecDocument | null = task.specJson;
    let specMarkdown: string | null = task.specMarkdown;

    if (!spec) {
      patch({ status: 'specifying', lastError: null });
      log('info', 'specifying', 'ローカルLLMで仕様書（技術指定なしの純粋なプロダクト仕様）を作成しています...');

      let generatedModel = 'fallback';
      try {
        const generated = await generateSpecWithLocalLlm(
          settings,
          task.title,
          task.memo,
          hubProxy,
          memoryContext,
        );
        if (isCancelled()) return;
        spec = generated.spec;
        specMarkdown = generated.markdown;
        generatedModel = generated.model;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log(
          'warn',
          'specifying',
          `ローカルLLMに接続できなかったため、メモ内容から基本仕様書(SPEC.md)を生成して続行します (${msg.slice(0, 140)})。`,
        );
        spec = normalizeSpecDocument(
          {
            title: task.title,
            projectSlug: task.projectSlug || sanitizeSlug(task.title, task.id.slice(0, 6)),
            summary: task.memo,
          },
          task.title,
          task.memo,
        );
        specMarkdown = renderSpecMarkdown(spec, task.memo);
      }

      if (routedToExistingProject && spec) {
        autoInjectedFeedback = [
          spec.summary,
          '',
          ...spec.functionalRequirements.map((r) => `- ${r}`),
        ].join('\n');
      }

      patch({
        title: spec.title,
        projectSlug: task.projectSlug ?? spec.projectSlug,
        specJson: spec,
        specMarkdown,
      });
      log(
        'success',
        'specifying',
        `仕様書を作成しました（モデル: ${generatedModel} / スラッグ: ${task.projectSlug ?? spec.projectSlug} / 受け入れ条件 ${spec.acceptanceCriteria.length}件）。`,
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
    } else if (!routedToExistingProject) {
      // Ensure SPEC.md is synced for ToDoDone-owned repositories
      fs.writeFileSync(path.join(task.localPath, 'SPEC.md'), specMarkdown!, 'utf8');
    }

    if (!task.orcaWorktreeId) {
      log('info', 'scaffolding', 'Orcaに新規Gitリポジトリを登録しています...');
      const registered = await registerRepoInOrca(task.localPath!);
      if (isCancelled()) return;

      patch({
        orcaRepoId: registered.repoId,
        orcaWorktreeId: registered.worktreeId,
        targetOrcaRepoName: task.projectSlug || path.basename(task.localPath!),
      });
      log('success', 'scaffolding', `OrcaにGitリポジトリを登録しました (${registered.repoId})。`);
      reporter.onOrcaChanged?.();
    }

    // ------------------------------------------------------------------
    // Phase 3: Build -> Automated Test -> Local LLM Spec Review Loop
    // ------------------------------------------------------------------
    let nextIteration = Math.max(1, task.currentIteration + 1);
    let pendingFeedbackText: string | null =
      autoInjectedFeedback ?? (mode === 'continue_feedback' && userFeedback ? userFeedback : null);
    let pendingFeedbackKind: TaskIteration['kind'] =
      pendingFeedbackText
        ? mode === 'continue_feedback'
          ? 'user_feedback'
          : 'initial'
        : nextIteration === 1
          ? 'initial'
          : 'auto_feedback';
    let lastCriteriaResults = undefined as undefined | Array<{ criterion: string; met: boolean; note: string }>;

    const agentTimeoutMs = Math.max(2, settings.agentTimeoutMinutes) * 60_000;

    while (nextIteration <= task.maxIterations) {
      if (isCancelled()) return;

      const iterId = crypto.randomUUID();
      const startedAt = new Date().toISOString();
      const isInitial = nextIteration === 1 && !pendingFeedbackText && !routedToExistingProject;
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

        let fullPromptPath: string;
        if (routedToExistingProject) {
          const cleanFeedback = sanitizePromptForOrca(feedbackBody) || feedbackBody.trim();
          instructionSent = [
            '以下の仕様・改善要望を実装してください。',
            '',
            '## 要望内容',
            cleanFeedback,
            '',
            '## 受け入れ条件',
            ...spec.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`),
            '',
            '## お願い',
            '- 技術選定・実装方法はあなたにお任せします。上記仕様を満たすよう改善し、関連する自動テストが通ることを確認してください。',
            '- 完了したら変更内容と確認結果を日本語で簡潔に報告してください。',
          ].join('\n');
          fullPromptPath = path.join(os.tmpdir(), `tododone-prompt-${task.id}-${nextIteration}.md`);
          fs.writeFileSync(fullPromptPath, instructionSent, 'utf8');
        } else {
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
          fullPromptPath = path.join(task.localPath!, '.tododone', `prompt-iter-${nextIteration}.md`);
          fs.writeFileSync(fullPromptPath, instructionSent, 'utf8');
        }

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
          subject: `仕様フィードバック (${nextIteration})`,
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

      let review: { feedback: import('@tododone/shared').SpecFeedback; model: string };
      try {
        review = await evaluateSpecWithLocalLlm(
          settings,
          spec,
          {
            iteration: nextIteration,
            agentSummary: turn.summary,
            testReport,
          },
          hubProxy,
          memoryContext,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log(
          'warn',
          'reviewing',
          `ローカルLLMによる仕様評価をスキップし、自動テスト結果で判定します (${msg.slice(0, 120)})。`,
        );
        review = {
          model: 'test-fallback',
          feedback: {
            passed: testReport.overallPassed,
            score: testReport.overallPassed ? 85 : 40,
            summary: testReport.overallPassed
              ? '自動テストに合格しました（ローカルLLM未接続のためテスト結果ベースで完了判定）。'
              : '自動テストで失敗が検出されました。エラーを修正してください。',
            criteriaResults: spec.acceptanceCriteria.map((criterion) => ({
              criterion,
              met: testReport.overallPassed,
              note: testReport.overallPassed ? '自動テスト合格' : '自動テスト未達',
            })),
            feedbackForBuilder: testReport.overallPassed
              ? ''
              : '自動テストに失敗しています。仕様通りに動作し全テストが通るように修正してください。',
            userFacingNotes: testReport.overallPassed
              ? '制作と自動テストが完了しました。'
              : '自動テストに不合格の項目があるため、追加修正を進めます。',
          },
        };
      }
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
