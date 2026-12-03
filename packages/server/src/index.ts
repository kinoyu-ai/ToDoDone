import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVE_TASK_STATUSES,
  renderSpecMarkdown,
  type AppSettings,
  type CreateTaskInput,
  type LlmModelInfo,
  type LlmTestResult,
  type OrcaOverview,
  type OrcaSendMessageResult,
  type OrcaSessionTranscript,
  type SpecDocument,
} from '@tododone/shared';
import { AppDatabase } from './db.js';
import { RealtimeHub } from './hub.js';
import { callLlmChat, generateSpecViaServer, listLlmModels, testLlmConnection } from './llm.js';
import {
  addMem0Memories,
  clearMem0Memories,
  deleteMem0Memory,
  getMem0Health,
  listMem0Memories,
  searchMem0Memories,
  syncMem0LlmConfig,
} from './mem0.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export function shouldServeLegacyUi(userAgent: string | undefined, searchParams: URLSearchParams): boolean {
  if (searchParams.get('legacy') === '1') return true;
  if (searchParams.get('modern') === '1') return false;
  const ua = userAgent ?? '';
  if (!ua) return false;

  // Older iOS / iPadOS (iPad mini 1st gen runs iOS 9.3.5 / 9.3.6; Tailwind v4 requires Safari 16.4+)
  const iosMatch = ua.match(/(?:iPhone|iPad|iPod).*?\bOS\s+(\d+)[._]/i);
  if (iosMatch) {
    const major = Number(iosMatch[1]);
    if (Number.isFinite(major) && major < 16) return true;
  }

  // Older macOS Safari (< 16)
  if (/Safari\//i.test(ua) && !/(?:Chrome|CriOS|Edg|EdgiOS|Firefox|FxiOS|OPR)\//i.test(ua)) {
    const verMatch = ua.match(/Version\/(\d+)\./i);
    if (verMatch) {
      const major = Number(verMatch[1]);
      if (Number.isFinite(major) && major < 16) return true;
    }
  }

  return false;
}

export interface ServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  runnerToken?: string;
  webDistDir?: string;
}

