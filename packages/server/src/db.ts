import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  sanitizeSlug,
  type AppSettings,
  type AutoDecisionRecord,
  type CreateTaskInput,
  type ImprovementProposal,
  type SpecDocument,
  type SpecFeedback,
  type Task,
  type TaskDetail,
  type TaskEvent,
  type TaskIteration,
  type TaskStatus,
  type TestReport,
  type TriageAction,
} from '@tododone/shared';

interface TaskRow {
  id: string;
  title: string;
  memo: string;
  status: string;
  agent: string;
  max_iterations: number;
  current_iteration: number;
  auto_start: number;
  spec_only: number;
  project_slug: string | null;
  local_path: string | null;
  github_url: string | null;
  orca_repo_id: string | null;
  orca_worktree_id: string | null;
  orca_session_id: string | null;
  orca_handle: string | null;
  orca_surface: string | null;
  spec_json: string | null;
  spec_markdown: string | null;
  last_error: string | null;
  pending_user_feedback: string | null;
  auto_watch: number;
  detect_after: string | null;
  last_processed_memo: string | null;
  triage_action: string | null;
  triage_reason: string | null;
  target_orca_repo_name: string | null;
  created_at: string;
  updated_at: string;
}

interface IterationRow {
  id: string;
  task_id: string;
  iteration: number;
  kind: string;
  instruction_sent: string;
  agent_summary: string | null;
  test_report_json: string | null;
  feedback_json: string | null;
  status: string;
  started_at: string;
  finished_at: string | null;
}

interface EventRow {
  id: number;
  task_id: string;
  level: string;
  phase: string;
  message: string;
  created_at: string;
}

