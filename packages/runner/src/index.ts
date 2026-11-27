import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import type {
  AppSettings,
  InstalledAgentInfo,
  RunnerToServerMessage,
  ServerToRunnerMessage,
} from '@tododone/shared';
import { checkGhReady } from './git.js';
import { generateSpecWithLocalLlm, listLlmModels, testLlmFromRunner } from './llm.js';
import { checkOrcaReady, listInstalledOrcaAgents } from './orca.js';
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
  }> {
    const [orcaReady, ghReady, installedAgents] = await Promise.all([
      checkOrcaReady().catch(() => false),
      checkGhReady().catch(() => false),
      listInstalledOrcaAgents().catch(() => [{ id: 'antigravity', label: 'Antigravity', isDefault: true }]),
    ]);
    this.orcaReady = orcaReady;
    this.ghReady = ghReady;
    this.installedAgents = installedAgents;
    return { orcaReady, ghReady, installedAgents };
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
      });

      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(async () => {
        if (!this.activeTaskId) {
          this.orcaReady = await checkOrcaReady().catch(() => false);
        }
        this.send({
          type: 'heartbeat',
          orcaReady: this.orcaReady,
          ghReady: this.ghReady,
          installedAgents: this.installedAgents,
          activeTaskId: this.activeTaskId,
        });
      }, 15_000);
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
    method: 'llm_models' | 'llm_test' | 'llm_generate_spec' | 'orca_refresh',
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
          const { settings, title, memo } = payload as {
            settings: AppSettings;
            title: string;
            memo: string;
          };
          result = await generateSpecWithLocalLlm(settings, title, memo);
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
          });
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
