import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ActiveTranscriptInfo,
  AutoDecisionItem,
  MatchedAgentInfo,
  Mem0HealthSummary,
  Mem0MemoryEntry,
  ProposalItem,
  TodooContextPayload
} from './protocol'

const DEFAULT_SERVER_URL = 'http://192.168.1.109:3770'
const DEFAULT_POLL_SEC = 15
const CACHE_KEY = 'last_todoo_context_v2'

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
    activeTranscript: null,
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
  activeTranscript?: ActiveTranscriptInfo | null
  sessionAutoDecisions?: AutoDecisionItem[]
  recentAutoDecisions?: AutoDecisionItem[]
  projectProposals?: ProposalItem[]
  recentProposals?: ProposalItem[]
  memories?: Mem0MemoryEntry[]
  mem0Health?: Mem0HealthSummary & { totalMemories?: number | null }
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

export function formatStatusBarFromPayload(payload: TodooContextPayload): {
  text: string
  tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip: string
} {
  const wsAutoSent = payload.sessionAutoDecisions.filter((d) => d.sentToOrca)
  const allAutoSent = payload.recentAutoDecisions.filter((d) => d.sentToOrca)
  const memCount = payload.mem0Health.memoryCount
  const latest =
    wsAutoSent[0] ??
    payload.sessionAutoDecisions[0] ??
    allAutoSent[0] ??
    payload.recentAutoDecisions[0] ??
    null

  if (!payload.connected) {
    return {
      text: 'AUTO オフライン',
      tone: 'warning',
      tooltip: payload.error
        ? `todoo サーバー未接続: ${payload.error}`
        : 'todoo サーバーに接続できません'
    }
  }

  const text =
    wsAutoSent.length > 0
      ? `AUTO (${wsAutoSent.length}) · Mem0 ${memCount}`
      : allAutoSent.length > 0
        ? `AUTO · Mem0 ${memCount}`
        : `AUTO 0 · Mem0 ${memCount}`

  let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'neutral'
  let tooltip = `Mem0 記憶 ${memCount}件（現在のワークスペースに AUTO 自動送信履歴なし）`

  if (latest) {
    if (latest.status === 'auto_sent') tone = 'accent'
    else if (latest.status === 'completed_no_action') tone = 'success'
    else if (latest.status === 'skipped_unsafe' || latest.status === 'failed') tone = 'warning'

    const lines = [
      `AUTO [${latest.projectName}] 信頼度 ${latest.confidence}%`,
      latest.selectedLabel ? `選択: ${latest.selectedLabel}` : latest.questionHeadline,
      `理由: ${latest.reason}`
    ]
    if (latest.memoryBasis.length > 0) {
      lines.push(`Mem0: ${latest.memoryBasis.slice(0, 2).join(' / ')}`)
    }
    tooltip = lines.join('\n')
  }

  return { text, tone, tooltip }
}

async function updateStatusBar(orca: OrcaWorkerApi, payload: TodooContextPayload): Promise<void> {
  if (!orca.host.has('statusBar.update')) return
  const bar = formatStatusBarFromPayload(payload)
  try {
    await orca.host.call('statusBar.update', {
      id: 'todoo-status',
      text: bar.text,
      tone: bar.tone,
      tooltip: bar.tooltip
    })
  } catch {
    // Headless runtime or desktop status bar unavailable
  }
}

async function fetchTodooContext(
  orca: OrcaWorkerApi,
  opts: { memoryQuery?: string; includeTranscript?: boolean; signal?: AbortSignal } = {}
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
  if (opts.includeTranscript) {
    qs.set('includeTranscript', '1')
  }
  qs.set('memoryLimit', '14')

  const url = `${serverUrl}/api/orca/context?${qs.toString()}`
  const fetcher: FetchLike = customFetcher ?? ((u, init) => fetch(u, init))

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), opts.includeTranscript ? 10000 : 6000)
  const onOuterAbort = () => controller.abort()
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true })

  try {
    const res = await fetcher(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const data = (await res.json()) as RawContextResponse
    const rawMem = data.mem0Health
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
      activeTranscript: data.activeTranscript ?? null,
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

  const refreshAndBroadcast = async (
    memoryQuery?: string,
    includeTranscript = true,
    signal?: AbortSignal
  ): Promise<TodooContextPayload> => {
    if (typeof memoryQuery === 'string') {
      activeQuery = memoryQuery
    }
    const payload = await fetchTodooContext(orca, {
      memoryQuery: activeQuery,
      includeTranscript,
      signal
    })
    orca.panels.post('context.updated', payload)
    return payload
  }

  orca.panels.handle('context.get', async (input, { signal }) => {
    return await fetchTodooContext(orca, {
      memoryQuery: input?.memoryQuery ?? activeQuery,
      includeTranscript: input?.includeTranscript !== false,
      signal
    })
  })

  orca.commands.register('todoo.refresh', async (_args, { signal }) => {
    const data = await refreshAndBroadcast(activeQuery, true, signal)
    if (!data.connected) {
      return `todoo サーバー未接続: ${data.error ?? 'offline'}`
    }
    const wsSent = data.sessionAutoDecisions.filter((d) => d.sentToOrca).length
    return `AUTO 最新化完了: このワークスペース ${wsSent}件 / Mem0 ${data.mem0Health.memoryCount}件`
  })

  orca.events.on('workspace.changed', async () => {
    await refreshAndBroadcast(activeQuery, true)
  })

  orca.events.on('agent.status.changed', async () => {
    await refreshAndBroadcast(activeQuery, true)
  })

  const restartPolling = async () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    const rawInterval = await orca.settings.get('pollIntervalSec').catch(() => DEFAULT_POLL_SEC)
    const ms = clampPollMs(rawInterval)
    pollTimer = setInterval(() => {
      void refreshAndBroadcast(activeQuery, false)
    }, ms)
    if (typeof (pollTimer as { unref?: () => void }).unref === 'function') {
      ;(pollTimer as { unref: () => void }).unref()
    }
  }

  orca.settings.onDidChange(() => {
    void restartPolling()
    void refreshAndBroadcast(activeQuery, true)
  })

  void refreshAndBroadcast('', false)
  void restartPolling()
}

export function deactivate(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}
