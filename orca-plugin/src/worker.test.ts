import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { matchAutoDecisionForMessage } from './panel'

afterEach(() => {
  main.setWorkerFetcherForTests(null)
})

test('fetches todoo context with transcript and updates Orca status bar with AUTO label', async () => {
  const requestedUrls: string[] = []
  main.setWorkerFetcherForTests(async (url) => {
    requestedUrls.push(url)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        matchedProjectName: 'ToDoDone',
        matchedAgents: [],
        activeTranscript: {
          sessionId: 'sess-123',
          agent: 'antigravity',
          state: 'done',
          title: '開発チャット',
          entries: [
            { index: 0, role: 'user', text: '続行してください' },
            { index: 1, role: 'assistant', text: '完了しました。' }
          ]
        },
        sessionAutoDecisions: [
          {
            id: 'd-1',
            sessionId: 'sess-123',
            projectName: 'ToDoDone',
            questionHeadline: 'テスト確認',
            questionSummary: '続行するか',
            selectedLabel: 'このまま続行',
            selectedValue: '続行してください',
            reason: '過去方針に一致',
            confidence: 88,
            memoryBasis: ['確認なしで進める'],
            status: 'auto_sent',
            sentToOrca: true,
            createdAt: '2026-12-03T14:55:00.000Z'
          }
        ],
        recentAutoDecisions: [],
        projectProposals: [],
        recentProposals: [],
        memories: [{ id: 'm-1', memory: '確認なしで進める' }],
        mem0Health: { ok: true, enabled: true, totalMemories: 363, memoryCount: 363 }
      })
    }
  })

  const host = mockHost({
    capabilities: ['workspace:read', 'agent:read', 'settings:own', 'storage:own'],
    settings: { serverUrl: 'http://192.168.1.109:3770', pollIntervalSec: 60 },
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-1',
        branch: 'master',
        displayName: 'ToDoDone',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-1',
            kind: 'worktree',
            name: 'ToDoDone',
            project: 'ToDoDone',
            path: 'D:/AI/Projects/ToDoDone/ToDoDone',
            branch: 'master',
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'agents.list': {
        agents: [
          {
            terminalId: null,
            title: 'Antigravity',
            agent: 'antigravity',
            state: 'done',
            stateStartedAt: 1000,
            sessionId: 'sess-123'
          }
        ]
      }
    }
  })

  const worker = await mountWorker(main, { host })
  try {
    const res = await worker.request('context.get', { includeTranscript: true, forceRefresh: true })

    assert.equal(res.connected, true)
    assert.equal(res.matchedProjectName, 'ToDoDone')
    assert.equal(res.activeTranscript?.entries.length, 2)
    assert.equal(res.mem0Health.memoryCount, 363)
    assert.ok(requestedUrls.some((u) => u.includes('includeTranscript=1')))

    const barCalls = worker.host.callsOf('statusBar.update')
    assert.ok(barCalls.length >= 1)
    const latestBar = barCalls[barCalls.length - 1] as { text?: string; tooltip?: string }
    assert.match(latestBar.text ?? '', /^AUTO \(1\)/)
    assert.match(latestBar.tooltip ?? '', /過去方針に一致/)
    assert.deepEqual(worker.refusals, [])

    // Verify chat message -> AUTO decision matching helper
    const hit = matchAutoDecisionForMessage('sess-123', '続行してください', res.sessionAutoDecisions)
    assert.equal(hit?.id, 'd-1')
    assert.equal(
      matchAutoDecisionForMessage('sess-123', '手動入力の別文言', res.sessionAutoDecisions),
      null
    )
  } finally {
    await worker.deactivate()
  }
})
