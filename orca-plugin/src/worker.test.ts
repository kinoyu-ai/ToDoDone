import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

afterEach(() => {
  main.setWorkerFetcherForTests(null)
})

test('fetches todoo context for focused workspace and updates Orca status bar', async () => {
  const requestedUrls: string[] = []
  main.setWorkerFetcherForTests(async (url) => {
    requestedUrls.push(url)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        matchedProjectName: 'ToDoDone',
        matchedAgents: [],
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
        mem0Health: { ok: true, enabled: true, memoryCount: 313 }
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
  const res = await worker.request('context.get', { forceRefresh: true })

  assert.equal(res.connected, true)
  assert.equal(res.matchedProjectName, 'ToDoDone')
  assert.equal(res.sessionAutoDecisions.length, 1)
  assert.equal(res.mem0Health.memoryCount, 313)
  assert.ok(requestedUrls.some((u) => u.includes('/api/orca/context') && u.includes('project=ToDoDone')))
  assert.ok(requestedUrls.some((u) => u.includes('sessionIds=sess-123')))
  assert.ok(worker.host.callsOf('statusBar.update').length >= 1)
  assert.deepEqual(worker.refusals, [])

  await worker.deactivate()
})
