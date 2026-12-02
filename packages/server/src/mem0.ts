import type { AppSettings, Mem0HealthStatus, Mem0MemoryItem } from '@tododone/shared';

function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = (raw || 'http://127.0.0.1:3771').trim().replace(/\/+$/, '');
  return trimmed || 'http://127.0.0.1:3771';
}

function isMem0Cloud(baseUrl: string): boolean {
  return /api\.mem0\.ai/i.test(baseUrl);
}

function resolveUserId(settings: AppSettings): string {
  const uid = (settings.mem0UserId || '').trim();
  return uid || 'default';
}

function buildHeaders(settings: AppSettings, baseUrl: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = (settings.mem0ApiKey || '').trim();
  if (key) {
    headers.Authorization = isMem0Cloud(baseUrl) ? `Token ${key}` : `Bearer ${key}`;
  }
  return headers;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Mem0 HTTP ${res.status}: ${text.slice(0, 220)}`);
    }
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeItems(raw: unknown): Mem0MemoryItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { results?: unknown[] }).results)
      ? (raw as { results: unknown[] }).results
      : [];

  const out: Mem0MemoryItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const text = String(o.memory ?? o.text ?? '').trim();
    if (!text) continue;
    out.push({
      id: String(o.id ?? ''),
      memory: text,
      score: typeof o.score === 'number' ? o.score : null,
      userId: typeof o.userId === 'string' ? o.userId : typeof o.user_id === 'string' ? o.user_id : null,
      agentId: typeof o.agentId === 'string' ? o.agentId : typeof o.agent_id === 'string' ? o.agent_id : null,
      metadata: o.metadata && typeof o.metadata === 'object' ? (o.metadata as Record<string, unknown>) : {},
      createdAt:
        typeof o.createdAt === 'string'
          ? o.createdAt
          : typeof o.created_at === 'string'
            ? o.created_at
            : null,
      updatedAt:
        typeof o.updatedAt === 'string'
          ? o.updatedAt
          : typeof o.updated_at === 'string'
            ? o.updated_at
            : null,
    });
  }
  return out;
}

export async function syncMem0LlmConfig(settings: AppSettings): Promise<void> {
  if (!settings.mem0Enabled) return;
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  if (isMem0Cloud(baseUrl)) return;
  try {
    await fetchJsonWithTimeout(
      `${baseUrl}/config`,
      {
        method: 'POST',
        headers: buildHeaders(settings, baseUrl),
        body: JSON.stringify({
          llmBaseUrl: settings.llmBaseUrl,
          llmModel: settings.llmModel,
          llmApiKey: settings.llmApiKey,
        }),
      },
      4000,
    );
  } catch {
    // non-fatal when sidecar is starting up
  }
}

export async function getMem0Health(settings: AppSettings): Promise<Mem0HealthStatus> {
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  if (!settings.mem0Enabled) {
    return {
      ok: false,
      enabled: false,
      provider: isMem0Cloud(baseUrl) ? 'mem0-cloud' : 'mem0-oss',
      baseUrl,
      totalMemories: 0,
      error: 'Mem0 メモリ機能は設定でオフになっています。',
    };
  }

  if (isMem0Cloud(baseUrl)) {
    try {
      const items = await listMem0Memories(settings, { limit: 100 });
      return {
        ok: true,
        enabled: true,
        provider: 'mem0-cloud',
        baseUrl,
        totalMemories: items.length,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        enabled: true,
        provider: 'mem0-cloud',
        baseUrl,
        totalMemories: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  try {
    const res = await fetchJsonWithTimeout<{
      ok?: boolean;
      ready?: boolean;
      provider?: string;
      embedderModel?: string;
      llmModel?: string;
      totalMemories?: number;
      error?: string | null;
    }>(`${baseUrl}/health`, { method: 'GET', headers: buildHeaders(settings, baseUrl) }, 6000);
    return {
      ok: Boolean(res.ok),
      enabled: true,
      provider: res.provider || 'mem0-oss',
      baseUrl,
      embedderModel: res.embedderModel,
      llmModel: res.llmModel,
      totalMemories: typeof res.totalMemories === 'number' ? res.totalMemories : 0,
      error: res.error ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      enabled: true,
      provider: 'mem0-oss',
      baseUrl,
      totalMemories: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function searchMem0Memories(
  settings: AppSettings,
  query: string,
  opts: { limit?: number; agentId?: string } = {},
): Promise<Mem0MemoryItem[]> {
  if (!settings.mem0Enabled || !query.trim()) return [];
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  const limit = Math.max(1, Math.min(20, opts.limit ?? settings.mem0MaxResults ?? 6));
  const userId = resolveUserId(settings);

  try {
    const url = isMem0Cloud(baseUrl) ? `${baseUrl}/memories/search/` : `${baseUrl}/memories/search`;
    const body: Record<string, unknown> = {
      query: query.trim().slice(0, 1000),
      user_id: userId,
      limit,
    };
    if (opts.agentId) body.agent_id = opts.agentId;

    const raw = await fetchJsonWithTimeout<unknown>(
      url,
      {
        method: 'POST',
        headers: buildHeaders(settings, baseUrl),
        body: JSON.stringify(body),
      },
      8000,
    );
    return normalizeItems(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[mem0] search skipped: ${msg}`);
    return [];
  }
}

