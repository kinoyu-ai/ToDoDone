import type { OrcaWorkerApi } from 'orca/worker'
import type {
  AutoDecisionItem,
  MatchedAgentInfo,
  Mem0HealthSummary,
  Mem0MemoryEntry,
  ProposalItem,
  TodooContextPayload
} from './protocol'

const DEFAULT_SERVER_URL = 'http://192.168.1.109:3770'
const DEFAULT_POLL_SEC = 15
const CACHE_KEY = 'last_todoo_context_v1'

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

let customFetcher: FetchLike | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null

export function setWorkerFetcherForTests(fn: FetchLike | null): void {
  customFetcher = fn
}

function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SERVER_URL
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return DEFAULT_SERVER_URL
  return trimmed
}

function clampPollMs(raw: unknown): number {
  const sec = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_POLL_SEC
  return Math.max(5, Math.min(300, sec)) * 1000
}

function emptyPayload(serverUrl: string, workspaceLabel: string | null, error: string | null): TodooContextPayload {
  return {
    serverUrl,
    connected: false,
    error,
    workspaceLabel,
    matchedProjectName: workspaceLabel,
    matchedAgents: [],
    sessionAutoDecisions: [],
    recentAutoDecisions: [],
    projectProposals: [],
    recentProposals: [],
    memories: [],
    mem0Health: { ok: false, enabled: true, memoryCount: 0, error },
    settings: {
      mem0Enabled: true,
      autoSelectOptionsEnabled: true,
      stopWhenCompleted: true,
      autoTestEnabled: true
    },
    updatedAt: new Date().toISOString()
  }
}

interface RawContextResponse {
  matchedProjectName?: string | null
  matchedAgents?: MatchedAgentInfo[]
  sessionAutoDecisions?: AutoDecisionItem[]
  recentAutoDecisions?: AutoDecisionItem[]
  projectProposals?: ProposalItem[]
  recentProposals?: ProposalItem[]
  memories?: Mem0MemoryEntry[]
  mem0Health?: Mem0HealthSummary
  settings?: TodooContextPayload['settings']
  updatedAt?: string
}

async function resolveFocusedWorkspaceInfo(orca: OrcaWorkerApi): Promise<{
  workspaceId: string | null
  projectName: string | null
  workspaceLabel: string | null
  sessionIds: string[]
}> {
  let workspaceId: string | null = null
  let projectName: string | null = null
  let workspaceLabel: string | null = null
  const sessionIds: string[] = []

  try {
    const ctx = await orca.host.call('workspace.readContext')
    if (ctx) {
      workspaceId = ctx.workspaceId ?? null
      workspaceLabel = ctx.displayName || ctx.branch || null
    }
  } catch {
    // No focused workspace or unavailable
  }

  if (workspaceId) {
    try {
      const listed = await orca.host.call('workspace.list', { includeStatus: false })
      const hit = listed.workspaces.find((w) => w.id === workspaceId)
      if (hit) {
        projectName = hit.project || hit.name || projectName
        workspaceLabel = hit.project || hit.name || workspaceLabel
      }
    } catch {
      // Optional enrichment
    }
  }

  try {
    const agRes = await orca.host.call(
      'agents.list',
      workspaceId ? { workspaceId } : undefined
    )
    for (const ag of agRes.agents ?? []) {
      if (ag.sessionId) {
        sessionIds.push(ag.sessionId)
      }
    }
  } catch {
    // Optional enrichment
  }

  return { workspaceId, projectName, workspaceLabel, sessionIds }
}

async function updateStatusBar(orca: OrcaWorkerApi, payload: TodooContextPayload): Promise<void> {
  if (!orca.host.has('statusBar.update')) return

  const wsCount = payload.sessionAutoDecisions.length
  const totalCount = payload.recentAutoDecisions.length
  const memCount = payload.mem0Health.memoryCount
  const latest = payload.sessionAutoDecisions[0] ?? payload.recentAutoDecisions[0] ?? null

  let text = 'todoo · Mem0'
  let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'neutral'
  let tooltip = 'todoo の自動選択履歴と Mem0 記憶'

  if (!payload.connected) {
    text = 'todoo オフライン'
    tone = 'warning'
    tooltip = payload.error ? `todoo サーバー未接続: ${payload.error}` : 'todoo サーバーに接続できません'
  } else {
    const countLabel = wsCount > 0 ? `自動選択 ${wsCount}` : totalCount > 0 ? `自動選択 ${totalCount}` : '自動選択 0'
    const memLabel = payload.mem0Health.ok ? `Mem0 ${memCount}` : 'Mem0 停止'
    text = `${countLabel} · ${memLabel}`

    if (latest) {
      if (latest.status === 'auto_sent') tone = 'accent'
      else if (latest.status === 'completed_no_action') tone = 'success'
      else if (latest.status === 'skipped_unsafe' || latest.status === 'failed') tone = 'warning'
      const choiceText = latest.selectedLabel ? `「${latest.selectedLabel}」` : ''
      tooltip = `[${latest.projectName}] ${choiceText} (${latest.confidence}%): ${latest.reason}`
    } else if (payload.mem0Health.ok) {
      tooltip = `Mem0 記憶 ${memCount}件（現在のワークスペースに自動選択履歴なし）`
    }
  }

  try {
    await orca.host.call('statusBar.update', {
      id: 'todoo-status',
      text,
      tone,
      tooltip
    })
  } catch {
    // Headless runtime or desktop status bar unavailable
  }
}

