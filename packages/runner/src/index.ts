import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import type {
  AppSettings,
  InstalledAgentInfo,
  OrcaOverview,
  RunnerRpcMethod,
  RunnerToServerMessage,
  ServerToRunnerMessage,
} from '@tododone/shared';
import { checkGhReady } from './git.js';
import { scanLocalConversations } from './distiller.js';
import { runOneTouchCommand } from './exec.js';
import {
  analyzeHumanActionWithLocalLlm,
  distillConversationsWithLocalLlm,
  evaluateAutoTestWithLocalLlm,
  generateProposalsWithLocalLlm,
  generateSpecWithLocalLlm,
  judgeAutoTestWithLocalLlm,
  listLlmModels,
  selectOptionWithLocalLlm,
  testLlmFromRunner,
} from './llm.js';
import { inspectProjectTestability, runAutomatedVerification } from './tester.js';
import {
  checkOrcaReady,
  getOrcaOverview,
  launchOrcaAgent,
  listInstalledOrcaAgents,
  readOrcaSessionTranscript,
  replyToOrcaInboxMessage,
  sendMessageToOrcaSession,
  updateWorktreeComment,
} from './orca.js';
import { executeTaskPipeline } from './pipeline.js';

interface RunnerConfig {
  hubUrl: string;
  runnerToken: string;
  runnerId: string;
}

function loadConfig(): RunnerConfig {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const defaultConfigPath = path.resolve(__dirname, '../../../.tododone-runner.json');
  const configPath = process.env.TODODONE_RUNNER_CONFIG || defaultConfigPath;

  let fileCfg: Partial<RunnerConfig> = {};
  if (fs.existsSync(configPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<RunnerConfig>;
    } catch (err) {
      console.warn(`[runner] Failed to read ${configPath}:`, err);
    }
  }

  const hubUrl = process.env.TODODONE_HUB_URL || fileCfg.hubUrl || 'ws://127.0.0.1:3770/ws/runner';
  const runnerToken = process.env.TODODONE_RUNNER_TOKEN || fileCfg.runnerToken || '';
  const runnerId = process.env.TODODONE_RUNNER_ID || fileCfg.runnerId || `runner-${os.hostname()}`;

  if (!runnerToken) {
    throw new Error(
      'TODODONE_RUNNER_TOKEN が未設定です。環境変数 TODODONE_RUNNER_TOKEN または .tododone-runner.json を設定してください。',
    );
  }

  return { hubUrl, runnerToken, runnerId };
}

class ToDoDoneRunner {
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectDelayMs = 2000;
  private activeTaskId: string | null = null;
  private cancelledTasks = new Set<string>();
  private orcaReady = false;
  private ghReady = false;
  private installedAgents: InstalledAgentInfo[] = [];
  private latestOverview: OrcaOverview | undefined = undefined;
  private stopped = false;

  constructor(private config: RunnerConfig) {}

  async start(): Promise<void> {
    console.log(`[ToDoDone Runner] Host: ${os.hostname()} (${process.platform})`);
    console.log(`[ToDoDone Runner] Hub:  ${this.config.hubUrl}`);
    await this.refreshEnvironment();
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.ws?.close();
  }

  private async refreshEnvironment(): Promise<{
    orcaReady: boolean;
    ghReady: boolean;
    installedAgents: InstalledAgentInfo[];
    orcaOverview?: OrcaOverview;
  }> {
    const [orcaReady, ghReady, installedAgents] = await Promise.all([
      checkOrcaReady().catch(() => false),
      checkGhReady().catch(() => false),
      listInstalledOrcaAgents().catch(() => [{ id: 'antigravity', label: 'Antigravity', isDefault: true }]),
    ]);
    this.orcaReady = orcaReady;
    this.ghReady = ghReady;
    this.installedAgents = installedAgents;
    if (orcaReady) {
      this.latestOverview = await getOrcaOverview().catch(() => this.latestOverview);
    }
    return { orcaReady, ghReady, installedAgents, orcaOverview: this.latestOverview };
  }