function safeJsonParse<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    memo: row.memo,
    status: row.status as TaskStatus,
    agent: row.agent,
    maxIterations: row.max_iterations,
    currentIteration: row.current_iteration,
    autoStart: Boolean(row.auto_start),
    specOnly: Boolean(row.spec_only),
    projectSlug: row.project_slug,
    localPath: row.local_path,
    githubUrl: row.github_url,
    orcaRepoId: row.orca_repo_id,
    orcaWorktreeId: row.orca_worktree_id,
    orcaSessionId: row.orca_session_id,
    orcaHandle: row.orca_handle,
    orcaSurface: (row.orca_surface as Task['orcaSurface']) ?? null,
    specJson: safeJsonParse<SpecDocument>(row.spec_json),
    specMarkdown: row.spec_markdown,
    lastError: row.last_error,
    pendingUserFeedback: row.pending_user_feedback,
    autoWatch: row.auto_watch === undefined ? true : Boolean(row.auto_watch),
    detectAfter: row.detect_after ?? null,
    lastProcessedMemo: row.last_processed_memo ?? null,
    triageAction: (row.triage_action as TriageAction | null) ?? null,
    triageReason: row.triage_reason ?? null,
    targetOrcaRepoName: row.target_orca_repo_name ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToIteration(row: IterationRow): TaskIteration {
  return {
    id: row.id,
    taskId: row.task_id,
    iteration: row.iteration,
    kind: row.kind as TaskIteration['kind'],
    instructionSent: row.instruction_sent,
    agentSummary: row.agent_summary,
    testReport: safeJsonParse<TestReport>(row.test_report_json),
    feedback: safeJsonParse<SpecFeedback>(row.feedback_json),
    status: row.status as TaskIteration['status'],
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function rowToEvent(row: EventRow): TaskEvent {
  return {
    id: row.id,
    taskId: row.task_id,
    level: row.level as TaskEvent['level'],
    phase: row.phase,
    message: row.message,
    createdAt: row.created_at,
  };
}

export class AppDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        memo TEXT NOT NULL,
        status TEXT NOT NULL,
        agent TEXT NOT NULL,
        max_iterations INTEGER NOT NULL,
        current_iteration INTEGER NOT NULL DEFAULT 0,
        auto_start INTEGER NOT NULL DEFAULT 1,
        spec_only INTEGER NOT NULL DEFAULT 0,
        project_slug TEXT,
        local_path TEXT,
        github_url TEXT,
        orca_repo_id TEXT,
        orca_worktree_id TEXT,
        orca_session_id TEXT,
        orca_handle TEXT,
        orca_surface TEXT,
        spec_json TEXT,
        spec_markdown TEXT,
        last_error TEXT,
        pending_user_feedback TEXT,
        auto_watch INTEGER NOT NULL DEFAULT 1,
        detect_after TEXT,
        last_processed_memo TEXT,
        triage_action TEXT,
        triage_reason TEXT,
        target_orca_repo_name TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_iterations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        iteration INTEGER NOT NULL,
        kind TEXT NOT NULL,
        instruction_sent TEXT NOT NULL,
        agent_summary TEXT,
        test_report_json TEXT,
        feedback_json TEXT,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_iterations_task ON task_iterations(task_id, iteration);

      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        level TEXT NOT NULL,
        phase TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_task ON task_events(task_id, id);

      CREATE TABLE IF NOT EXISTS improvement_proposals (
        id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_proposals_updated ON improvement_proposals(updated_at DESC);

      CREATE TABLE IF NOT EXISTS auto_decisions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_hash TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_auto_decisions_created ON auto_decisions(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_auto_decisions_session ON auto_decisions(session_id, message_hash);
    `);

    // Additive column migration for existing databases
    const cols = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
    const existingCols = new Set(cols.map((c) => c.name));
    const additions: Array<[string, string]> = [
      ['auto_watch', 'INTEGER NOT NULL DEFAULT 1'],
      ['detect_after', 'TEXT'],
      ['last_processed_memo', 'TEXT'],
      ['triage_action', 'TEXT'],
      ['triage_reason', 'TEXT'],
      ['target_orca_repo_name', 'TEXT'],
    ];
    for (const [col, def] of additions) {
      if (!existingCols.has(col)) {
        this.db.exec(`ALTER TABLE tasks ADD COLUMN ${col} ${def};`);
      }
    }
  }

  close(): void {
    this.db.close();
  }

  getKv(key: string): string | null {
    const stmt = this.db.prepare('SELECT value FROM kv_store WHERE key = ?');
    const row = stmt.get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setKv(key: string, value: string): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    stmt.run(key, value, now);
  }

  getOrCreateRunnerToken(envToken?: string): string {
    if (envToken && envToken.trim().length >= 8) {
      return envToken.trim();
    }
    const existing = this.getKv('runner_token');
    if (existing) return existing;
    const generated = crypto.randomBytes(24).toString('hex');
    this.setKv('runner_token', generated);
    return generated;
  }

  getSettings(): AppSettings {
    const raw = this.getKv('app_settings');
    const parsed = safeJsonParse<Partial<AppSettings>>(raw);
    return { ...DEFAULT_SETTINGS, ...(parsed ?? {}) };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const merged: AppSettings = {
      ...current,
      ...patch,
      llmTemperature:
        typeof patch.llmTemperature === 'number' && Number.isFinite(patch.llmTemperature)
          ? Math.max(0, Math.min(1.5, patch.llmTemperature))
          : current.llmTemperature,
      defaultMaxIterations:
        typeof patch.defaultMaxIterations === 'number' && Number.isFinite(patch.defaultMaxIterations)
          ? Math.max(1, Math.min(10, Math.round(patch.defaultMaxIterations)))
          : current.defaultMaxIterations,
      agentTimeoutMinutes:
        typeof patch.agentTimeoutMinutes === 'number' && Number.isFinite(patch.agentTimeoutMinutes)
          ? Math.max(2, Math.min(180, Math.round(patch.agentTimeoutMinutes)))
          : current.agentTimeoutMinutes,
      testTimeoutSeconds:
        typeof patch.testTimeoutSeconds === 'number' && Number.isFinite(patch.testTimeoutSeconds)
          ? Math.max(15, Math.min(900, Math.round(patch.testTimeoutSeconds)))
          : current.testTimeoutSeconds,
      autoDetectDelaySeconds:
        typeof patch.autoDetectDelaySeconds === 'number' && Number.isFinite(patch.autoDetectDelaySeconds)
          ? Math.max(2, Math.min(120, Math.round(patch.autoDetectDelaySeconds)))
          : current.autoDetectDelaySeconds,
      mem0MaxResults:
        typeof patch.mem0MaxResults === 'number' && Number.isFinite(patch.mem0MaxResults)
          ? Math.max(1, Math.min(20, Math.round(patch.mem0MaxResults)))
          : current.mem0MaxResults,
      autoProposeIntervalMinutes:
        typeof patch.autoProposeIntervalMinutes === 'number' &&
        Number.isFinite(patch.autoProposeIntervalMinutes)
          ? Math.max(10, Math.min(1440, Math.round(patch.autoProposeIntervalMinutes)))
          : current.autoProposeIntervalMinutes,
    };
    this.setKv('app_settings', JSON.stringify(merged));
    return merged;
  }

  listTasks(): Task[] {
    const stmt = this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC');
    const rows = stmt.all() as unknown as TaskRow[];
    return rows.map(rowToTask);
  }

  getTask(id: string): Task | null {
    const stmt = this.db.prepare('SELECT * FROM tasks WHERE id = ?');
    const row = stmt.get(id) as unknown as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  getTaskDetail(id: string): TaskDetail | null {
    const task = this.getTask(id);
    if (!task) return null;
    const iterations = this.listIterations(id);
    const events = this.listEvents(id, 300);
    return { ...task, iterations, events };
  }

  createTask(input: CreateTaskInput): Task {
    const settings = this.getSettings();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const id = crypto.randomUUID();
    const memo = input.memo.trim();
    const derivedTitle =
      input.title && input.title.trim().length > 0
        ? input.title.trim()
        : memo.split(/\r?\n/)[0].trim().slice(0, 60) || '無題のメモ';
    const autoWatch = input.autoWatch !== undefined ? Boolean(input.autoWatch) : true;
    const autoStart = input.autoStart !== undefined ? Boolean(input.autoStart) : false;
    const specOnly = Boolean(input.specOnly);
    const status: TaskStatus = autoStart ? 'queued' : 'draft';
    const detectAfter =
      !autoStart && autoWatch && settings.autoDetectEnabled
        ? new Date(nowMs + Math.max(2, settings.autoDetectDelaySeconds) * 1000).toISOString()
        : null;
    const agent = (input.agent && input.agent.trim()) || settings.defaultAgent || 'antigravity';
    const maxIterations = Math.max(
      1,
      Math.min(10, Math.round(input.maxIterations ?? settings.defaultMaxIterations)),
    );

    const projectMode = input.projectMode ?? (input.targetOrcaRepoId ? 'existing' : 'new');
    const isExisting = projectMode === 'existing' && Boolean(input.targetOrcaRepoId);
    const customNewName = !isExisting && input.newProjectName?.trim() ? input.newProjectName.trim() : null;
    const projectSlug = isExisting
      ? input.targetOrcaRepoName?.trim() || null
      : customNewName
        ? sanitizeSlug(customNewName)
        : null;
    const localPath = isExisting ? input.targetLocalPath?.trim() || null : null;
    const orcaRepoId = isExisting ? input.targetOrcaRepoId?.trim() || null : null;
    const orcaWorktreeId = isExisting ? input.targetOrcaWorktreeId?.trim() || null : null;
    const targetOrcaRepoName = isExisting
      ? input.targetOrcaRepoName?.trim() || null
      : customNewName;
    const triageAction = isExisting ? 'existing_project' : 'new_project';
    const triageReason = isExisting
      ? `既存プロジェクト「${targetOrcaRepoName ?? orcaRepoId}」を選択`
      : customNewName
        ? `新規プロジェクト「${customNewName}」を作成 (${settings.projectsRootDir})`
        : `新規プロジェクトを自動作成 (${settings.projectsRootDir})`;

    const stmt = this.db.prepare(`
      INSERT INTO tasks (
        id, title, memo, status, agent, max_iterations, current_iteration,
        auto_start, spec_only, project_slug, local_path, orca_repo_id, orca_worktree_id,
        auto_watch, detect_after, triage_action, triage_reason, target_orca_repo_name,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      derivedTitle,
      memo,
      status,
      agent,
      maxIterations,
      autoStart ? 1 : 0,
      specOnly ? 1 : 0,
      projectSlug,
      localPath,
      orcaRepoId,
      orcaWorktreeId,
      autoWatch ? 1 : 0,
      detectAfter,
      triageAction,
      triageReason,
      targetOrcaRepoName,
      now,
      now,
    );

    return this.getTask(id)!;
  }

  patchTask(id: string, patch: Partial<Task>): Task | null {
    const existing = this.getTask(id);
    if (!existing) return null;

    const merged: Task = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const stmt = this.db.prepare(`
      UPDATE tasks SET
        title = ?,
        memo = ?,
        status = ?,
        agent = ?,
        max_iterations = ?,
        current_iteration = ?,
        auto_start = ?,
        spec_only = ?,
        project_slug = ?,
        local_path = ?,
        github_url = ?,
        orca_repo_id = ?,
        orca_worktree_id = ?,
        orca_session_id = ?,
        orca_handle = ?,
        orca_surface = ?,
        spec_json = ?,
        spec_markdown = ?,
        last_error = ?,
        pending_user_feedback = ?,
        auto_watch = ?,
        detect_after = ?,
        last_processed_memo = ?,
        triage_action = ?,
        triage_reason = ?,
        target_orca_repo_name = ?,
        updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      merged.title,
      merged.memo,
      merged.status,
      merged.agent,
      merged.maxIterations,
      merged.currentIteration,
      merged.autoStart ? 1 : 0,
      merged.specOnly ? 1 : 0,
      merged.projectSlug,
      merged.localPath,
      merged.githubUrl,
      merged.orcaRepoId,
      merged.orcaWorktreeId,
      merged.orcaSessionId,
      merged.orcaHandle,
      merged.orcaSurface,
      merged.specJson ? JSON.stringify(merged.specJson) : null,
      merged.specMarkdown,
      merged.lastError,
      merged.pendingUserFeedback,
      merged.autoWatch ? 1 : 0,
      merged.detectAfter,
      merged.lastProcessedMemo,
      merged.triageAction,
      merged.triageReason,
      merged.targetOrcaRepoName,
      merged.updatedAt,
      id,
    );

    return this.getTask(id);
  }

  deleteTask(id: string): boolean {
    const stmt = this.db.prepare('DELETE FROM tasks WHERE id = ?');
    const result = stmt.run(id);
    return Number(result.changes) > 0;
  }

  nextQueuedTask(): Task | null {
    const stmt = this.db.prepare(
      "SELECT * FROM tasks WHERE status = 'queued' ORDER BY updated_at ASC LIMIT 1",
    );
    const row = stmt.get() as unknown as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  nextAutoDetectTask(nowIso: string): Task | null {
    const stmt = this.db.prepare(`
      SELECT * FROM tasks
      WHERE auto_watch = 1
        AND detect_after IS NOT NULL
        AND detect_after <= ?
        AND status IN ('draft', 'memo_only', 'needs_review', 'done', 'failed')
      ORDER BY detect_after ASC
      LIMIT 1
    `);
    const row = stmt.get(nowIso) as unknown as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  listIterations(taskId: string): TaskIteration[] {
    const stmt = this.db.prepare(
      'SELECT * FROM task_iterations WHERE task_id = ? ORDER BY iteration ASC, started_at ASC',
    );
    const rows = stmt.all(taskId) as unknown as IterationRow[];
    return rows.map(rowToIteration);
  }

  upsertIteration(iter: TaskIteration): TaskIteration {
    const stmt = this.db.prepare(`
      INSERT INTO task_iterations (
        id, task_id, iteration, kind, instruction_sent, agent_summary,
        test_report_json, feedback_json, status, started_at, finished_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        iteration = excluded.iteration,
        kind = excluded.kind,
        instruction_sent = excluded.instruction_sent,
        agent_summary = excluded.agent_summary,
        test_report_json = excluded.test_report_json,
        feedback_json = excluded.feedback_json,
        status = excluded.status,
        started_at = excluded.started_at,
        finished_at = excluded.finished_at
    `);
    stmt.run(
      iter.id,
      iter.taskId,
      iter.iteration,
      iter.kind,
      iter.instructionSent,
      iter.agentSummary,
      iter.testReport ? JSON.stringify(iter.testReport) : null,
      iter.feedback ? JSON.stringify(iter.feedback) : null,
      iter.status,
      iter.startedAt,
      iter.finishedAt,
    );
    return iter;
  }

  addEvent(
    taskId: string,
    level: TaskEvent['level'],
    phase: string,
    message: string,
  ): TaskEvent {
    const createdAt = new Date().toISOString();
    const stmt = this.db.prepare(
      'INSERT INTO task_events (task_id, level, phase, message, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const result = stmt.run(taskId, level, phase, message, createdAt);
    return {
      id: Number(result.lastInsertRowid),
      taskId,
      level,
      phase,
      message,
      createdAt,
    };
  }

  listEvents(taskId: string, limit = 200): TaskEvent[] {
    const stmt = this.db.prepare(
      'SELECT * FROM task_events WHERE task_id = ? ORDER BY id DESC LIMIT ?',
    );
    const rows = stmt.all(taskId, limit) as unknown as EventRow[];
    return rows.reverse().map(rowToEvent);
  }

  // --- Improvement Proposals ---

  listProposals(limit = 80): ImprovementProposal[] {
    const stmt = this.db.prepare(
      'SELECT payload_json FROM improvement_proposals ORDER BY updated_at DESC LIMIT ?',
    );
    const rows = stmt.all(limit) as Array<{ payload_json: string }>;
    const out: ImprovementProposal[] = [];
    for (const row of rows) {
      const parsed = safeJsonParse<ImprovementProposal>(row.payload_json);
      if (parsed && parsed.id) out.push(parsed);
    }
    return out;
  }

  getProposal(id: string): ImprovementProposal | null {
    const stmt = this.db.prepare('SELECT payload_json FROM improvement_proposals WHERE id = ?');
    const row = stmt.get(id) as { payload_json: string } | undefined;
    return row ? safeJsonParse<ImprovementProposal>(row.payload_json) : null;
  }

  upsertProposal(proposal: ImprovementProposal): ImprovementProposal {
    const stmt = this.db.prepare(`
      INSERT INTO improvement_proposals (id, project_name, status, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        project_name = excluded.project_name,
        status = excluded.status,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      proposal.id,
      proposal.projectName,
      proposal.status,
      JSON.stringify(proposal),
      proposal.createdAt,
      proposal.updatedAt,
    );
    return proposal;
  }

  patchProposal(id: string, patch: Partial<ImprovementProposal>): ImprovementProposal | null {
    const existing = this.getProposal(id);
    if (!existing) return null;
    const merged: ImprovementProposal = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    return this.upsertProposal(merged);
  }

  deleteProposal(id: string): boolean {
    const stmt = this.db.prepare('DELETE FROM improvement_proposals WHERE id = ?');
    const res = stmt.run(id);
    return Number(res.changes) > 0;
  }

  // --- Auto-Selection Decisions ---

  listAutoDecisions(limit = 60): AutoDecisionRecord[] {
    const stmt = this.db.prepare(
      'SELECT payload_json FROM auto_decisions ORDER BY created_at DESC LIMIT ?',
    );
    const rows = stmt.all(limit) as Array<{ payload_json: string }>;
    const out: AutoDecisionRecord[] = [];
    for (const row of rows) {
      const parsed = safeJsonParse<AutoDecisionRecord>(row.payload_json);
      if (parsed && parsed.id) out.push(parsed);
    }
    return out;
  }

  findAutoDecisionBySessionHash(
    sessionId: string,
    messageHash: string,
  ): AutoDecisionRecord | null {
    const stmt = this.db.prepare(
      'SELECT payload_json FROM auto_decisions WHERE session_id = ? AND message_hash = ? ORDER BY created_at DESC LIMIT 1',
    );
    const row = stmt.get(sessionId, messageHash) as { payload_json: string } | undefined;
    return row ? safeJsonParse<AutoDecisionRecord>(row.payload_json) : null;
  }

  upsertAutoDecision(record: AutoDecisionRecord): AutoDecisionRecord {
    const stmt = this.db.prepare(`
      INSERT INTO auto_decisions (id, session_id, message_hash, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        payload_json = excluded.payload_json
    `);
    stmt.run(
      record.id,
      record.sessionId,
      record.messageHash,
      JSON.stringify(record),
      record.createdAt,
    );
    return record;
  }
}
