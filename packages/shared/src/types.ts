export type TaskStatus =
  | 'draft'
  | 'memo_only'
  | 'queued'
  | 'triaging'
  | 'specifying'
  | 'scaffolding'
  | 'building'
  | 'testing'
  | 'reviewing'
  | 'fixing'
  | 'blocked'
  | 'needs_review'
  | 'done'
  | 'failed';

export const ACTIVE_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'queued',
  'triaging',
  'specifying',
  'scaffolding',
  'building',
  'testing',
  'reviewing',
  'fixing',
]);

export type TriageAction = 'new_project' | 'existing_project' | 'reply_session' | 'memo_only';

export interface TriageDecision {
  action: TriageAction;
  reason: string;
  targetRepoId: string | null;
  targetSessionId: string | null;
  specInstruction: string;
}

export interface SpecDocument {
  projectSlug: string;
  title: string;
  summary: string;
  targetUsers: string;
  userScenarios: string[];
  functionalRequirements: string[];
  experienceNotes: string[];
  edgeCases: string[];
  acceptanceCriteria: string[];
}

export interface TestCommandResult {
  label: string;
  command: string;
  exitCode: number | null;
  passed: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export interface RuntimeProbeResult {
  kind: 'web' | 'cli' | 'static' | 'none';
  url?: string;
  httpStatus?: number;
  browserSnapshot?: string;
  cliOutput?: string;
  notes: string;
}

export interface TestReport {
  overallPassed: boolean;
  detectedKind: string;
  commands: TestCommandResult[];
  runtimeProbe: RuntimeProbeResult;
  filesSummary: string[];
  readmeExcerpt: string;
  executedAt: string;
}

export interface CriterionEvaluation {
  criterion: string;
  met: boolean;
  note: string;
}

export interface SpecFeedback {
  passed: boolean;
  score: number;
  summary: string;
  criteriaResults: CriterionEvaluation[];
  feedbackForBuilder: string;
  userFacingNotes: string;
}

export interface TaskIteration {
  id: string;
  taskId: string;
  iteration: number;
  kind: 'initial' | 'auto_feedback' | 'user_feedback';
  instructionSent: string;
  agentSummary: string | null;
  testReport: TestReport | null;
  feedback: SpecFeedback | null;
  status: 'running' | 'passed' | 'needs_revision' | 'failed';
  startedAt: string;
  finishedAt: string | null;
}

export interface TaskEvent {
  id: number;
  taskId: string;
  level: 'info' | 'warn' | 'error' | 'success';
  phase: string;
  message: string;
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  memo: string;
  status: TaskStatus;
  agent: string;
  maxIterations: number;
  currentIteration: number;
  autoStart: boolean;
  specOnly: boolean;
  projectSlug: string | null;
  localPath: string | null;
  githubUrl: string | null;
  orcaRepoId: string | null;
  orcaWorktreeId: string | null;
  orcaSessionId: string | null;
  orcaHandle: string | null;
  orcaSurface: 'chat' | 'terminal' | null;
  specJson: SpecDocument | null;
  specMarkdown: string | null;
  lastError: string | null;
  pendingUserFeedback: string | null;
  autoWatch: boolean;
  detectAfter: string | null;
  lastProcessedMemo: string | null;
  triageAction: TriageAction | null;
  triageReason: string | null;
  targetOrcaRepoName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskDetail extends Task {
  iterations: TaskIteration[];
  events: TaskEvent[];
}

export interface InstalledAgentInfo {
  id: string;
  label: string;
  isDefault?: boolean;
}

export interface RunnerStatus {
  connected: boolean;
  runnerId: string | null;
  hostname: string | null;
  platform: string | null;
  orcaReady: boolean;
  ghReady: boolean;
  installedAgents: InstalledAgentInfo[];
  activeTaskId: string | null;
  lastHeartbeatAt: string | null;
}

export type LlmExecutionNode = 'runner' | 'server';

export interface AppSettings {
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmExecutionNode: LlmExecutionNode;
  llmTemperature: number;
  projectsRootDir: string;
  githubAutoCreate: boolean;
  githubVisibility: 'private' | 'public';
  defaultAgent: string;
  defaultMaxIterations: number;
  agentTimeoutMinutes: number;
  testTimeoutSeconds: number;
  autoStartLmStudio: boolean;
  autoDetectEnabled: boolean;
  autoDetectDelaySeconds: number;
  mem0Enabled: boolean;
  mem0BaseUrl: string;
  mem0ApiKey: string;
  mem0UserId: string;
  mem0MaxResults: number;
  autoDistillEnabled: boolean;
  autoProposeEnabled: boolean;
  proposeOnlyMajorIssues: boolean;
  autoSelectOptionsEnabled: boolean;
  autoExecuteProposalsEnabled: boolean;
  autoProposeIntervalMinutes: number;
  stopWhenCompleted: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  llmBaseUrl: 'http://127.0.0.1:1234/v1',
  llmApiKey: '',
  llmModel: '',
  llmExecutionNode: 'runner',
  llmTemperature: 0.3,
  projectsRootDir: 'D:\\AI\\Projects',
  githubAutoCreate: true,
  githubVisibility: 'private',
  defaultAgent: 'antigravity',
  defaultMaxIterations: 3,
  agentTimeoutMinutes: 25,
  testTimeoutSeconds: 120,
  autoStartLmStudio: true,
  autoDetectEnabled: true,
  autoDetectDelaySeconds: 4,
  mem0Enabled: true,
  mem0BaseUrl: 'http://127.0.0.1:3771',
  mem0ApiKey: '',
  mem0UserId: 'default',
  mem0MaxResults: 6,
  autoDistillEnabled: true,
  autoProposeEnabled: true,
  proposeOnlyMajorIssues: true,
  autoSelectOptionsEnabled: true,
  autoExecuteProposalsEnabled: false,
  autoProposeIntervalMinutes: 60,
  stopWhenCompleted: true,
};

export interface Mem0MemoryItem {
  id: string;
  memory: string;
  score?: number | null;
  userId?: string | null;
  agentId?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Mem0HealthStatus {
  ok: boolean;
  enabled: boolean;
  provider: string;
  baseUrl: string;
  embedderModel?: string;
  llmModel?: string;
  totalMemories: number;
  error?: string | null;
}

export type ProjectSelectionMode = 'new' | 'existing';

export interface CreateTaskInput {
  title?: string;
  memo: string;
  agent?: string;
  maxIterations?: number;
  autoStart?: boolean;
  autoWatch?: boolean;
  specOnly?: boolean;
  projectMode?: ProjectSelectionMode;
  newProjectName?: string;
  targetOrcaRepoId?: string | null;
  targetOrcaWorktreeId?: string | null;
  targetOrcaRepoName?: string | null;
  targetLocalPath?: string | null;
}

export interface LlmModelInfo {
  id: string;
  ownedBy?: string;
}

export interface LlmTestResult {
  ok: boolean;
  node: LlmExecutionNode;
  baseUrl: string;
  model: string;
  latencyMs: number;
  replyPreview?: string;
  error?: string;
}

// --- Live Orca Projects & Interactive Q&A ---

export type OrcaAgentState = 'working' | 'waiting' | 'blocked' | 'done' | string;

export interface ExtractedQuestionOption {
  label: string;
  value: string;
  recommended?: boolean;
}

export interface ExtractedQuestion {
  summary: string;
  options: ExtractedQuestionOption[];
}

export type HumanActionKind = 'none' | 'question' | 'device_action' | 'approval' | 'review';

export interface HumanActionStep {
  target?: string;
  instruction: string;
}

export type CommandShellKind = 'powershell' | 'bash' | 'cmd' | 'sh';

export interface ExtractedCommand {
  id: string;
  label: string;
  command: string;
  shell?: CommandShellKind;
  dangerous?: boolean;
  description?: string | null;
}

export interface CommandExecutionResult {
  command: string;
  cwd: string;
  shell: 'powershell' | 'cmd' | 'sh';
  exitCode: number | null;
  passed: boolean;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  executedAt: string;
}

export interface HumanActionPlan {
  needsHumanAction: boolean;
  completed?: boolean;
  kind: HumanActionKind;
  headline: string;
  summary: string;
  steps: HumanActionStep[];
  commands?: ExtractedCommand[];
  options: ExtractedQuestionOption[];
  source: 'llm' | 'heuristic';
  model?: string;
  messageHash: string;
  analyzedAt: string;
}

export type AutoTestStatus =
  | 'idle'
  | 'judging'
  | 'skipped'
  | 'running'
  | 'passed'
  | 'bug_found'
  | 'error';

export interface AutoTestBugItem {
  title: string;
  detail: string;
}

export interface AutoTestJudgment {
  canAutoTest: boolean;
  reason: string;
  focusCheck: string;
}

export interface AutoTestEvaluation {
  passed: boolean;
  summary: string;
  bugs: AutoTestBugItem[];
  reportForOrca: string;
}

export interface AutoTestResult {
  status: AutoTestStatus;
  canAutoTest: boolean;
  judgmentReason: string;
  summary: string;
  bugs: AutoTestBugItem[];
  reportForOrca?: string | null;
  reportedToOrca: boolean;
  reportRound: number;
  commandSummary: string[];
  model?: string;
  messageHash: string;
  updatedAt: string;
}

export interface ProjectTestabilityInfo {
  exists: boolean;
  detectedKind: string;
  hasRunnableTests: boolean;
  availableChecks: string[];
  sampleFiles: string[];
}

export interface OrcaAgentSummary {
  orcaSessionId: string;
  kind: 'chat' | 'terminal';
  agent: string;
  state: OrcaAgentState;
  worktreeId: string;
  repoId: string;
  repo: string;
  workspace: string;
  title: string;
  lastPrompt: string | null;
  lastAssistantMessage: string | null;
  replyTarget: string | null; // orca_session_id:<id> or term_<id>
  canReply: boolean;
  needsAttention: boolean;
  attentionReason: string | null;
  extractedQuestion?: ExtractedQuestion | null;
  humanAction?: HumanActionPlan | null;
  autoTest?: AutoTestResult | null;
  commands?: ExtractedCommand[];
  unread: boolean;
  updatedAt: number;
}

export interface OrcaWorktreeSummary {
  worktreeId: string;
  repoId: string;
  repo: string;
  path: string;
  branch: string | null;
  displayName: string;
  workspaceStatus: string;
  comment: string;
  isMainWorktree: boolean;
  isActive: boolean;
  unread: boolean;
  lastActivityAt: number;
  agents: OrcaAgentSummary[];
}

export interface OrcaProjectSummary {
  repoId: string;
  name: string;
  path: string;
  kind: 'git' | 'folder';
  description: string | null;
  remoteUrl: string | null;
  worktrees: OrcaWorktreeSummary[];
  activeAgentCount: number;
  attentionCount: number;
  totalAgentCount: number;
  lastActivityAt: number;
}

export interface OrcaInboxQuestion {
  id: string;
  type: string;
  subject: string;
  body: string;
  from: string | null;
  to: string | null;
  createdAt: string;
}

export interface OrcaOverview {
  projects: OrcaProjectSummary[];
  inboxQuestions: OrcaInboxQuestion[];
  totalProjects: number;
  activeAgents: number;
  attentionCount: number;
  updatedAt: string | null;
}

export interface OrcaTranscriptEntry {
  index: number;
  kind: 'message' | 'tool' | 'other';
  role?: 'user' | 'assistant' | 'system' | string;
  text?: string;
  toolName?: string;
  toolState?: string;
}

export interface OrcaSessionTranscript {
  orcaSessionId: string;
  kind: 'chat' | 'terminal';
  agent: string;
  state: OrcaAgentState;
  worktreeId: string | null;
  repo: string | null;
  workspace: string | null;
  title: string | null;
  replyTarget: string | null;
  canReply: boolean;
  extractedQuestion?: ExtractedQuestion | null;
  humanAction?: HumanActionPlan | null;
  autoTest?: AutoTestResult | null;
  commands?: ExtractedCommand[];
  entries: OrcaTranscriptEntry[];
  limited: boolean;
  updatedAt: number | null;
}

export interface OrcaSendMessageResult {
  ok: boolean;
  messageId?: string | null;
  warnings: string[];
  detail?: string;
}

export const EMPTY_ORCA_OVERVIEW: OrcaOverview = {
  projects: [],
  inboxQuestions: [],
  totalProjects: 0,
  activeAgents: 0,
  attentionCount: 0,
  updatedAt: null,
};

// --- Conversation Distillation, Autonomous Improvement Proposals & Auto Option Selection ---

export type DistillableConversationSource = 'antigravity_cli' | 'antigravity_ide' | 'orca';

export interface DistillableConversationTurn {
  role: 'user' | 'assistant';
  text: string;
  timestamp?: string | null;
}

export interface DistillableConversation {
  id: string;
  source: DistillableConversationSource;
  project: string;
  title: string;
  updatedAt: string;
  contentHash: string;
  turnCount: number;
  turns: DistillableConversationTurn[];
}

export type DistilledMemoryCategory =
  | 'preference'
  | 'environment'
  | 'project_context'
  | 'decision_pattern'
  | 'pain_point';

export interface DistilledMemoryFact {
  memory: string;
  category: DistilledMemoryCategory;
  project: string;
  confidence: number;
}

export interface DistillationStatus {
  running: boolean;
  lastRunAt: string | null;
  lastTrigger: 'manual' | 'auto' | null;
  totalScanned: number;
  processedCount: number;
  skippedAlreadyDistilled: number;
  memoriesAdded: number;
  memoriesDeduplicated: number;
  errorCount: number;
  lastError: string | null;
  recentFacts: DistilledMemoryFact[];
}

export const INITIAL_DISTILLATION_STATUS: DistillationStatus = {
  running: false,
  lastRunAt: null,
  lastTrigger: null,
  totalScanned: 0,
  processedCount: 0,
  skippedAlreadyDistilled: 0,
  memoriesAdded: 0,
  memoriesDeduplicated: 0,
  errorCount: 0,
  lastError: null,
  recentFacts: [],
};

export interface ImprovementProposalOption {
  id: string;
  label: string;
  summary: string;
  pros: string;
  cons: string;
  specInstruction: string;
}

export type ImprovementProposalCategory =
  | 'ux'
  | 'automation'
  | 'reliability'
  | 'workflow'
  | 'feature';

export type ImprovementProposalStatus =
  | 'proposed'
  | 'selected'
  | 'executing'
  | 'applied'
  | 'dismissed'
  | 'failed';

export type ImprovementProposalSeverity = 'critical' | 'major' | 'minor';

export type ProposalEffectivenessGrade = 'high' | 'medium' | 'low' | 'unevaluated';

export type ProposalPriorityTier = 'high' | 'medium' | 'low' | 'demoted';

export interface ProposalEffectivenessEvaluation {
  grade: ProposalEffectivenessGrade;
  priorityTier: ProposalPriorityTier;
  score: number | null;
  evaluatedSamples: number;
  executionSuccessRate: number | null;
  observedPassRate: number | null;
  demoted: boolean;
  basis: string[];
  updatedAt: string;
}

export type ProposalObservationOutcome = 'positive' | 'neutral' | 'negative';

export interface ProposalObservationRecord {
  id: string;
  proposalId: string;
  projectName: string;
  category: ImprovementProposalCategory;
  source: 'screen_ui' | 'runtime_probe' | 'auto_test';
  outcome: ProposalObservationOutcome;
  summary: string;
  createdAt: string;
}

export interface ImprovementProposal {
  id: string;
  projectName: string;
  repoId: string | null;
  worktreeId: string | null;
  orcaSessionId: string | null;
  title: string;
  category: ImprovementProposalCategory;
  severity?: ImprovementProposalSeverity;
  issueEvidence?: string | null;
  problem: string;
  memoryBasis: string[];
  options: ImprovementProposalOption[];
  selectedOptionId: string | null;
  selectedBy: 'auto' | 'user' | null;
  selectionReason: string | null;
  selectionConfidence: number | null;
  selectionMemoryBasis: string[];
  status: ImprovementProposalStatus;
  linkedTaskId: string | null;
  executionSummary: string | null;
  effectiveness?: ProposalEffectivenessEvaluation | null;
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AutoDecisionStatus =
  | 'auto_sent'
  | 'suggested'
  | 'skipped_unsafe'
  | 'completed_no_action'
  | 'failed';

export interface AutoDecisionRecord {
  id: string;
  sessionId: string;
  projectName: string;
  sessionTitle: string | null;
  questionHeadline: string;
  questionSummary: string;
  actionKind: HumanActionKind;
  options: ExtractedQuestionOption[];
  selectedOptionIndex: number | null;
  selectedLabel: string | null;
  selectedValue: string | null;
  reason: string;
  confidence: number;
  memoryBasis: string[];
  status: AutoDecisionStatus;
  sentToOrca: boolean;
  error: string | null;
  model: string | null;
  messageHash: string;
  createdAt: string;
}

export interface AutoOptionSelectionResult {
  canAutoSelect: boolean;
  completedNoAction?: boolean;
  selectedIndex: number;
  selectedOptionId?: string | null;
  reason: string;
  confidence: number;
  memoryBasis: string[];
  safetyNote?: string | null;
}

export interface AutonomyOverview {
  distillation: DistillationStatus;
  generatingProposals: boolean;
  lastProposalRunAt: string | null;
  lastProposalNote?: string | null;
  lastProposalError: string | null;
  proposals: ImprovementProposal[];
  autoDecisions: AutoDecisionRecord[];
}

export const EMPTY_AUTONOMY_OVERVIEW: AutonomyOverview = {
  distillation: { ...INITIAL_DISTILLATION_STATUS },
  generatingProposals: false,
  lastProposalRunAt: null,
  lastProposalNote: null,
  lastProposalError: null,
  proposals: [],
  autoDecisions: [],
};

// --- WebSocket Protocol ---

export type UiWsMessage =
  | {
      type: 'snapshot';
      tasks: Task[];
      runner: RunnerStatus;
      settings: AppSettings;
      orcaOverview: OrcaOverview;
      autonomy?: AutonomyOverview;
    }
  | { type: 'task_updated'; task: Task }
  | { type: 'task_deleted'; taskId: string }
  | { type: 'iteration_updated'; iteration: TaskIteration }
  | { type: 'task_event'; event: TaskEvent }
  | { type: 'runner_status'; runner: RunnerStatus }
  | { type: 'orca_overview'; overview: OrcaOverview }
  | { type: 'settings_updated'; settings: AppSettings }
  | { type: 'autonomy_updated'; autonomy: AutonomyOverview };

export type RunnerRpcMethod =
  | 'llm_models'
  | 'llm_test'
  | 'llm_generate_spec'
  | 'llm_analyze_human_action'
  | 'llm_judge_auto_test'
  | 'llm_evaluate_auto_test'
  | 'llm_distill_conversations'
  | 'llm_generate_proposals'
  | 'llm_select_option'
  | 'conversations_scan'
  | 'project_inspect_testability'
  | 'project_run_verification'
  | 'project_run_command'
  | 'orca_refresh'
  | 'orca_overview'
  | 'orca_read_session'
  | 'orca_send_message'
  | 'orca_reply_inbox'
  | 'orca_launch_session'
  | 'orca_set_worktree_comment';

export type RunTaskMode =
  | 'full'
  | 'spec_only'
  | 'continue_feedback'
  | 'auto_detect'
  | 'auto_update';

export type ServerToRunnerMessage =
  | { type: 'welcome'; serverTime: string }
  | {
      type: 'run_task';
      task: Task;
      settings: AppSettings;
      mode: RunTaskMode;
      userFeedback?: string;
      memoryContext?: string | null;
    }
  | { type: 'cancel_task'; taskId: string }
  | { type: 'rpc_request'; requestId: string; method: RunnerRpcMethod; payload: unknown };

export type RunnerToServerMessage =
  | {
      type: 'hello';
      runnerId: string;
      hostname: string;
      platform: string;
      orcaReady: boolean;
      ghReady: boolean;
      installedAgents: InstalledAgentInfo[];
      activeTaskId: string | null;
      orcaOverview?: OrcaOverview;
    }
  | {
      type: 'heartbeat';
      orcaReady: boolean;
      ghReady: boolean;
      installedAgents: InstalledAgentInfo[];
      activeTaskId: string | null;
      orcaOverview?: OrcaOverview;
    }
  | {
      type: 'orca_overview';
      overview: OrcaOverview;
    }
  | {
      type: 'task_patch';
      taskId: string;
      patch: Partial<Task>;
    }
  | {
      type: 'task_event';
      taskId: string;
      level: TaskEvent['level'];
      phase: string;
      message: string;
    }
  | {
      type: 'iteration_upsert';
      iteration: TaskIteration;
    }
  | {
      type: 'task_finished';
      taskId: string;
      finalStatus: TaskStatus;
      error?: string | null;
    }
  | {
      type: 'rpc_response';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
    };
