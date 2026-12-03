import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  CodeView,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext,
  type Tone
} from 'orca'
import type { AutoDecisionItem, ProposalItem, TodooContextPayload } from './protocol'

const contextData = atom<TodooContextPayload | null>(null)
const loading = atom(true)
const activeTab = atom<'decisions' | 'memories' | 'proposals'>('tab', 'decisions', {
  persist: 'plugin'
})
const scopeMode = atom<'workspace' | 'all'>('scope', 'workspace', { persist: 'plugin' })
const searchQuery = atom('memoryQuery', '', { persist: 'plugin' })

async function loadContext(memoryQuery?: string): Promise<void> {
  set(loading, true)
  try {
    const res = await plugin.request('context.get', {
      memoryQuery: memoryQuery ?? read(searchQuery),
      forceRefresh: true
    })
    set(contextData, res)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const prev = read(contextData)
    set(contextData, {
      serverUrl: prev?.serverUrl ?? 'http://192.168.1.109:3770',
      connected: false,
      error: msg,
      workspaceLabel: prev?.workspaceLabel ?? null,
      matchedProjectName: prev?.matchedProjectName ?? null,
      matchedAgents: prev?.matchedAgents ?? [],
      sessionAutoDecisions: prev?.sessionAutoDecisions ?? [],
      recentAutoDecisions: prev?.recentAutoDecisions ?? [],
      projectProposals: prev?.projectProposals ?? [],
      recentProposals: prev?.recentProposals ?? [],
      memories: prev?.memories ?? [],
      mem0Health: prev?.mem0Health ?? { ok: false, enabled: true, memoryCount: 0, error: msg },
      settings: prev?.settings ?? {
        mem0Enabled: true,
        autoSelectOptionsEnabled: true,
        stopWhenCompleted: true,
        autoTestEnabled: true
      },
      updatedAt: new Date().toISOString()
    })
  } finally {
    set(loading, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('context.updated', (payload) => {
      set(contextData, payload)
      set(loading, false)
    })
  )
  ctx.subscriptions.push(
    on('workspace.changed', () => {
      void loadContext()
    })
  )
  ctx.subscriptions.push(
    on('agent.status.changed', () => {
      void loadContext()
    })
  )
  void loadContext()
}

function decisionStatusMeta(status: AutoDecisionItem['status']): { label: string; tone: Tone } {
  switch (status) {
    case 'auto_sent':
      return { label: '自動送信済', tone: 'accent' }
    case 'completed_no_action':
      return { label: '完了・停止', tone: 'success' }
    case 'skipped_unsafe':
      return { label: '確認待ち', tone: 'warning' }
    case 'failed':
      return { label: '送信失敗', tone: 'danger' }
    default:
      return { label: '提案のみ', tone: 'neutral' }
  }
}

function proposalStatusMeta(status: string): { label: string; tone: Tone } {
  switch (status) {
    case 'applied':
      return { label: '反映済', tone: 'success' }
    case 'executing':
      return { label: '実行中', tone: 'accent' }
    case 'selected':
      return { label: '方針決定', tone: 'accent' }
    case 'failed':
      return { label: '失敗', tone: 'danger' }
    case 'dismissed':
      return { label: '見送り', tone: 'neutral' }
    default:
      return { label: '候補', tone: 'neutral' }
  }
}

function renderDecisionCard(item: AutoDecisionItem) {
  const st = decisionStatusMeta(item.status)
  const timestamp = Date.parse(item.createdAt)
  return (
    <Card
      key={item.id}
      title={item.selectedLabel ? `選択: ${item.selectedLabel}` : item.questionHeadline}
      description={`${item.projectName}${item.sessionTitle ? ` · ${item.sessionTitle}` : ''}`}
    >
      <Stack gap="sm">
        <Row gap="xs" wrap align="center">
          <Badge tone={st.tone}>{st.label}</Badge>
          <Badge tone="neutral">信頼度 {item.confidence}%</Badge>
          {Number.isFinite(timestamp) && (
            <Text size="xs" muted>
              <RelativeTime at={timestamp} format="short" />
            </Text>
          )}
        </Row>

        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            選定理由
          </Text>
          <Text size="sm">{item.reason}</Text>
        </Stack>

        {item.memoryBasis.length > 0 && (
          <Stack gap="xs">
            <Text size="xs" weight="semibold" muted>
              根拠になった Mem0 記憶
            </Text>
            {item.memoryBasis.map((mem, idx) => (
              <Box key={idx} padding="xs" border radius="sm" background="muted">
                <Text size="xs">{mem}</Text>
              </Box>
            ))}
          </Stack>
        )}

        {item.selectedValue && (
          <Collapsible title="送ったクリーンなプロンプト本文" defaultOpen={false}>
            <CodeView code={item.selectedValue} wrap maxHeight="sm" />
          </Collapsible>
        )}

        {item.error && (
          <Text size="xs" tone="danger">
            {item.error}
          </Text>
        )}
      </Stack>
    </Card>
  )
}

function renderProposalCard(prop: ProposalItem) {
  const st = proposalStatusMeta(prop.status)
  const chosen = prop.options.find((o) => o.id === prop.selectedOptionId)
  return (
    <Card key={prop.id} title={prop.title} description={prop.projectName}>
      <Stack gap="sm">
        <Row gap="xs" wrap align="center">
          <Badge tone={st.tone}>{st.label}</Badge>
          {prop.selectedBy === 'auto' && <Badge tone="accent">Mem0 自動選択</Badge>}
          {prop.selectedBy === 'user' && <Badge tone="neutral">ユーザー選択</Badge>}
          {typeof prop.selectionConfidence === 'number' && (
            <Badge tone="neutral">信頼度 {prop.selectionConfidence}%</Badge>
          )}
        </Row>

        {chosen && (
          <Stack gap="xs">
            <Text size="xs" weight="semibold">
              採用方針: {chosen.label}
            </Text>
            <Text size="xs" muted>
              {chosen.summary}
            </Text>
          </Stack>
        )}

        {prop.selectionReason && (
          <Stack gap="xs">
            <Text size="xs" weight="semibold">
              Mem0 選定理由
            </Text>
            <Text size="sm">{prop.selectionReason}</Text>
          </Stack>
        )}

        {(prop.selectionMemoryBasis.length > 0 || prop.memoryBasis.length > 0) && (
          <Stack gap="xs">
            <Text size="xs" weight="semibold" muted>
              参照した Mem0 記憶
            </Text>
            {(prop.selectionMemoryBasis.length > 0 ? prop.selectionMemoryBasis : prop.memoryBasis).map(
              (mem, idx) => (
                <Box key={idx} padding="xs" border radius="sm" background="muted">
                  <Text size="xs">{mem}</Text>
                </Box>
              )
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  )
}

export default function Panel() {
  const data = read(contextData)
  const isBusy = read(loading)
  const tab = read(activeTab)
  const scope = read(scopeMode)
  const query = read(searchQuery)

  const decisions = data
    ? scope === 'workspace' && data.matchedProjectName
      ? data.sessionAutoDecisions
      : data.recentAutoDecisions
    : []

  const proposals = data
    ? scope === 'workspace' && data.matchedProjectName
      ? data.projectProposals
      : data.recentProposals
    : []

  const memCount = data?.mem0Health.memoryCount ?? 0

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={2}>todoo 自動選択・Mem0</Heading>
          <Text size="xs" muted>
            {data?.matchedProjectName
              ? `表示中: ${data.matchedProjectName}`
              : 'ワークスペース全体を表示'}
          </Text>
        </Stack>
        <Row gap="xs" align="center">
          <Badge tone={data?.mem0Health.ok ? 'success' : 'warning'}>
            Mem0 {data?.mem0Health.ok ? `${memCount}件` : '停止'}
          </Badge>
          <IconButton
            icon="refresh"
            label="最新化"
            variant="ghost"
            size="sm"
            disabled={isBusy}
            onPress={() => void loadContext()}
          />
        </Row>
      </Row>

      {data && !data.connected && (
        <Callout tone="warning" title="todoo サーバー未接続" icon="warning">
          {data.error ?? `${data.serverUrl} に接続できません。`}
        </Callout>
      )}

      {isBusy && !data ? (
        <Row gap="sm" align="center">
          <Spinner label="読み込み中" />
          <Text size="sm" muted>
            todoo から自動選択・Mem0 情報を取得しています…
          </Text>
        </Row>
      ) : (
        <Tabs
          label="todoo 表示切替"
          value={tab}
          onChange={(v) => set(activeTab, v as 'decisions' | 'memories' | 'proposals')}
        >
          <Tab value="decisions" label={`自動選択 (${decisions.length})`} icon="zap">
            <Stack gap="sm">
              <Row gap="xs" wrap>
                <Button
                  size="xs"
                  variant={scope === 'workspace' ? 'solid' : 'outline'}
                  tone={scope === 'workspace' ? 'accent' : 'neutral'}
                  onPress={() => set(scopeMode, 'workspace')}
                >
                  このワークスペース ({data?.sessionAutoDecisions.length ?? 0})
                </Button>
                <Button
                  size="xs"
                  variant={scope === 'all' ? 'solid' : 'outline'}
                  tone={scope === 'all' ? 'accent' : 'neutral'}
                  onPress={() => set(scopeMode, 'all')}
                >
                  すべて ({data?.recentAutoDecisions.length ?? 0})
                </Button>
              </Row>

              {decisions.length === 0 ? (
                <EmptyState
                  icon="bot"
                  title="自動選択の履歴はありません"
                  description="プロンプト本文には自動選択・Mem0 メタ情報を入れず、実行された履歴と選定理由だけをここに表示します。"
                />
              ) : (
                <Stack gap="sm">{decisions.map((item) => renderDecisionCard(item))}</Stack>
              )}
            </Stack>
          </Tab>

          <Tab value="memories" label={`Mem0 (${data?.memories.length ?? 0})`} icon="database">
            <Stack gap="sm">
              <Row gap="xs" align="center">
                <Input
                  label="Mem0 記憶を検索"
                  labelHidden
                  type="search"
                  placeholder="キーワードで Mem0 記憶を検索…"
                  value={query}
                  onChange={(val) => set(searchQuery, val)}
                  onSubmit={(val) => {
                    set(searchQuery, val)
                    void loadContext(val)
                  }}
                />
                <Button size="sm" variant="outline" onPress={() => void loadContext(read(searchQuery))}>
                  検索
                </Button>
              </Row>

              {!data || data.memories.length === 0 ? (
                <EmptyState
                  icon="database"
                  title="該当する Mem0 記憶がありません"
                  description="キーワードを変えるか、todoo の記憶蒸留を実行すると関連記憶が表示されます。"
                />
              ) : (
                <Stack gap="xs">
                  {data.memories.map((m) => {
                    const proj =
                      m.metadata && typeof m.metadata.project === 'string' ? m.metadata.project : null
                    const cat =
                      m.metadata && typeof m.metadata.category === 'string' ? m.metadata.category : null
                    return (
                      <Box key={m.id} padding="sm" border radius="md" background="card">
                        <Stack gap="xs">
                          {(proj || cat) && (
                            <Row gap="xs" wrap>
                              {proj && <Badge tone="accent">{proj}</Badge>}
                              {cat && <Badge tone="neutral">{cat}</Badge>}
                            </Row>
                          )}
                          <Text size="sm">{m.memory}</Text>
                        </Stack>
                      </Box>
                    )
                  })}
                </Stack>
              )}
            </Stack>
          </Tab>

          <Tab value="proposals" label={`改善案 (${proposals.length})`} icon="lightbulb">
            <Stack gap="sm">
              <Row gap="xs" wrap>
                <Button
                  size="xs"
                  variant={scope === 'workspace' ? 'solid' : 'outline'}
                  tone={scope === 'workspace' ? 'accent' : 'neutral'}
                  onPress={() => set(scopeMode, 'workspace')}
                >
                  このワークスペース ({data?.projectProposals.length ?? 0})
                </Button>
                <Button
                  size="xs"
                  variant={scope === 'all' ? 'solid' : 'outline'}
                  tone={scope === 'all' ? 'accent' : 'neutral'}
                  onPress={() => set(scopeMode, 'all')}
                >
                  すべて ({data?.recentProposals.length ?? 0})
                </Button>
              </Row>

              {proposals.length === 0 ? (
                <EmptyState
                  icon="lightbulb"
                  title="表示する改善案はありません"
                  description="改善案の Mem0 選定理由・根拠記憶はプロンプトに含めず、ここに一覧表示されます。"
                />
              ) : (
                <Stack gap="sm">{proposals.map((p) => renderProposalCard(p))}</Stack>
              )}
            </Stack>
          </Tab>
        </Tabs>
      )}

      <Separator />
      <Text size="xs" muted>
        プロンプトには本文のみ送信し、自動選択・Mem0 根拠はこのパネルに表示します。
      </Text>
    </Stack>
  )
}
