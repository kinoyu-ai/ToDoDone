import type {
  AppSettings,
  AutoTestResult,
  CreateTaskInput,
  HumanActionPlan,
  LlmModelInfo,
  LlmTestResult,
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
};

export function getUiWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/ui`;
}
