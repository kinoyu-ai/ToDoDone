// Shared panel <-> worker contract for local.todoo-context.

export interface AutoDecisionItem {
  id: string
  sessionId: string
  projectName: string
  sessionTitle?: string | null
  questionHeadline: string
  questionSummary: string
  selectedLabel: string | null
  selectedValue: string | null
  reason: string
  confidence: number
  memoryBasis: string[]
  status: 'auto_sent' | 'suggested' | 'skipped_unsafe' | 'completed_no_action' | 'failed'
  sentToOrca: boolean
  error?: string | null
  model?: string | null
  createdAt: string
}

export interface ProposalOptionItem {
  id: string
  label: string
  summary: string
}

export interface ProposalItem {
  id: string
  projectName: string
  title: string
  category: string
  severity?: 'critical' | 'major' | 'minor'
  problem: string
  issueEvidence?: string | null
  memoryBasis: string[]
  options: ProposalOptionItem[]
  selectedOptionId: string | null
  selectedBy: 'auto' | 'user' | null
  selectionReason: string | null
  selectionConfidence: number | null
  selectionMemoryBasis: string[]
  status: string
  updatedAt: string
}

export interface Mem0MemoryEntry {
  id: string
  memory: string
  score?: number
  metadata?: Record<string, unknown>
}

export interface Mem0HealthSummary {
  ok: boolean
  enabled: boolean
  memoryCount: number
  error?: string | null
}

export interface MatchedAgentInfo {
  sessionId: string
  projectName: string
  workspace: string
  agent: string
  state: string
  title: string
  autoTest?: {
    status: string
    summary: string
    reportedToOrca?: boolean
  } | null
}

export interface ActiveTranscriptEntry {
  index: number
  role: string
  text: string
}

export interface ActiveTranscriptInfo {
  sessionId: string
  agent: string
  state: string
  title: string | null
  entries: ActiveTranscriptEntry[]
}

export interface TodooContextPayload {
  serverUrl: string
  connected: boolean
  error: string | null
  workspaceLabel: string | null
  matchedProjectName: string | null
  matchedAgents: MatchedAgentInfo[]
  activeTranscript: ActiveTranscriptInfo | null
  sessionAutoDecisions: AutoDecisionItem[]
  recentAutoDecisions: AutoDecisionItem[]
  projectProposals: ProposalItem[]
  recentProposals: ProposalItem[]
  memories: Mem0MemoryEntry[]
  mem0Health: Mem0HealthSummary
  settings: {
    mem0Enabled: boolean
    autoSelectOptionsEnabled: boolean
    stopWhenCompleted: boolean
    autoTestEnabled: boolean
  }
  updatedAt: string
}

declare module 'orca' {
  interface PluginRequests {
    'context.get': {
      input?: { memoryQuery?: string; includeTranscript?: boolean; forceRefresh?: boolean }
      output: TodooContextPayload
    }
  }
  interface PluginPanelEvents {
    'context.updated': TodooContextPayload
  }
}
