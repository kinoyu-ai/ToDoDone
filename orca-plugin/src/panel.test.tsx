import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { TodooContextPayload } from './protocol'

let view: TestPanel | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

const fixture: TodooContextPayload = {
  serverUrl: 'http://192.168.1.109:3770',
  connected: true,
  error: null,
  workspaceLabel: 'ToDoDone',
  matchedProjectName: 'ToDoDone',
  matchedAgents: [],
  sessionAutoDecisions: [
    {
      id: 'd1',
      sessionId: 'sess-1',
      projectName: 'ToDoDone',
      sessionTitle: '開発チャット',
      questionHeadline: 'コミット方針の確認',
      questionSummary: '修正のみで進めるか',
      selectedLabel: '修正のみでコミット',
      selectedValue: '選択肢1でお願いします',
      reason: '最小変更を好む傾向に一致するため',
      confidence: 91,
      memoryBasis: ['確認なしで自動実行を好む'],
      status: 'auto_sent',
      sentToOrca: true,
      error: null,
      model: 'inkling-2-mini',
      createdAt: '2026-12-03T14:50:00.000Z'
    }
  ],
  recentAutoDecisions: [
    {
      id: 'd1',
      sessionId: 'sess-1',
      projectName: 'ToDoDone',
      sessionTitle: '開発チャット',
      questionHeadline: 'コミット方針の確認',
      questionSummary: '修正のみで進めるか',
      selectedLabel: '修正のみでコミット',
      selectedValue: '選択肢1でお願いします',
      reason: '最小変更を好む傾向に一致するため',
      confidence: 91,
      memoryBasis: ['確認なしで自動実行を好む'],
      status: 'auto_sent',
      sentToOrca: true,
      error: null,
      model: 'inkling-2-mini',
      createdAt: '2026-12-03T14:50:00.000Z'
    }
  ],
  projectProposals: [
    {
      id: 'p1',
      projectName: 'ToDoDone',
      title: 'UI表示の改善',
      category: 'ux',
      problem: '根拠が見えにくい',
      memoryBasis: ['Mem0 の判断理由を確認したい'],
      options: [{ id: 'opt-1', label: 'パネル表示', summary: 'Orca サイドバーに表示する' }],
      selectedOptionId: 'opt-1',
      selectedBy: 'auto',
      selectionReason: 'プロンプトを汚さず常時見えるため',
      selectionConfidence: 93,
      selectionMemoryBasis: ['Mem0 の判断理由を確認したい'],
      status: 'applied',
      updatedAt: '2026-12-03T14:52:00.000Z'
    }
  ],
  recentProposals: [],
  memories: [
    {
      id: 'm1',
      memory: 'iPad mini 互換を維持する',
      metadata: { project: 'ToDoDone', category: 'preference' }
    }
  ],
  mem0Health: { ok: true, enabled: true, memoryCount: 313, error: null },
  settings: {
    mem0Enabled: true,
    autoSelectOptionsEnabled: true,
    stopWhenCompleted: true,
    autoTestEnabled: true
  },
  updatedAt: '2026-12-03T14:55:00.000Z'
}

test('renders auto-selection rationale and Mem0 memory basis in Orca sidebar panel', async () => {
  const host = mockHost({
    capabilities: ['workspace:read', 'agent:read', 'settings:own', 'storage:own'],
    requests: {
      'context.get': () => fixture
    }
  })
  view = await mount(panel, { host })

  assert.ok(view.find({ text: /Mem0 313件/ }))
  assert.ok(view.find({ text: /最小変更を好む傾向に一致するため/ }))
  assert.ok(view.find({ text: /確認なしで自動実行を好む/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})
