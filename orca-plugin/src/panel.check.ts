import { defineCheck } from 'orca/testing'
import type { TodooContextPayload } from './protocol'

const sampleActiveContext: TodooContextPayload = {
  serverUrl: 'http://192.168.1.109:3770',
  connected: true,
  error: null,
  workspaceLabel: 'ToDoDone',
  matchedProjectName: 'ToDoDone',
  matchedAgents: [
    {
      sessionId: '3a4d782f-f8a0-4c25-b004-f32ec160b07f',
      projectName: 'ToDoDone',
      workspace: 'master',
      agent: 'antigravity',
      state: 'done',
      title: 'ToDoDone 開発セッション',
      autoTest: { status: 'passed', summary: '全29テスト合格' }
    }
  ],
  sessionAutoDecisions: [
    {
      id: 'dec-1',
      sessionId: '3a4d782f-f8a0-4c25-b004-f32ec160b07f',
      projectName: 'ToDoDone',
      sessionTitle: 'ToDoDone 開発セッション',
      questionHeadline: '修正のみでコミットしますか？',
      questionSummary: 'テスト追加なしで修正コードのみコミットするか確認',
      selectedLabel: '修正のみでコミット',
      selectedValue: '選択肢1：テスト追加なし・修正コードのみでコミットしてください',
      reason: '過去の運用傾向と推奨表記に一致するため、最小変更の案を選びました。',
      confidence: 92,
      memoryBasis: ['確認なしで自動実行を好む', '最小限の変更で安全に進める方針'],
      status: 'auto_sent',
      sentToOrca: true,
      error: null,
      model: 'inkling-2-mini',
      createdAt: '2026-12-03T14:50:00.000Z'
    },
    {
      id: 'dec-2',
      sessionId: '3a4d782f-f8a0-4c25-b004-f32ec160b07f',
      projectName: 'ToDoDone',
      sessionTitle: 'ToDoDone 開発セッション',
      questionHeadline: '追加の調整はありますか？',
      questionSummary: '作業完了後の任意確認',
      selectedLabel: '特になし・完了',
      selectedValue: '追加対応は不要です',
      reason: '作業は完了済みのため、Orca へ返信せず終了しました。',
      confidence: 95,
      memoryBasis: ['完了時は余計な変更をしない'],
      status: 'completed_no_action',
      sentToOrca: false,
      error: null,
      model: 'inkling-2-mini',
      createdAt: '2026-12-03T14:30:00.000Z'
    }
  ],
  recentAutoDecisions: [
    {
      id: 'dec-1',
      sessionId: '3a4d782f-f8a0-4c25-b004-f32ec160b07f',
      projectName: 'ToDoDone',
      sessionTitle: 'ToDoDone 開発セッション',
      questionHeadline: '修正のみでコミットしますか？',
      questionSummary: 'テスト追加なしで修正コードのみコミットするか確認',
      selectedLabel: '修正のみでコミット',
      selectedValue: '選択肢1：テスト追加なし・修正コードのみでコミットしてください',
      reason: '過去の運用傾向と推奨表記に一致するため、最小変更の案を選びました。',
      confidence: 92,
      memoryBasis: ['確認なしで自動実行を好む', '最小限の変更で安全に進める方針'],
      status: 'auto_sent',
      sentToOrca: true,
      error: null,
      model: 'inkling-2-mini',
      createdAt: '2026-12-03T14:50:00.000Z'
    }
  ],
  projectProposals: [
    {
      id: 'prop-1',
      projectName: 'ToDoDone',
      title: 'プロンプトとメタ情報の分離表示',
      category: 'ux',
      severity: 'major',
      problem: '自動選択・Mem0 メタ情報がプロンプト本文に混入していた。',
      issueEvidence: '自動回答の本文末尾に Mem0 根拠が追記されていた',
      memoryBasis: ['プロンプトは簡潔で純粋な指示のみにする'],
      options: [
        {
          id: 'opt-1',
          label: 'プロンプトを純粋化し Orca 側パネルで表示',
          summary: 'プロンプト本文からメタ情報を除去し、Orca サイドバーに表示する'
        }
      ],
      selectedOptionId: 'opt-1',
      selectedBy: 'auto',
      selectionReason: 'プロンプト品質を保ちながら根拠も常時確認できるため。',
      selectionConfidence: 94,
      selectionMemoryBasis: ['プロンプトは簡潔で純粋な指示のみにする'],
      status: 'applied',
      updatedAt: '2026-12-03T14:55:00.000Z'
    }
  ],
  recentProposals: [],
  memories: [
    {
      id: 'm1',
      memory: 'iPad mini 第1世代（iOS 9）互換の軽量UIを維持する',
      metadata: { project: 'ToDoDone', category: 'preference' }
    },
    {
      id: 'm2',
      memory: '確認なしで自動テスト・自動選択を進め、完了時は何もしない',
      metadata: { project: 'ToDoDone', category: 'decision_pattern' }
    }
  ],
  mem0Health: { ok: true, enabled: true, memoryCount: 313, error: null },
  settings: {
    mem0Enabled: true,
    autoSelectOptionsEnabled: true,
    stopWhenCompleted: true,
    autoTestEnabled: true
  },
  updatedAt: '2026-12-03T14:56:00.000Z'
}

export default defineCheck({
  active: {
    requests: {
      'context.get': () => sampleActiveContext
    }
  },
  empty: {
    requests: {
      'context.get': () => ({
        ...sampleActiveContext,
        sessionAutoDecisions: [],
        recentAutoDecisions: [],
        projectProposals: [],
        memories: []
      })
    }
  },
  offline: {
    requests: {
      'context.get': () => ({
        ...sampleActiveContext,
        connected: false,
        error: 'ECONNREFUSED',
        mem0Health: { ok: false, enabled: true, memoryCount: 0, error: 'offline' }
      })
    }
  }
})