export function createAppServer(options: ServerOptions = {}) {
  const port = options.port ?? Number(process.env.PORT || 3770);
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const dbPath =
    options.dbPath ??
    process.env.TODODONE_DB_PATH ??
    path.resolve(__dirname, '../../../data/tododone.db');
  const webDistDir =
    options.webDistDir ??
    process.env.TODODONE_WEB_DIST ??
    path.resolve(__dirname, '../../web/dist');

  const db = new AppDatabase(dbPath);
  const runnerToken = db.getOrCreateRunnerToken(
    options.runnerToken ?? process.env.TODODONE_RUNNER_TOKEN,
  );
  const hub = new RealtimeHub(db, runnerToken);
  hub.recoverStaleActiveTasks();

  const server = http.createServer(async (req, res) => {
    try {
      // Allow local Vite dev server CORS during development
      const origin = req.headers.origin;
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method ?? 'GET';

      // --- API Routes ---
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          runnerConnected: hub.isRunnerConnected(),
          runner: hub.getRunnerStatus(),
          time: new Date().toISOString(),
        });
        return;
      }

      if (pathname === '/api/bootstrap' && method === 'GET') {
        sendJson(res, 200, {
          tasks: db.listTasks(),
          runner: hub.getRunnerStatus(),
          settings: db.getSettings(),
          orcaOverview: hub.getOrcaOverview(),
          autonomy: hub.getAutonomyOverview(),
          time: new Date().toISOString(),
        });
        return;
      }

      if (pathname === '/api/tasks' && method === 'GET') {
        sendJson(res, 200, { tasks: db.listTasks() });
        return;
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        const body = await readJsonBody<CreateTaskInput>(req);
        if (!body.memo || !body.memo.trim()) {
          sendJson(res, 400, { error: '作りたいもののメモを入力してください。' });
          return;
        }
        // Enrich human-selected existing Orca project metadata from live overview
        if (body.projectMode === 'existing' || body.targetOrcaRepoId) {
          const overview = hub.getOrcaOverview();
          const matchedProj = overview.projects.find(
            (p) =>
              (body.targetOrcaRepoId && p.repoId === body.targetOrcaRepoId) ||
              (body.targetOrcaRepoName && p.name === body.targetOrcaRepoName),
          );
          if (matchedProj) {
            body.projectMode = 'existing';
            body.targetOrcaRepoId = matchedProj.repoId;
            body.targetOrcaRepoName = matchedProj.name;
            const mainWt =
              matchedProj.worktrees.find((w) => w.isMainWorktree) ?? matchedProj.worktrees[0];
            if (mainWt) {
              body.targetOrcaWorktreeId = body.targetOrcaWorktreeId || mainWt.worktreeId;
              body.targetLocalPath = body.targetLocalPath || mainWt.path;
            } else {
              body.targetLocalPath = body.targetLocalPath || matchedProj.path;
            }
          }
        }
        const task = db.createTask(body);
        const settings = db.getSettings();
        const projectSummary =
          task.triageAction === 'existing_project' && task.targetOrcaRepoName
            ? `対象プロジェクト: ${task.targetOrcaRepoName}`
            : `新規プロジェクト (${settings.projectsRootDir} に作成)`;
        const ev = db.addEvent(
          task.id,
          'info',
          'created',
          task.status === 'queued'
            ? `メモを登録し、実行キューに追加しました（${projectSummary}）。`
            : task.detectAfter
              ? `メモを追加しました（${projectSummary}・約${settings.autoDetectDelaySeconds}秒後に自動開始）。`
              : `メモを追加しました（${projectSummary}）。`,
        );
        hub.emitTaskUpdated(task);
        hub.emitTaskEvent(ev);
        hub.rememberMemoCreated(task);
        if (task.status === 'queued') {
          hub.tryDispatchNext();
        }
        sendJson(res, 201, { task });
        return;
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(start|feedback|cancel|done|spec|dismiss))?$/);
      if (taskMatch) {
        const taskId = decodeURIComponent(taskMatch[1]);
        const action = taskMatch[2];

        if (!action && method === 'GET') {
          const detail = db.getTaskDetail(taskId);
          if (!detail) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          sendJson(res, 200, { task: detail });
          return;
        }

        if (!action && method === 'PATCH') {
          const body = await readJsonBody<{
            title?: string;
            memo?: string;
            agent?: string;
            maxIterations?: number;
            autoWatch?: boolean;
            detectAfter?: string | null;
            specJson?: SpecDocument | null;
            specMarkdown?: string | null;
          }>(req);
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          const settings = db.getSettings();
          const patch: Partial<typeof existing> = {};
          if (typeof body.title === 'string') patch.title = body.title.trim() || existing.title;
          if (typeof body.memo === 'string') {
            const nextMemo = body.memo.trim();
            patch.memo = nextMemo;
            const memoChanged = nextMemo !== existing.memo.trim();
            const effectiveAutoWatch = body.autoWatch ?? existing.autoWatch;
            if (
              memoChanged &&
              effectiveAutoWatch &&
              settings.autoDetectEnabled &&
              !ACTIVE_TASK_STATUSES.has(existing.status)
            ) {
              patch.detectAfter = new Date(
                Date.now() + Math.max(2, settings.autoDetectDelaySeconds) * 1000,
              ).toISOString();
            }
          }
          if (typeof body.autoWatch === 'boolean') {
            patch.autoWatch = body.autoWatch;
            if (!body.autoWatch) {
              patch.detectAfter = null;
            }
          }
          if (body.detectAfter !== undefined) {
            patch.detectAfter = body.detectAfter;
          }
          if (typeof body.agent === 'string' && body.agent.trim()) patch.agent = body.agent.trim();
          if (typeof body.maxIterations === 'number' && Number.isFinite(body.maxIterations)) {
            patch.maxIterations = Math.max(1, Math.min(10, Math.round(body.maxIterations)));
          }
          if (body.specJson) {
            patch.specJson = body.specJson;
            patch.projectSlug = body.specJson.projectSlug;
            patch.specMarkdown = body.specMarkdown ?? renderSpecMarkdown(body.specJson, patch.memo ?? existing.memo);
          } else if (typeof body.specMarkdown === 'string') {
            patch.specMarkdown = body.specMarkdown;
          }
          const updated = db.patchTask(taskId, patch)!;
          hub.emitTaskUpdated(updated);
          if (patch.detectAfter) {
            const ev = db.addEvent(
              taskId,
              'info',
              'memo_updated',
              `メモが更新されました（約${settings.autoDetectDelaySeconds}秒後にローカルLLMが自動検知します）。`,
            );
            hub.emitTaskEvent(ev);
          }
          sendJson(res, 200, { task: updated });
          return;
        }

        if (!action && method === 'DELETE') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          if (ACTIVE_TASK_STATUSES.has(existing.status)) {
            hub.cancelTaskOnRunner(taskId);
          }
          db.deleteTask(taskId);
          hub.emitTaskDeleted(taskId);
          sendJson(res, 200, { ok: true });
          return;
        }

        if (action === 'start' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          const body = await readJsonBody<{ specOnly?: boolean; agent?: string; maxIterations?: number }>(req);
          const updated = db.patchTask(taskId, {
            status: 'queued',
            detectAfter: null,
            lastError: null,
            specOnly: body.specOnly ?? false,
            agent: body.agent?.trim() || existing.agent,
            maxIterations: body.maxIterations
              ? Math.max(1, Math.min(10, Math.round(body.maxIterations)))
              : existing.maxIterations,
          })!;
          const ev = db.addEvent(
            taskId,
            'info',
            'queued',
            updated.specOnly
              ? '仕様書プレビュー作成をキューに追加しました。'
              : '自動制作・テスト・フィードバックループをキューに追加しました。',
          );
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          hub.tryDispatchNext();
          sendJson(res, 200, { task: updated });
          return;
        }

        if (action === 'feedback' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          const body = await readJsonBody<{ feedback?: string; extraIterations?: number }>(req);
          const feedback = body.feedback?.trim() ?? '';
          if (!feedback) {
            sendJson(res, 400, { error: '追加の仕様フィードバックを入力してください。' });
            return;
          }
          const nextMax = Math.max(
            existing.maxIterations,
            existing.currentIteration + Math.max(1, Math.min(5, body.extraIterations ?? 2)),
          );
          const updated = db.patchTask(taskId, {
            status: 'queued',
            pendingUserFeedback: feedback,
            maxIterations: nextMax,
            lastError: null,
          })!;
          const ev = db.addEvent(
            taskId,
            'info',
            'user_feedback',
            `追加の仕様フィードバックを受け付けました: ${feedback.slice(0, 140)}`,
          );
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          hub.tryDispatchNext();
          sendJson(res, 200, { task: updated });
          return;
        }

        if (action === 'cancel' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          hub.cancelTaskOnRunner(taskId);
          const updated = db.patchTask(taskId, {
            status: existing.localPath ? 'needs_review' : 'draft',
            lastError: 'ユーザー操作により停止しました。',
          })!;
          const ev = db.addEvent(taskId, 'warn', 'cancel', '実行を停止しました。');
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          sendJson(res, 200, { task: updated });
          return;
        }

        if (action === 'done' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          const updated = db.patchTask(taskId, {
            status: 'done',
            lastError: null,
            pendingUserFeedback: null,
          })!;
          const ev = db.addEvent(taskId, 'success', 'done', '手動で完了（Done）にしました。');
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          sendJson(res, 200, { task: updated });
          return;
        }

        if (action === 'dismiss' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          if (existing.orcaSessionId) {
            hub.dismissOrcaSessionQuestion(existing.orcaSessionId);
          }
          const nextStatus =
            existing.status === 'blocked' || existing.status === 'needs_review'
              ? existing.localPath || existing.orcaWorktreeId
                ? 'done'
                : 'memo_only'
              : existing.status;
          const updated = db.patchTask(taskId, {
            status: nextStatus,
            lastError: null,
          })!;
          const ev = db.addEvent(taskId, 'info', 'dismiss', '質問・要対応ステータスを無視しました。');
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          sendJson(res, 200, { task: updated, overview: hub.getOrcaOverview() });
          return;
        }

        if (action === 'spec' && method === 'POST') {
          const existing = db.getTask(taskId);
          if (!existing) {
            sendJson(res, 404, { error: 'タスクが見つかりません。' });
            return;
          }
          const settings = db.getSettings();
          const memoryContext = await hub.recallMemoryContext(`${existing.title} ${existing.memo}`);
          let result: { spec: SpecDocument; markdown: string; model: string };
          if (settings.llmExecutionNode === 'server') {
            result = await generateSpecViaServer(settings, existing.title, existing.memo, memoryContext);
          } else {
            result = await hub.callRunnerRpc('llm_generate_spec', {
              settings,
              title: existing.title,
              memo: existing.memo,
              memoryContext,
            });
          }
          const updated = db.patchTask(taskId, {
            title: result.spec.title,
            projectSlug: result.spec.projectSlug,
            specJson: result.spec,
            specMarkdown: result.markdown,
          })!;
          const ev = db.addEvent(
            taskId,
            'success',
            'spec',
            `仕様書を作成しました（モデル: ${result.model}）。`,
          );
          hub.emitTaskUpdated(updated);
          hub.emitTaskEvent(ev);
          sendJson(res, 200, { task: updated });
          return;
        }
      }

      if (pathname === '/api/settings' && method === 'GET') {
        sendJson(res, 200, { settings: db.getSettings() });
        return;
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        const body = await readJsonBody<Partial<AppSettings>>(req);
        const settings = db.updateSettings(body);
        hub.emitSettingsUpdated(settings);
        void syncMem0LlmConfig(settings);
        if (settings.autoDetectEnabled) {
          hub.tryDispatchNext();
        }
        sendJson(res, 200, { settings });
        return;
      }

      // --- Mem0 Persistent Memory API ---
      if (pathname === '/api/memories/health' && method === 'GET') {
        const settings = db.getSettings();
        const health = await getMem0Health(settings);
        sendJson(res, 200, { health });
        return;
      }

      if (pathname === '/api/memories' && method === 'GET') {
        const settings = db.getSettings();
        const query = url.searchParams.get('q')?.trim() ?? '';
        const limit = Number(url.searchParams.get('limit') || 60);
        const health = await getMem0Health(settings);
        if (!health.ok) {
          sendJson(res, 200, { health, memories: [] });
          return;
        }
        const memories = query
          ? await searchMem0Memories(settings, query, { limit: Math.min(30, limit) })
          : await listMem0Memories(settings, { limit });
        sendJson(res, 200, { health, memories });
        return;
      }

      if (pathname === '/api/memories' && method === 'POST') {
        const settings = db.getSettings();
        const body = await readJsonBody<{ text?: string; project?: string; infer?: boolean }>(req);
        const text = body.text?.trim() ?? '';
        if (!text) {
          sendJson(res, 400, { error: '記憶させる内容を入力してください。' });
          return;
        }
        const metadata: Record<string, unknown> = { source: 'manual' };
        if (body.project?.trim()) metadata.project = body.project.trim();
        const added = await addMem0Memories(settings, {
          text,
          metadata,
          infer: body.infer === true,
        });
        const health = await getMem0Health(settings);
        sendJson(res, 201, { ok: added.ok, results: added.results, health });
        return;
      }

      if (pathname === '/api/memories' && method === 'DELETE') {
        const settings = db.getSettings();
        await clearMem0Memories(settings);
        const health = await getMem0Health(settings);
        sendJson(res, 200, { ok: true, health });
        return;
      }

      const memItemMatch = pathname.match(/^\/api\/memories\/([^/]+)$/);
      if (memItemMatch && method === 'DELETE') {
        const settings = db.getSettings();
        const memoryId = decodeURIComponent(memItemMatch[1]);
        await deleteMem0Memory(settings, memoryId);
        const health = await getMem0Health(settings);
        sendJson(res, 200, { ok: true, health });
        return;
      }

      // --- Autonomy: Conversation Distillation, Improvement Proposals & Auto Option Selection ---
      if (pathname === '/api/autonomy' && method === 'GET') {
        sendJson(res, 200, { autonomy: hub.getAutonomyOverview() });
        return;
      }

      if (pathname === '/api/autonomy/distill' && method === 'POST') {
        const body = await readJsonBody<{
          force?: boolean;
          maxConversations?: number;
          autoProposeAfter?: boolean;
          wait?: boolean;
        }>(req);
        if (body.wait === true) {
          const distillation = await hub.runDistillation({
            force: Boolean(body.force),
            trigger: 'manual',
            maxConversations: body.maxConversations,
            autoProposeAfter: body.autoProposeAfter !== false,
          });
          sendJson(res, 200, { ok: true, distillation, autonomy: hub.getAutonomyOverview() });
          return;
        }
        // Start asynchronously so browser / iOS / iPad requests never time out; live progress streams via WS
        void hub
          .runDistillation({
            force: Boolean(body.force),
            trigger: 'manual',
            maxConversations: body.maxConversations,
            autoProposeAfter: body.autoProposeAfter !== false,
          })
          .catch((err) => {
            console.warn(
              `[api] background distillation error: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        sendJson(res, 202, { ok: true, started: true, autonomy: hub.getAutonomyOverview() });
        return;
      }

      if (pathname === '/api/autonomy/propose' && method === 'POST') {
        const body = await readJsonBody<{
          projectName?: string;
          count?: number;
          wait?: boolean;
        }>(req);
        if (body.wait === false) {
          void hub
            .runProposalGeneration({
              projectName: body.projectName?.trim() || null,
              count: body.count,
            })
            .catch((err) => {
              console.warn(
                `[api] background propose error: ${err instanceof Error ? err.message : String(err)}`,
              );
            });
          sendJson(res, 202, { ok: true, started: true, autonomy: hub.getAutonomyOverview() });
          return;
        }
        const proposals = await hub.runProposalGeneration({
          projectName: body.projectName?.trim() || null,
          count: body.count,
        });
        sendJson(res, 201, { ok: true, created: proposals, autonomy: hub.getAutonomyOverview() });
        return;
      }

      const proposalMatch = pathname.match(
        /^\/api\/autonomy\/proposals\/([^/]+)(?:\/(select|execute|dismiss|observe))?$/,
      );
      if (proposalMatch) {
        const proposalId = decodeURIComponent(proposalMatch[1]);
        const propAction = proposalMatch[2];

        if (!propAction && method === 'DELETE') {
          const ok = hub.deleteProposal(proposalId);
          if (!ok) {
            sendJson(res, 404, { error: '改善案が見つかりません。' });
            return;
          }
          sendJson(res, 200, { ok: true, autonomy: hub.getAutonomyOverview() });
          return;
        }

        if (propAction === 'select' && method === 'POST') {
          const body = await readJsonBody<{ optionId?: string }>(req);
          if (!body.optionId?.trim()) {
            sendJson(res, 400, { error: 'optionId を指定してください。' });
            return;
          }
          const proposal = hub.selectProposalOption(proposalId, body.optionId.trim());
          sendJson(res, 200, { ok: true, proposal, autonomy: hub.getAutonomyOverview() });
          return;
        }

        if (propAction === 'execute' && method === 'POST') {
          const body = await readJsonBody<{ optionId?: string }>(req);
          const { proposal, task } = hub.executeProposal(
            proposalId,
            body.optionId?.trim() || undefined,
          );
          sendJson(res, 200, { ok: true, proposal, task, autonomy: hub.getAutonomyOverview() });
          return;
        }

        if (propAction === 'dismiss' && method === 'POST') {
          const proposal = hub.dismissProposal(proposalId);
          sendJson(res, 200, { ok: true, proposal, autonomy: hub.getAutonomyOverview() });
          return;
        }

        if (propAction === 'observe' && method === 'POST') {
          const body = await readJsonBody<{
            outcome?: 'positive' | 'neutral' | 'negative';
            source?: 'screen_ui' | 'runtime_probe' | 'auto_test';
            summary?: string;
          }>(req);
          if (
            body.outcome !== 'positive' &&
            body.outcome !== 'neutral' &&
            body.outcome !== 'negative'
          ) {
            sendJson(res, 400, { error: 'outcome は positive / neutral / negative で指定してください。' });
            return;
          }
          const proposal = hub.recordProposalObservation({
            proposalId,
            outcome: body.outcome,
            source: body.source ?? 'screen_ui',
            summary: body.summary,
          });
          sendJson(res, 200, { ok: true, proposal, autonomy: hub.getAutonomyOverview() });
          return;
        }
      }

      if (pathname === '/api/runner' && method === 'GET') {
        sendJson(res, 200, { runner: hub.getRunnerStatus() });
        return;
      }

      if (pathname === '/api/runner/refresh' && method === 'POST') {
        const refreshed = await hub.callRunnerRpc('orca_refresh', {}, 20_000);
        sendJson(res, 200, { ok: true, refreshed, runner: hub.getRunnerStatus(), orcaOverview: hub.getOrcaOverview() });
        return;
      }

      // --- Live Orca Projects & Interactive Q&A Routes ---
      if (pathname === '/api/orca/overview' && method === 'GET') {
        sendJson(res, 200, { overview: hub.getOrcaOverview() });
        return;
      }

      if (pathname === '/api/orca/refresh' && method === 'POST') {
        const overview = await hub.callRunnerRpc<OrcaOverview>('orca_overview', {}, 25_000);
        hub.setOrcaOverview(overview);
        sendJson(res, 200, { overview });
        return;
      }

      // Unified context endpoint consumed by the Orca Desktop plugin (sidebar panel & status bar)
      // to display auto-selection history, Mem0 selection reasons, and related memories outside prompts.
      if (pathname === '/api/orca/context' && method === 'GET') {
        const settings = db.getSettings();
        const overview = hub.getOrcaOverview();
        const autonomy = hub.getAutonomyOverview();
        const rawWorkspaceId = (url.searchParams.get('workspaceId') || '').trim();
        const rawProject = (url.searchParams.get('project') || '').trim();
        const rawSessionId = (url.searchParams.get('sessionId') || '')
          .trim()
          .replace(/^orca_session_id:/, '');
        const rawSessionIds = (url.searchParams.get('sessionIds') || '')
          .split(',')
          .map((s) => s.trim().replace(/^orca_session_id:/, ''))
          .filter(Boolean);
        const sessionIdSet = new Set<string>([
          ...(rawSessionId ? [rawSessionId] : []),
          ...rawSessionIds,
        ]);

        let matchedProjectName: string | null = rawProject || null;
        let matchedWorkspaceId: string | null = rawWorkspaceId || null;
        const matchedAgents: Array<{
          sessionId: string;
          projectName: string;
          workspace: string;
          agent: string;
          state: string;
          title: string;
          autoTest: import('@tododone/shared').AutoTestResult | null;
        }> = [];

        for (const proj of overview.projects) {
          if (proj.name === '~') continue;
          const projMatchesName =
            rawProject.length > 0 && proj.name.toLowerCase() === rawProject.toLowerCase();
          for (const wt of proj.worktrees) {
            const wtMatches =
              (rawWorkspaceId.length > 0 &&
                (wt.worktreeId === rawWorkspaceId ||
                  wt.path.replace(/\\/g, '/').toLowerCase() ===
                    rawWorkspaceId.replace(/\\/g, '/').toLowerCase())) ||
              (rawProject.length > 0 &&
                (wt.displayName.toLowerCase() === rawProject.toLowerCase() ||
                  (wt.branch && wt.branch.toLowerCase() === rawProject.toLowerCase())));
            const hasSessionMatch = wt.agents.some((a) => sessionIdSet.has(a.orcaSessionId));
            if (wtMatches || hasSessionMatch || projMatchesName) {
              if (!matchedProjectName || wtMatches || hasSessionMatch) {
                matchedProjectName = proj.name;
              }
              if (!matchedWorkspaceId && (wtMatches || hasSessionMatch)) {
                matchedWorkspaceId = wt.worktreeId;
              }
              for (const ag of wt.agents) {
                if (
                  sessionIdSet.size === 0 ||
                  sessionIdSet.has(ag.orcaSessionId) ||
                  wtMatches ||
                  projMatchesName
                ) {
                  sessionIdSet.add(ag.orcaSessionId);
                  matchedAgents.push({
                    sessionId: ag.orcaSessionId,
                    projectName: proj.name,
                    workspace: wt.displayName,
                    agent: ag.agent,
                    state: ag.state,
                    title: ag.title,
                    autoTest: ag.autoTest ?? null,
                  });
                }
              }
            }
          }
        }

        const matchedProjLower = matchedProjectName?.toLowerCase() ?? null;
        const allDecisions = autonomy.autoDecisions ?? [];
        const sessionAutoDecisions = allDecisions
          .filter(
            (d) =>
              sessionIdSet.has(d.sessionId) ||
              (matchedProjLower !== null && d.projectName.toLowerCase() === matchedProjLower),
          )
          .slice(0, 20);

        const allProposals = autonomy.proposals ?? [];
        const projectProposals = matchedProjLower
          ? allProposals
              .filter((p) => p.projectName.toLowerCase() === matchedProjLower)
              .slice(0, 12)
          : allProposals.slice(0, 12);

        const memoryQuery = (url.searchParams.get('memoryQuery') || '').trim();
        const memoryLimit = Math.max(
          1,
          Math.min(30, Number(url.searchParams.get('memoryLimit') || 12)),
        );
        const mem0Health = await getMem0Health(settings).catch(() => ({
          ok: false,
          enabled: settings.mem0Enabled,
          provider: 'mem0-oss' as const,
          baseUrl: settings.mem0BaseUrl,
          totalMemories: 0,
          error: 'Mem0 unavailable',
        }));

        let memories: import('@tododone/shared').Mem0MemoryItem[] = [];
        if (settings.mem0Enabled && mem0Health.ok) {
          const searchQ = memoryQuery || matchedProjectName || '';
          if (searchQ) {
            memories = await searchMem0Memories(settings, searchQ, { limit: memoryLimit }).catch(
              () => [],
            );
          }
          if (memories.length === 0) {
            memories = await listMem0Memories(settings, { limit: memoryLimit }).catch(() => []);
          }
        }

        const totalMemCount =
          typeof mem0Health.totalMemories === 'number'
            ? mem0Health.totalMemories
            : memories.length;

        // Optional live transcript for the focused session so Orca's HTML plugin panel can
        // display messages with inline `AUTO` hover badges right inside PC Orca Desktop.
        const includeTranscript =
          url.searchParams.get('includeTranscript') === '1' ||
          url.searchParams.get('includeTranscript') === 'true';
        const activeTranscriptSessionId =
          rawSessionId ||
          rawSessionIds[0] ||
          matchedAgents[0]?.sessionId ||
          sessionAutoDecisions[0]?.sessionId ||
          null;
        let activeTranscript: {
          sessionId: string;
          agent: string;
          state: string;
          title: string | null;
          entries: Array<{ index: number; role: string; text: string }>;
        } | null = null;

        if (includeTranscript && activeTranscriptSessionId && hub.isRunnerConnected()) {
          try {
            const tr = await hub.callRunnerRpc<OrcaSessionTranscript>(
              'orca_read_session',
              { sessionId: activeTranscriptSessionId, limit: 100 },
              10_000,
            );
            const msgEntries = (tr.entries ?? [])
              .filter((e) => e.kind === 'message' && typeof e.text === 'string' && e.text.trim().length > 0)
              .slice(-24)
              .map((e) => ({
                index: e.index,
                role: e.role || 'assistant',
                text: e.text!.trim().slice(0, 2200),
              }));
            activeTranscript = {
              sessionId: tr.orcaSessionId || activeTranscriptSessionId,
              agent: tr.agent || 'agent',
              state: tr.state || 'done',
              title: tr.title ?? null,
              entries: msgEntries,
            };
          } catch {
            // Non-fatal: panel still shows AUTO decisions & Mem0 without transcript
          }
        }

        sendJson(res, 200, {
          matchedProjectName,
          matchedWorkspaceId,
          matchedSessionIds: Array.from(sessionIdSet),
          matchedAgents: matchedAgents.slice(0, 10),
          activeTranscript,
          sessionAutoDecisions,
          recentAutoDecisions: allDecisions.slice(0, 25),
          projectProposals,
          recentProposals: allProposals.slice(0, 15),
          memories,
          mem0Health: {
            ...mem0Health,
            totalMemories: totalMemCount,
            memoryCount: totalMemCount,
          },
          distillation: autonomy.distillation,
          settings: {
            mem0Enabled: settings.mem0Enabled,
            autoSelectOptionsEnabled: settings.autoSelectOptionsEnabled,
            stopWhenCompleted: settings.stopWhenCompleted,
            autoTestEnabled: settings.autoDetectEnabled,
          },
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      const orcaSessionMatch = pathname.match(
        /^\/api\/orca\/sessions\/([^/]+)(?:\/(reply|analyze|dismiss|autotest|auto-select|run-command))?$/,
      );
      if (orcaSessionMatch) {
        const sessionId = decodeURIComponent(orcaSessionMatch[1]);
        const action = orcaSessionMatch[2];

        if (!action && method === 'GET') {
          const limit = Number(url.searchParams.get('limit') || 40);
          const rawTranscript = await hub.callRunnerRpc<OrcaSessionTranscript>(
            'orca_read_session',
            { sessionId, limit },
            25_000,
          );
          const transcript = hub.enrichTranscriptWithHumanAction(rawTranscript);
          sendJson(res, 200, { transcript });
          return;
        }

        if (action === 'analyze' && method === 'POST') {
          const plan = await hub.analyzeSessionHumanAction(sessionId, true);
          sendJson(res, 200, { humanAction: plan });
          return;
        }

        if (action === 'auto-select' && method === 'POST') {
          const body = await readJsonBody<{ sendNow?: boolean }>(req);
          const decision = await hub.autoSelectSessionOption(sessionId, {
            sendNow: body.sendNow !== false,
          });
          sendJson(res, 200, {
            ok: Boolean(decision),
            decision,
            autonomy: hub.getAutonomyOverview(),
            overview: hub.getOrcaOverview(),
          });
          return;
        }

        if (action === 'autotest' && method === 'POST') {
          const body = await readJsonBody<{ allowAutoReport?: boolean }>(req);
          const autoTest = await hub.runAutoTestFlowForSession(sessionId, {
            force: true,
            allowAutoReport: body.allowAutoReport !== false,
          });
          sendJson(res, 200, { autoTest, overview: hub.getOrcaOverview() });
          return;
        }

        if (action === 'run-command' && method === 'POST') {
          const body = await readJsonBody<{
            command?: string;
            shell?: import('@tododone/shared').CommandShellKind;
            timeoutSeconds?: number;
          }>(req);
          const command = body.command?.trim() ?? '';
          if (!command) {
            sendJson(res, 400, { error: '実行するコマンドを指定してください。' });
            return;
          }
          const result = await hub.runOrcaSessionCommand(sessionId, {
            command,
            shell: body.shell,
            timeoutSeconds: body.timeoutSeconds,
          });
          sendJson(res, 200, { ok: result.passed, result });
          return;
        }

        if (action === 'dismiss' && method === 'POST') {
          const overview = hub.dismissOrcaSessionQuestion(sessionId);
          sendJson(res, 200, { ok: true, overview });
          return;
        }

        if (action === 'reply' && method === 'POST') {
          const body = await readJsonBody<{
            message?: string;
            target?: string;
            subject?: string;
            type?: 'dispatch' | 'question' | 'status';
          }>(req);
          const message = body.message?.trim() ?? '';
          if (!message) {
            sendJson(res, 400, { error: '送信する回答・メッセージを入力してください。' });
            return;
          }
          const target =
            body.target?.trim() ||
            (sessionId.startsWith('orca_session_id:') || sessionId.startsWith('term_')
              ? sessionId
              : `orca_session_id:${sessionId}`);
          const result = await hub.callRunnerRpc<OrcaSendMessageResult>(
            'orca_send_message',
            {
              target,
              body: message,
              subject: body.subject ?? '回答',
              type: body.type ?? 'dispatch',
            },
            30_000,
          );
          if (!result.ok) {
            sendJson(res, 502, { error: result.detail || 'Orcaセッションへの送信に失敗しました。', result });
            return;
          }
          hub.clearDismissedOrcaSession(sessionId);
          const overview = hub.getOrcaOverview();
          let matchedProjName: string | undefined;
          let matchedLastMsg: string | undefined;
          for (const p of overview.projects) {
            for (const w of p.worktrees) {
              for (const a of w.agents) {
                if (a.orcaSessionId === sessionId) {
                  matchedProjName = p.name;
                  matchedLastMsg = a.lastAssistantMessage ?? undefined;
                }
              }
            }
          }
          hub.rememberHumanReply({
            sessionId,
            projectName: matchedProjName,
            questionText: matchedLastMsg,
            answerText: message,
          });
          sendJson(res, 200, { result });
          return;
        }
      }

      const inboxActionMatch = pathname.match(/^\/api\/orca\/inbox\/([^/]+)\/(reply|dismiss)$/);
      if (inboxActionMatch && method === 'POST') {
        const messageId = decodeURIComponent(inboxActionMatch[1]);
        const inboxAction = inboxActionMatch[2];
        if (inboxAction === 'dismiss') {
          const overview = hub.dismissInboxQuestion(messageId);
          sendJson(res, 200, { ok: true, overview });
          return;
        }
        const body = await readJsonBody<{ message?: string }>(req);
        const message = body.message?.trim() ?? '';
        if (!message) {
          sendJson(res, 400, { error: '返信内容を入力してください。' });
          return;
        }
        const result = await hub.callRunnerRpc<OrcaSendMessageResult>(
          'orca_reply_inbox',
          { messageId, body: message },
          30_000,
        );
        if (!result.ok) {
          sendJson(res, 502, { error: result.detail || 'インボックスへの返信に失敗しました。', result });
          return;
        }
        hub.rememberHumanReply({
          sessionId: messageId,
          projectName: 'Orca Inbox',
          answerText: message,
        });
        sendJson(res, 200, { result });
        return;
      }

      if (pathname === '/api/orca/worktrees/launch' && method === 'POST') {
        const body = await readJsonBody<{
          worktreeId?: string;
          agent?: string;
          prompt?: string;
        }>(req);
        if (!body.worktreeId || !body.prompt?.trim()) {
          sendJson(res, 400, { error: 'worktreeId とメッセージ内容が必要です。' });
          return;
        }
        const settings = db.getSettings();
        const launch = await hub.callRunnerRpc<{
          surface: 'chat' | 'terminal';
          handle: string;
          sessionId: string | null;
        }>(
          'orca_launch_session',
          {
            worktreeId: body.worktreeId,
            agent: body.agent?.trim() || settings.defaultAgent || 'antigravity',
            prompt: body.prompt.trim(),
          },
          45_000,
        );
        sendJson(res, 201, { launch });
        return;
      }

      if (pathname === '/api/llm/models' && method === 'POST') {
        const body = await readJsonBody<Partial<AppSettings>>(req);
        const effective: AppSettings = { ...db.getSettings(), ...body };
        let models: LlmModelInfo[];
        if (effective.llmExecutionNode === 'server') {
          models = await listLlmModels(effective);
        } else {
          models = await hub.callRunnerRpc<LlmModelInfo[]>('llm_models', { settings: effective }, 30_000);
        }
        sendJson(res, 200, { models, node: effective.llmExecutionNode });
        return;
      }

      if (pathname === '/api/llm/test' && method === 'POST') {
        const body = await readJsonBody<Partial<AppSettings>>(req);
        const effective: AppSettings = { ...db.getSettings(), ...body };
        let result: LlmTestResult;
        if (effective.llmExecutionNode === 'server') {
          result = await testLlmConnection(effective, 'server');
        } else {
          result = await hub.callRunnerRpc<LlmTestResult>('llm_test', { settings: effective }, 45_000);
        }
        sendJson(res, 200, { result });
        return;
      }

      if (pathname === '/api/internal/llm/chat' && method === 'POST') {
        const auth = req.headers.authorization ?? '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (token !== runnerToken) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody<{
          settings?: Partial<AppSettings>;
          messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        }>(req);
        const effective: AppSettings = { ...db.getSettings(), ...(body.settings ?? {}) };
        const result = await callLlmChat(effective, body.messages, 240_000);
        sendJson(res, 200, result);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Not Found' });
        return;
      }

      // --- Static Frontend Serving ---
      if (fs.existsSync(webDistDir)) {
        const legacyHtml = path.join(webDistDir, 'legacy.html');
        if (
          (pathname === '/legacy' ||
            pathname === '/legacy/' ||
            (pathname === '/' && shouldServeLegacyUi(req.headers['user-agent'], url.searchParams))) &&
          fs.existsSync(legacyHtml)
        ) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
            Vary: 'User-Agent',
          });
          fs.createReadStream(legacyHtml).pipe(res);
          return;
        }

        const rel = pathname === '/' ? '/index.html' : pathname;
        const resolved = path.resolve(webDistDir, `.${rel}`);
        if (resolved.startsWith(path.resolve(webDistDir)) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          const ext = path.extname(resolved).toLowerCase();
          const headers: Record<string, string> = {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          };
          if (ext === '.html' || pathname === '/legacy.css' || pathname === '/legacy.js') {
            headers['Cache-Control'] = 'no-cache';
          }
          if (pathname === '/' || pathname === '/index.html') {
            headers.Vary = 'User-Agent';
          }
          res.writeHead(200, headers);
          fs.createReadStream(resolved).pipe(res);
          return;
        }
        const indexHtml = path.join(webDistDir, 'index.html');
        if (fs.existsSync(indexHtml)) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
            Vary: 'User-Agent',
          });
          fs.createReadStream(indexHtml).pipe(res);
          return;
        }
      }

      sendJson(res, 200, {
        name: 'ToDoDone Hub Server',
        status: 'running',
        hint: 'Web UI build not found yet. Run `npm run build` to build packages/web.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    hub.handleUpgrade(req, socket, head);
  });

  return {
    server,
    db,
    hub,
    port,
    host,
    runnerToken,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(port, host, () => resolve());
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        hub.close();
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}

// Direct entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createAppServer();
  app.start().then(() => {
    console.log(`[ToDoDone Server] Listening on http://${app.host}:${app.port}`);
    console.log(`[ToDoDone Server] Runner token ready (${app.runnerToken.slice(0, 6)}...${app.runnerToken.slice(-4)})`);
  });

  const shutdown = () => {
    console.log('\n[ToDoDone Server] Shutting down...');
    app.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