async function fetchTodooContext(
  orca: OrcaWorkerApi,
  opts: { memoryQuery?: string; signal?: AbortSignal } = {}
): Promise<TodooContextPayload> {
  const rawUrl = await orca.settings.get('serverUrl').catch(() => DEFAULT_SERVER_URL)
  const serverUrl = normalizeBaseUrl(rawUrl)
  const ws = await resolveFocusedWorkspaceInfo(orca)

  const qs = new URLSearchParams()
  if (ws.workspaceId) qs.set('workspaceId', ws.workspaceId)
  if (ws.projectName || ws.workspaceLabel) {
    qs.set('project', ws.projectName || ws.workspaceLabel || '')
  }
  if (ws.sessionIds.length > 0) qs.set('sessionIds', ws.sessionIds.join(','))
  if (opts.memoryQuery && opts.memoryQuery.trim()) {
    qs.set('memoryQuery', opts.memoryQuery.trim())
  }
  qs.set('memoryLimit', '14')

  const url = `${serverUrl}/api/orca/context?${qs.toString()}`
  const fetcher: FetchLike = customFetcher ?? ((u, init) => fetch(u, init))

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 6000)
  const onOuterAbort = () => controller.abort()
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true })

  try {
    const res = await fetcher(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const data = (await res.json()) as RawContextResponse
    const rawMem = data.mem0Health as (Mem0HealthSummary & { totalMemories?: number | null }) | undefined
    const memoriesList = Array.isArray(data.memories) ? data.memories : []
    const resolvedMemCount =
      typeof rawMem?.memoryCount === 'number'
        ? rawMem.memoryCount
        : typeof rawMem?.totalMemories === 'number'
          ? rawMem.totalMemories
          : memoriesList.length
    const payload: TodooContextPayload = {
      serverUrl,
      connected: true,
      error: null,
      workspaceLabel: ws.workspaceLabel,
      matchedProjectName: data.matchedProjectName ?? ws.projectName ?? ws.workspaceLabel,
      matchedAgents: Array.isArray(data.matchedAgents) ? data.matchedAgents : [],
      sessionAutoDecisions: Array.isArray(data.sessionAutoDecisions) ? data.sessionAutoDecisions : [],
      recentAutoDecisions: Array.isArray(data.recentAutoDecisions) ? data.recentAutoDecisions : [],
      projectProposals: Array.isArray(data.projectProposals) ? data.projectProposals : [],
      recentProposals: Array.isArray(data.recentProposals) ? data.recentProposals : [],
      memories: memoriesList,
      mem0Health: rawMem
        ? {
            ok: Boolean(rawMem.ok),
            enabled: Boolean(rawMem.enabled),
            memoryCount: resolvedMemCount,
            error: rawMem.error ?? null
          }
        : { ok: false, enabled: true, memoryCount: 0, error: null },
      settings: data.settings ?? {
        mem0Enabled: true,
        autoSelectOptionsEnabled: true,
        stopWhenCompleted: true,
        autoTestEnabled: true
      },
      updatedAt: data.updatedAt ?? new Date().toISOString()
    }
    await orca.storage.set(CACHE_KEY, payload as unknown as Record<string, never>).catch(() => {})
    await updateStatusBar(orca, payload)
    return payload
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const cached = (await orca.storage.get(CACHE_KEY).catch(() => null)) as TodooContextPayload | null
    const fallback: TodooContextPayload = cached
      ? {
          ...cached,
          serverUrl,
          connected: false,
          error: `サーバーに接続できません (${msg})`,
          workspaceLabel: ws.workspaceLabel ?? cached.workspaceLabel
        }
      : emptyPayload(serverUrl, ws.workspaceLabel, `サーバーに接続できません (${msg})`)
    await updateStatusBar(orca, fallback)
    return fallback
  } finally {
    clearTimeout(timeout)
    opts.signal?.removeEventListener('abort', onOuterAbort)
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  let activeQuery = ''

  const refreshAndBroadcast = async (memoryQuery?: string, signal?: AbortSignal): Promise<TodooContextPayload> => {
    if (typeof memoryQuery === 'string') {
      activeQuery = memoryQuery
    }
    const payload = await fetchTodooContext(orca, { memoryQuery: activeQuery, signal })
    orca.panels.post('context.updated', payload)
    return payload
  }

  orca.panels.handle('context.get', async (input, { signal }) => {
    return await fetchTodooContext(orca, {
      memoryQuery: input?.memoryQuery ?? activeQuery,
      signal
    })
  })

  orca.commands.register('todoo.refresh', async (_args, { signal }) => {
    const data = await refreshAndBroadcast(activeQuery, signal)
    if (!data.connected) {
      return `todoo サーバー未接続: ${data.error ?? 'offline'}`
    }
    return `最新化完了: 自動選択 ${data.sessionAutoDecisions.length}件 (全体 ${data.recentAutoDecisions.length}件) / Mem0 ${data.mem0Health.memoryCount}件`
  })

  orca.events.on('workspace.changed', async () => {
    await refreshAndBroadcast(activeQuery)
  })

  orca.events.on('agent.status.changed', async () => {
    await refreshAndBroadcast(activeQuery)
  })

  const restartPolling = async () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    const rawInterval = await orca.settings.get('pollIntervalSec').catch(() => DEFAULT_POLL_SEC)
    const ms = clampPollMs(rawInterval)
    pollTimer = setInterval(() => {
      void refreshAndBroadcast(activeQuery)
    }, ms)
  }

  orca.settings.onDidChange(() => {
    void restartPolling()
    void refreshAndBroadcast(activeQuery)
  })

  void refreshAndBroadcast('')
  void restartPolling()
}

export function deactivate(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}