  private async pushOverview(): Promise<OrcaOverview | undefined> {
    if (!this.orcaReady) return this.latestOverview;
    try {
      const overview = await getOrcaOverview();
      this.latestOverview = overview;
      this.send({ type: 'orca_overview', overview });
      return overview;
    } catch {
      return this.latestOverview;
    }
  }

  private send(msg: RunnerToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private connect(): void {
    if (this.stopped) return;

    const ws = new WebSocket(this.config.hubUrl, {
      headers: {
        Authorization: `Bearer ${this.config.runnerToken}`,
      },
    });
    this.ws = ws;

    ws.on('open', async () => {
      console.log('[ToDoDone Runner] Connected to Hub Server.');
      this.reconnectDelayMs = 2000;
      await this.refreshEnvironment();

      this.send({
        type: 'hello',
        runnerId: this.config.runnerId,
        hostname: os.hostname(),
        platform: process.platform,
        orcaReady: this.orcaReady,
        ghReady: this.ghReady,
        installedAgents: this.installedAgents,
        activeTaskId: this.activeTaskId,
        orcaOverview: this.latestOverview,
      });

      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(async () => {
        if (!this.activeTaskId) {
          this.orcaReady = await checkOrcaReady().catch(() => false);
        }
        if (this.orcaReady) {
          this.latestOverview = await getOrcaOverview().catch(() => this.latestOverview);
        }
        this.send({
          type: 'heartbeat',
          orcaReady: this.orcaReady,
          ghReady: this.ghReady,
          installedAgents: this.installedAgents,
          activeTaskId: this.activeTaskId,
          orcaOverview: this.latestOverview,
        });
      }, 10_000);
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as ServerToRunnerMessage;
        this.handleMessage(msg);
      } catch (err) {
        console.error('[ToDoDone Runner] Invalid message from Hub:', err);
      }
    });

    ws.on('close', (code, reason) => {
      console.warn(`[ToDoDone Runner] Disconnected (code=${code}, reason=${String(reason)}).`);
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (!this.stopped) {
        const delay = this.reconnectDelayMs;
        this.reconnectDelayMs = Math.min(15_000, Math.round(this.reconnectDelayMs * 1.5));
        console.log(`[ToDoDone Runner] Reconnecting in ${Math.round(delay / 1000)}s...`);
        setTimeout(() => this.connect(), delay);
      }
    });

    ws.on('error', (err) => {
      console.error('[ToDoDone Runner] WS error:', err.message);
    });
  }

  private getHubHttpBaseUrl(): string {
    const u = new URL(this.config.hubUrl);
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.pathname = '';
    u.search = '';
    return u.toString().replace(/\/+$/, '');
  }

  private handleMessage(msg: ServerToRunnerMessage): void {
    switch (msg.type) {
      case 'welcome':
        break;

      case 'cancel_task': {
        this.cancelledTasks.add(msg.taskId);
        console.log(`[ToDoDone Runner] Cancellation requested for task ${msg.taskId}`);
        break;
      }

      case 'run_task': {
        if (this.activeTaskId) {
          console.warn(`[ToDoDone Runner] Ignoring run_task ${msg.task.id}; busy with ${this.activeTaskId}`);
          return;
        }
        this.activeTaskId = msg.task.id;
        this.cancelledTasks.delete(msg.task.id);
        console.log(`[ToDoDone Runner] Starting task ${msg.task.id} (${msg.task.title}) [mode=${msg.mode}]`);

        executeTaskPipeline({
          task: msg.task,
          settings: msg.settings,
          mode: msg.mode,
          userFeedback: msg.userFeedback,
          memoryContext: msg.memoryContext,
          hubProxy: {
            hubHttpBaseUrl: this.getHubHttpBaseUrl(),
            runnerToken: this.config.runnerToken,
          },
          isCancelled: () => this.cancelledTasks.has(msg.task.id),
          reporter: {
            patchTask: (taskId, patch) => this.send({ type: 'task_patch', taskId, patch }),
            logEvent: (taskId, level, phase, message) => {
              console.log(`[${phase}] ${message}`);
              this.send({ type: 'task_event', taskId, level, phase, message });
            },
            upsertIteration: (iteration) => this.send({ type: 'iteration_upsert', iteration }),
            finishTask: (taskId, finalStatus, error) => {
              this.activeTaskId = null;
              this.send({ type: 'task_finished', taskId, finalStatus, error });
              setTimeout(() => void this.pushOverview(), 1000);
            },
            onOrcaChanged: () => {
              void this.pushOverview();
            },
          },
        }).finally(() => {
          if (this.activeTaskId === msg.task.id) {
            this.activeTaskId = null;
          }
        });
        break;
      }

      case 'rpc_request': {
        this.handleRpc(msg.requestId, msg.method, msg.payload);
        break;
      }
    }
  }