export async function listMem0Memories(
  settings: AppSettings,
  opts: { limit?: number; agentId?: string } = {},
): Promise<Mem0MemoryItem[]> {
  if (!settings.mem0Enabled) return [];
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  const userId = resolveUserId(settings);
  const limit = Math.max(1, Math.min(1000, opts.limit ?? 200));

  const params = new URLSearchParams({
    user_id: userId,
    limit: String(limit),
  });
  if (opts.agentId) params.set('agent_id', opts.agentId);

  const url = isMem0Cloud(baseUrl)
    ? `${baseUrl}/memories/?${params.toString()}`
    : `${baseUrl}/memories?${params.toString()}`;
  const raw = await fetchJsonWithTimeout<unknown>(
    url,
    {
      method: 'GET',
      headers: buildHeaders(settings, baseUrl),
    },
    10_000,
  );
  return normalizeItems(raw);
}

export async function addMem0Memories(
  settings: AppSettings,
  input: {
    messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    text?: string;
    metadata?: Record<string, unknown>;
    agentId?: string;
    infer?: boolean;
  },
): Promise<{ ok: boolean; results: Mem0MemoryItem[]; inferred?: boolean }> {
  if (!settings.mem0Enabled) {
    return { ok: false, results: [] };
  }
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  const userId = resolveUserId(settings);
  const messages =
    input.messages && input.messages.length > 0
      ? input.messages
      : input.text?.trim()
        ? [{ role: 'user' as const, content: input.text.trim() }]
        : [];
  if (messages.length === 0) {
    return { ok: true, results: [] };
  }

  const url = isMem0Cloud(baseUrl) ? `${baseUrl}/memories/` : `${baseUrl}/memories/add`;
  const payload: Record<string, unknown> = {
    messages,
    user_id: userId,
    infer: input.infer !== false,
  };
  if (input.agentId) payload.agent_id = input.agentId;
  if (input.metadata && Object.keys(input.metadata).length > 0) {
    payload.metadata = input.metadata;
  }

  const raw = await fetchJsonWithTimeout<{ results?: unknown[]; inferred?: boolean }>(
    url,
    {
      method: 'POST',
      headers: buildHeaders(settings, baseUrl),
      body: JSON.stringify(payload),
    },
    95_000,
  );
  return {
    ok: true,
    results: normalizeItems(raw),
    inferred: raw.inferred,
  };
}

export async function deleteMem0Memory(settings: AppSettings, memoryId: string): Promise<void> {
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  const cleanId = encodeURIComponent(memoryId.trim());
  const url = isMem0Cloud(baseUrl) ? `${baseUrl}/memories/${cleanId}/` : `${baseUrl}/memories/${cleanId}`;
  await fetchJsonWithTimeout(
    url,
    {
      method: 'DELETE',
      headers: buildHeaders(settings, baseUrl),
    },
    10_000,
  );
}

export async function clearMem0Memories(settings: AppSettings): Promise<void> {
  const baseUrl = normalizeBaseUrl(settings.mem0BaseUrl);
  const userId = resolveUserId(settings);
  const params = new URLSearchParams({ user_id: userId });
  const url = isMem0Cloud(baseUrl)
    ? `${baseUrl}/memories/?${params.toString()}`
    : `${baseUrl}/memories?${params.toString()}`;
  await fetchJsonWithTimeout(
    url,
    {
      method: 'DELETE',
      headers: buildHeaders(settings, baseUrl),
    },
    15_000,
  );
}
