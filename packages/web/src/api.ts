import type {
  AppSettings,
  AutoDecisionRecord,
  AutonomyOverview,
  AutoTestResult,
  CommandExecutionResult,
  CommandShellKind,
  CreateTaskInput,
  DistillationStatus,
  HumanActionPlan,
  ImprovementProposal,
  LlmModelInfo,
  LlmTestResult,
  Mem0HealthStatus,
  Mem0MemoryItem,
  OrcaOverview,
  OrcaSendMessageResult,
  OrcaSessionTranscript,
  RunnerStatus,
  Task,
  TaskDetail,
} from '@tododone/shared';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  listTasks: () => request<{ tasks: Task[] }>('/api/tasks'),
  getTask: (id: string) => request<{ task: TaskDetail }>(`/api/tasks/${encodeURIComponent(id)}`),
  createTask: (input: CreateTaskInput) =>
    request<{ task: Task }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  patchTask: (id: string, patch: Record<string, unknown>) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  startTask: (id: string, opts?: { specOnly?: boolean; agent?: string; maxIterations?: number }) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    }),
  generateSpecOnly: (id: string) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}/spec`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  sendFeedback: (id: string, feedback: string, extraIterations = 2) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ feedback, extraIterations }),
    }),
  cancelTask: (id: string) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  markDone: (id: string) =>
    request<{ task: Task }>(`/api/tasks/${encodeURIComponent(id)}/done`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  dismissTaskQuestion: (id: string) =>
    request<{ task: Task; overview: OrcaOverview }>(`/api/tasks/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  refreshRunner: () => request<{ ok: boolean; runner: RunnerStatus }>('/api/runner/refresh', { method: 'POST', body: '{}' }),
  fetchLlmModels: (settings: Partial<AppSettings>) =>
    request<{ models: LlmModelInfo[]; node: string }>('/api/llm/models', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),
  testLlm: (settings: Partial<AppSettings>) =>
    request<{ result: LlmTestResult }>('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),
  getOrcaOverview: () => request<{ overview: OrcaOverview }>('/api/orca/overview'),
  refreshOrcaOverview: () =>
    request<{ overview: OrcaOverview }>('/api/orca/refresh', {
      method: 'POST',
      body: '{}',
    }),
  readOrcaSession: (sessionId: string, limit = 40) =>
    request<{ transcript: OrcaSessionTranscript }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}?limit=${limit}`,
    ),
  analyzeOrcaSession: (sessionId: string) =>
    request<{ humanAction: HumanActionPlan | null }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}/analyze`,
      {
        method: 'POST',
        body: '{}',
      },
    ),
  runOrcaSessionAutoTest: (sessionId: string, allowAutoReport = true) =>
    request<{ autoTest: AutoTestResult; overview: OrcaOverview }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}/autotest`,
      {
        method: 'POST',
        body: JSON.stringify({ allowAutoReport }),
      },
    ),
  runOrcaSessionCommand: (
    sessionId: string,
    input: { command: string; shell?: CommandShellKind; timeoutSeconds?: number },
  ) =>
    request<{ ok: boolean; result: CommandExecutionResult }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}/run-command`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),
  dismissOrcaSession: (sessionId: string) =>
    request<{ ok: boolean; overview: OrcaOverview }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}/dismiss`,
      {
        method: 'POST',
        body: '{}',
      },
    ),
  dismissOrcaInbox: (messageId: string) =>
    request<{ ok: boolean; overview: OrcaOverview }>(
      `/api/orca/inbox/${encodeURIComponent(messageId)}/dismiss`,
      {
        method: 'POST',
        body: '{}',
      },
    ),
  replyOrcaSession: (
    sessionId: string,
    message: string,
    opts?: { target?: string; subject?: string; type?: 'dispatch' | 'question' | 'status' },
  ) =>
    request<{ result: OrcaSendMessageResult }>(
      `/api/orca/sessions/${encodeURIComponent(sessionId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ message, ...(opts ?? {}) }),
      },
    ),
  replyOrcaInbox: (messageId: string, message: string) =>
    request<{ result: OrcaSendMessageResult }>(
      `/api/orca/inbox/${encodeURIComponent(messageId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ message }),
      },
    ),
  launchOrcaSession: (worktreeId: string, agent: string, prompt: string) =>
    request<{ launch: { surface: 'chat' | 'terminal'; handle: string; sessionId: string | null } }>(
      '/api/orca/worktrees/launch',
      {
        method: 'POST',
        body: JSON.stringify({ worktreeId, agent, prompt }),
      },
    ),
  getMem0Health: () => request<{ health: Mem0HealthStatus }>('/api/memories/health'),
  getMemories: (q?: string, limit = 150) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (q && q.trim()) params.set('q', q.trim());
    return request<{ health: Mem0HealthStatus; memories: Mem0MemoryItem[] }>(
      `/api/memories?${params.toString()}`,
    );
  },
  addMemory: (input: { text: string; project?: string; infer?: boolean }) =>
    request<{ ok: boolean; results: Mem0MemoryItem[]; health: Mem0HealthStatus }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteMemory: (memoryId: string) =>
    request<{ ok: boolean; health: Mem0HealthStatus }>(
      `/api/memories/${encodeURIComponent(memoryId)}`,
      { method: 'DELETE' },
    ),
  clearMemories: () =>
    request<{ ok: boolean; health: Mem0HealthStatus }>('/api/memories', { method: 'DELETE' }),
  getAutonomy: () => request<{ autonomy: AutonomyOverview }>('/api/autonomy'),
  triggerDistillation: (opts?: { force?: boolean; autoProposeAfter?: boolean; wait?: boolean }) =>
    request<{ ok: boolean; started?: boolean; distillation?: DistillationStatus; autonomy: AutonomyOverview }>(
      '/api/autonomy/distill',
      {
        method: 'POST',
        body: JSON.stringify(opts ?? {}),
      },
    ),
  generateProposals: (opts?: { projectName?: string; count?: number; wait?: boolean }) =>
    request<{ ok: boolean; started?: boolean; created?: ImprovementProposal[]; autonomy: AutonomyOverview }>(
      '/api/autonomy/propose',
      {
        method: 'POST',
        body: JSON.stringify(opts ?? { wait: false }),
      },
    ),
  selectProposalOption: (proposalId: string, optionId: string) =>
    request<{ ok: boolean; proposal: ImprovementProposal; autonomy: AutonomyOverview }>(
      `/api/autonomy/proposals/${encodeURIComponent(proposalId)}/select`,
      {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      },
    ),
  executeProposal: (proposalId: string, optionId?: string) =>
    request<{ ok: boolean; proposal: ImprovementProposal; task: Task; autonomy: AutonomyOverview }>(
      `/api/autonomy/proposals/${encodeURIComponent(proposalId)}/execute`,
      {
        method: 'POST',
        body: JSON.stringify(optionId ? { optionId } : {}),
      },
    ),
  dismissProposal: (proposalId: string) =>
    request<{ ok: boolean; proposal: ImprovementProposal; autonomy: AutonomyOverview }>(
      `/api/autonomy/proposals/${encodeURIComponent(proposalId)}/dismiss`,
      {
        method: 'POST',
        body: '{}',
      },
    ),
  observeProposal: (
    proposalId: string,
    payload: {
      outcome: 'positive' | 'neutral' | 'negative';
      source?: 'screen_ui' | 'runtime_probe' | 'auto_test';
      summary?: string;
    },
  ) =>
    request<{ ok: boolean; proposal: ImprovementProposal; autonomy: AutonomyOverview }>(
      `/api/autonomy/proposals/${encodeURIComponent(proposalId)}/observe`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  deleteProposal: (proposalId: string) =>
    request<{ ok: boolean; autonomy: AutonomyOverview }>(
      `/api/autonomy/proposals/${encodeURIComponent(proposalId)}`,
      { method: 'DELETE' },
    ),
  autoSelectOrcaSession: (sessionId: string, sendNow = true) =>
    request<{
      ok: boolean;
      decision: AutoDecisionRecord | null;
      autonomy: AutonomyOverview;
      overview: OrcaOverview;
    }>(`/api/orca/sessions/${encodeURIComponent(sessionId)}/auto-select`, {
      method: 'POST',
      body: JSON.stringify({ sendNow }),
    }),
};

export function getUiWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/ui`;
}