  private async handleRpc(
    requestId: string,
    method: RunnerRpcMethod,
    payload: unknown,
  ): Promise<void> {
    try {
      let result: unknown;
      switch (method) {
        case 'llm_models': {
          const { settings } = payload as { settings: AppSettings };
          result = await listLlmModels(settings);
          break;
        }
        case 'llm_test': {
          const { settings } = payload as { settings: AppSettings };
          result = await testLlmFromRunner(settings);
          break;
        }
        case 'llm_generate_spec': {
          const { settings, title, memo, memoryContext } = payload as {
            settings: AppSettings;
            title: string;
            memo: string;
            memoryContext?: string | null;
          };
          result = await generateSpecWithLocalLlm(settings, title, memo, undefined, memoryContext);
          break;
        }
        case 'llm_analyze_human_action': {
          const {
            settings,
            projectName,
            sessionTitle,
            assistantMessage,
            recentUserMessage,
            messageHash,
            memoryContext,
          } = payload as {
            settings: AppSettings;
            projectName: string;
            sessionTitle?: string | null;
            assistantMessage: string;
            recentUserMessage?: string | null;
            messageHash?: string;
            memoryContext?: string | null;
          };
          result = await analyzeHumanActionWithLocalLlm(settings, {
            projectName,
            sessionTitle,
            assistantMessage,
            recentUserMessage,
            messageHash,
            memoryContext,
          });
          break;
        }
        case 'llm_judge_auto_test': {
          const { settings, ...input } = payload as {
            settings: AppSettings;
            projectName: string;
            sessionTitle?: string | null;
            assistantMessage: string;
            recentUserMessage?: string | null;
            testability: import('@tododone/shared').ProjectTestabilityInfo;
            humanAction?: import('@tododone/shared').HumanActionPlan | null;
          };
          result = await judgeAutoTestWithLocalLlm(settings, input);
          break;
        }
        case 'llm_evaluate_auto_test': {
          const { settings, ...input } = payload as {
            settings: AppSettings;
            projectName: string;
            sessionTitle?: string | null;
            recentUserMessage?: string | null;
            assistantMessage: string;
            focusCheck?: string;
            testReport: import('@tododone/shared').TestReport;
          };
          result = await evaluateAutoTestWithLocalLlm(settings, input);
          break;
        }
        case 'llm_distill_conversations': {
          const { settings, conversations } = payload as {
            settings: AppSettings;
            conversations: import('@tododone/shared').DistillableConversation[];
          };
          result = await distillConversationsWithLocalLlm(settings, conversations);
          break;
        }
        case 'llm_generate_proposals': {
          const { settings, ...input } = payload as {
            settings: AppSettings;
          } & import('@tododone/shared').ImprovementProposalGenerationInput;
          result = await generateProposalsWithLocalLlm(settings, input);
          break;
        }
        case 'llm_select_option': {
          const { settings, ...input } = payload as {
            settings: AppSettings;
          } & import('@tododone/shared').AutoSelectOptionInput;
          result = await selectOptionWithLocalLlm(settings, input);
          break;
        }
        case 'conversations_scan': {
          const opts = (payload as {
            maxConversations?: number;
            maxTurnsPerConversation?: number;
            includeOrca?: boolean;
          }) ?? {};
          result = await scanLocalConversations({
            maxConversations: opts.maxConversations ?? 80,
            maxTurnsPerConversation: opts.maxTurnsPerConversation ?? 20,
            includeOrca: opts.includeOrca !== false,
            orcaOverview: this.latestOverview ?? null,
          });
          break;
        }
        case 'project_inspect_testability': {
          const { projectDir } = payload as { projectDir: string };
          result = inspectProjectTestability(projectDir);
          break;
        }
        case 'project_run_verification': {
          const { projectDir, timeoutSeconds, worktreeId } = payload as {
            projectDir: string;
            timeoutSeconds?: number;
            worktreeId?: string | null;
          };
          result = await runAutomatedVerification({
            projectDir,
            timeoutSeconds: timeoutSeconds ?? 120,
            worktreeId: worktreeId ?? null,
            onLog: (m) => console.log(`[auto-test] ${m}`),
          });
          break;
        }
        case 'project_run_command': {
          const { command, cwd, shell, timeoutSeconds } = payload as {
            command: string;
            cwd: string;
            shell?: import('@tododone/shared').CommandShellKind;
            timeoutSeconds?: number;
          };
          console.log(`[one-touch-cmd] (${cwd}) ${command}`);
          result = await runOneTouchCommand({
            command,
            cwd,
            shell,
            timeoutSeconds,
          });
          break;
        }
        case 'orca_refresh': {
          result = await this.refreshEnvironment();
          this.send({
            type: 'heartbeat',
            orcaReady: this.orcaReady,
            ghReady: this.ghReady,
            installedAgents: this.installedAgents,
            activeTaskId: this.activeTaskId,
            orcaOverview: this.latestOverview,
          });
          break;
        }
        case 'orca_overview': {
          result = await getOrcaOverview();
          this.latestOverview = result as OrcaOverview;
          this.send({ type: 'orca_overview', overview: this.latestOverview });
          break;
        }
        case 'orca_read_session': {
          const { sessionId, limit } = payload as { sessionId: string; limit?: number };
          result = await readOrcaSessionTranscript(sessionId, limit ?? 40);
          break;
        }
        case 'orca_send_message': {
          const { target, body, subject, type } = payload as {
            target: string;
            body: string;
            subject?: string;
            type?: 'dispatch' | 'question' | 'status';
          };
          result = await sendMessageToOrcaSession({ target, body, subject, type });
          setTimeout(() => void this.pushOverview(), 1200);
          break;
        }
        case 'orca_reply_inbox': {
          const { messageId, body } = payload as { messageId: string; body: string };
          result = await replyToOrcaInboxMessage({ messageId, body });
          setTimeout(() => void this.pushOverview(), 1200);
          break;
        }
        case 'orca_launch_session': {
          const { worktreeId, agent, prompt } = payload as {
            worktreeId: string;
            agent: string;
            prompt: string;
          };
          result = await launchOrcaAgent({ worktreeId, agent, prompt });
          setTimeout(() => void this.pushOverview(), 1500);
          break;
        }
        case 'orca_set_worktree_comment': {
          const { worktreeId, comment, status } = payload as {
            worktreeId: string;
            comment: string;
            status?: string;
          };
          await updateWorktreeComment(worktreeId, comment, status);
          result = { ok: true };
          break;
        }
      }
      this.send({ type: 'rpc_response', requestId, ok: true, result });
    } catch (err) {
      this.send({
        type: 'rpc_response',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = loadConfig();
  const runner = new ToDoDoneRunner(config);
  runner.start();

  const shutdown = () => {
    console.log('\n[ToDoDone Runner] Shutting down...');
    runner.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
