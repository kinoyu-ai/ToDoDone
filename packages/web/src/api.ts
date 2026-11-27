import type {
  AppSettings,
  CreateTaskInput,
  LlmModelInfo,
  LlmTestResult,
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
};

export function getUiWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/ui`;
}
