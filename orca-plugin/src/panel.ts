import type { AutoDecisionItem, TodooContextPayload } from './protocol'

type TabId = 'chat' | 'decisions' | 'memories' | 'proposals'

let state: {
  data: TodooContextPayload | null
  loading: boolean
  tab: TabId
  scope: 'workspace' | 'all'
  memoryQuery: string
  pinnedKey: string | null
} = {
  data: null,
  loading: true,
  tab: 'chat',
  scope: 'workspace',
  memoryQuery: '',
  pinnedKey: null
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return `${diffSec}秒前`
  const min = Math.floor(diffSec / 60)
  if (min < 60) return `${min}分前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}時間前`
  return `${Math.floor(hr / 24)}日前`
}

export function matchAutoDecisionForMessage(
  sessionId: string | null,
  userText: string,
  decisions: AutoDecisionItem[]
): AutoDecisionItem | null {
  const cleanText = userText.trim()
  if (!cleanText) return null
  for (const dec of decisions) {
    if (!dec.sentToOrca || !dec.selectedValue) continue
    if (sessionId && dec.sessionId !== sessionId) continue
    const needle = dec.selectedValue.trim()
    if (needle && cleanText.includes(needle)) {
      return dec
    }
  }
  return null
}

function renderAutoBadgePopover(dec: AutoDecisionItem, key: string, flipUp: boolean): string {
  const pinned = state.pinnedKey === key
  const memHtml =
    dec.memoryBasis && dec.memoryBasis.length > 0
      ? `<div class="pop-mems">
           <div class="pop-mems-title">根拠になった Mem0 記憶</div>
           ${dec.memoryBasis
             .slice(0, 4)
             .map((m) => `<div class="pop-mem">${escapeHtml(m)}</div>`)
             .join('')}
         </div>`
      : ''

  return `
    <div class="auto-wrap${pinned ? ' pinned' : ''}" data-auto-root="1">
      <button type="button" class="auto-badge" data-action="toggle-pin" data-key="${escapeHtml(key)}" aria-label="自動選択の詳細を表示">AUTO</button>
      <div class="auto-popover-shell${flipUp ? ' up' : ''}" role="tooltip">
        <div class="auto-popover">
          <div class="pop-head">
            <div class="pop-head-left">
              <span class="pop-tag">AUTO</span>
              <span class="pop-conf">信頼度 ${escapeHtml(dec.confidence)}%</span>
            </div>
            <span class="pop-time">${escapeHtml(formatRelative(dec.createdAt))}</span>
          </div>
          ${dec.selectedLabel ? `<div class="pop-choice">選択: ${escapeHtml(dec.selectedLabel)}</div>` : ''}
          <div class="pop-reason">${escapeHtml(dec.reason)}</div>
          ${memHtml}
        </div>
      </div>
    </div>
  `
}

function renderChatTab(data: TodooContextPayload): string {
  const tr = data.activeTranscript
  const allDecisions = [...data.sessionAutoDecisions, ...data.recentAutoDecisions]

  if (tr && tr.entries.length > 0) {
    const rows = tr.entries.map((entry, idx) => {
      const isUser = entry.role === 'user'
      const matched = isUser
        ? matchAutoDecisionForMessage(tr.sessionId, entry.text, allDecisions)
        : null
      const flipUp = idx >= tr.entries.length - 2 && tr.entries.length > 1
      const key = `tr-${tr.sessionId}-${entry.index}`
      const snippet = entry.text.length > 520 ? `${entry.text.slice(0, 520)}…` : entry.text
      return `
        <div class="chat-row${isUser ? ' is-user' : ''}">
          ${isUser && matched ? renderAutoBadgePopover(matched, key, flipUp) : ''}
          <div class="bubble">
            <div class="bubble-role">${isUser ? 'あなた' : escapeHtml(tr.agent || 'Agent')}</div>
            <div class="bubble-text">${escapeHtml(snippet)}</div>
          </div>
        </div>
      `
    })
    return `<div class="chat-list">${rows.join('')}</div>`
  }

  // Fallback when no live transcript is open: show auto-sent messages as bubbles with AUTO hover badge
  const sentList = (
    data.sessionAutoDecisions.length > 0 ? data.sessionAutoDecisions : data.recentAutoDecisions
  ).filter((d) => d.sentToOrca && d.selectedValue)

  if (sentList.length === 0) {
    return `<div class="empty">このワークスペースに AUTO 自動送信されたメッセージはまだありません。</div>`
  }

  const fallbackRows = sentList.slice(0, 12).map((dec, idx) => {
    const flipUp = idx >= sentList.length - 2 && sentList.length > 1
    const key = `sent-${dec.id}`
    return `
      <div class="chat-row is-user">
        ${renderAutoBadgePopover(dec, key, flipUp)}
        <div class="bubble">
          <div class="bubble-role">${escapeHtml(dec.projectName)} · ${escapeHtml(formatRelative(dec.createdAt))}</div>
          <div class="bubble-text">${escapeHtml(dec.selectedValue || dec.selectedLabel || '')}</div>
        </div>
      </div>
    `
  })

  return `<div class="chat-list">${fallbackRows.join('')}</div>`
}

function renderDecisionsTab(data: TodooContextPayload): string {
  const list =
    state.scope === 'workspace' && data.matchedProjectName
      ? data.sessionAutoDecisions
      : data.recentAutoDecisions

  const scopeHtml = `
    <div class="scope-row">
      <button type="button" class="scope-btn${state.scope === 'workspace' ? ' active' : ''}" data-action="scope" data-scope="workspace">
        このワークスペース (${data.sessionAutoDecisions.length})
      </button>
      <button type="button" class="scope-btn${state.scope === 'all' ? ' active' : ''}" data-action="scope" data-scope="all">
        すべて (${data.recentAutoDecisions.length})
      </button>
    </div>
  `

  if (list.length === 0) {
    return `${scopeHtml}<div class="empty">自動選択の履歴はありません。</div>`
  }

  const cards = list.map((dec, idx) => {
    const flipUp = idx >= list.length - 2 && list.length > 1
    const key = `hist-${dec.id}`
    return `
      <div class="chat-row is-user" style="margin-bottom:8px;">
        ${renderAutoBadgePopover(dec, key, flipUp)}
        <div class="bubble">
          <div class="bubble-role">${escapeHtml(dec.projectName)} · ${escapeHtml(
            dec.status === 'auto_sent'
              ? '自動送信済'
              : dec.status === 'completed_no_action'
                ? '完了・停止'
                : dec.status === 'skipped_unsafe'
                  ? '確認待ち'
                  : dec.status
          )} · ${escapeHtml(formatRelative(dec.createdAt))}</div>
          <div class="bubble-text">${escapeHtml(dec.selectedValue || dec.selectedLabel || dec.questionHeadline)}</div>
        </div>
      </div>
    `
  })

  return `${scopeHtml}<div class="chat-list">${cards.join('')}</div>`
}

function renderMemoriesTab(data: TodooContextPayload): string {
  const searchBar = `
    <form class="search-row" id="mem-search-form">
      <input id="mem-search-input" class="search-input" type="search" placeholder="Mem0 記憶を検索…" value="${escapeHtml(state.memoryQuery)}" />
      <button type="submit" class="icon-btn">検索</button>
    </form>
  `
  if (data.memories.length === 0) {
    return `${searchBar}<div class="empty">該当する Mem0 記憶はありません。</div>`
  }
  const items = data.memories.map((m) => {
    const proj = m.metadata && typeof m.metadata.project === 'string' ? m.metadata.project : ''
    const cat = m.metadata && typeof m.metadata.category === 'string' ? m.metadata.category : ''
    return `
      <div class="card">
        ${proj || cat ? `<div class="card-meta">${escapeHtml([proj, cat].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="card-body">${escapeHtml(m.memory)}</div>
      </div>
    `
  })
  return `${searchBar}${items.join('')}`
}

function renderProposalsTab(data: TodooContextPayload): string {
  const list =
    state.scope === 'workspace' && data.matchedProjectName
      ? data.projectProposals
      : data.recentProposals
  if (list.length === 0) {
    return `<div class="empty">表示する改善案はありません。</div>`
  }
  return list
    .map((p) => {
      const chosen = p.options.find((o) => o.id === p.selectedOptionId)
      const basis = p.selectionMemoryBasis.length > 0 ? p.selectionMemoryBasis : p.memoryBasis
      return `
        <div class="card">
          <div class="card-title">${escapeHtml(p.title)}</div>
          <div class="card-meta">${escapeHtml(p.projectName)} · ${escapeHtml(p.status)}${
            p.selectedBy === 'auto' ? ' · AUTO 選択' : ''
          }</div>
          ${chosen ? `<div class="card-body"><strong>方針:</strong> ${escapeHtml(chosen.label)}</div>` : ''}
          ${p.selectionReason ? `<div class="card-body">${escapeHtml(p.selectionReason)}</div>` : ''}
          ${
            basis.length > 0
              ? `<div class="pop-mems">${basis
                  .slice(0, 3)
                  .map((b) => `<div class="pop-mem">${escapeHtml(b)}</div>`)
                  .join('')}</div>`
              : ''
          }
        </div>
      `
    })
    .join('')
}

function render(): void {
  const root = document.getElementById('app')
  if (!root) return

  const data = state.data
  const memCount = data?.mem0Health.memoryCount ?? 0
  const autoCount = data ? data.sessionAutoDecisions.filter((d) => d.sentToOrca).length : 0

  let bodyHtml = ''
  if (state.loading && !data) {
    bodyHtml = `<div class="empty">todoo から AUTO 履歴・会話を読み込み中…</div>`
  } else if (data) {
    const warnBanner = !data.connected
      ? `<div class="banner">todoo サーバーに接続できません: ${escapeHtml(data.error || data.serverUrl)}</div>`
      : ''
    const tabBody =
      state.tab === 'chat'
        ? renderChatTab(data)
        : state.tab === 'decisions'
          ? renderDecisionsTab(data)
          : state.tab === 'memories'
            ? renderMemoriesTab(data)
            : renderProposalsTab(data)
    bodyHtml = `${warnBanner}${tabBody}`
  }

  root.innerHTML = `
    <div class="header">
      <div class="title-wrap">
        <div class="title-row">
          <span class="title-badge">AUTO</span>
          <span class="title-text">${escapeHtml(data?.matchedProjectName || 'todoo')}</span>
        </div>
        <div class="subtitle">AUTO バッジにカーソルを合わせると詳細を表示</div>
      </div>
      <div class="header-actions">
        <span class="pill${data?.mem0Health.ok ? ' ok' : ''}">
          <span class="dot${data?.mem0Health.ok ? '' : ' warn'}"></span>
          Mem0 ${escapeHtml(memCount)}
        </span>
        <button type="button" class="icon-btn" data-action="refresh"${state.loading ? ' disabled' : ''}>更新</button>
      </div>
    </div>

    <div class="tabs">
      <button type="button" class="tab-btn${state.tab === 'chat' ? ' active' : ''}" data-action="tab" data-tab="chat">チャット${autoCount > 0 ? ` (${autoCount})` : ''}</button>
      <button type="button" class="tab-btn${state.tab === 'decisions' ? ' active' : ''}" data-action="tab" data-tab="decisions">AUTO履歴</button>
      <button type="button" class="tab-btn${state.tab === 'memories' ? ' active' : ''}" data-action="tab" data-tab="memories">Mem0</button>
      <button type="button" class="tab-btn${state.tab === 'proposals' ? ' active' : ''}" data-action="tab" data-tab="proposals">改善案</button>
    </div>

    <div class="content">${bodyHtml}</div>

    <div class="footer">プロンプト本文はクリーンに保ち、AUTO 根拠のみここに表示します。</div>
  `
}

async function fetchContext(memoryQuery?: string): Promise<void> {
  state.loading = true
  render()
  try {
    const res = await window.orca.plugin.request('context.get', {
      memoryQuery: memoryQuery ?? state.memoryQuery,
      includeTranscript: true,
      forceRefresh: true
    })
    state.data = res
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (state.data) {
      state.data = { ...state.data, connected: false, error: msg }
    }
  } finally {
    state.loading = false
    render()
  }
}

function initPanel(): void {
  const root = document.getElementById('app')
  if (!root) return

  root.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null
    const btn = target?.closest('[data-action]') as HTMLElement | null
    if (!btn) {
      if (state.pinnedKey && !target?.closest('[data-auto-root="1"]')) {
        state.pinnedKey = null
        render()
      }
      return
    }
    const action = btn.getAttribute('data-action')
    if (action === 'refresh') {
      void fetchContext()
    } else if (action === 'tab') {
      const nextTab = btn.getAttribute('data-tab') as TabId | null
      if (nextTab) {
        state.tab = nextTab
        state.pinnedKey = null
        render()
      }
    } else if (action === 'scope') {
      const nextScope = btn.getAttribute('data-scope') as 'workspace' | 'all' | null
      if (nextScope) {
        state.scope = nextScope
        render()
      }
    } else if (action === 'toggle-pin') {
      const key = btn.getAttribute('data-key')
      state.pinnedKey = state.pinnedKey === key ? null : key
      render()
    }
  })

  root.addEventListener('submit', (ev) => {
    const form = ev.target as HTMLFormElement | null
    if (form?.id === 'mem-search-form') {
      ev.preventDefault()
      const input = document.getElementById('mem-search-input') as HTMLInputElement | null
      state.memoryQuery = input?.value ?? ''
      void fetchContext(state.memoryQuery)
    }
  })

  window.orca.plugin.on('context.updated', (payload) => {
    // Preserve live transcript if a background poll omits it
    const merged: TodooContextPayload =
      !payload.activeTranscript &&
      state.data?.activeTranscript &&
      payload.matchedProjectName === state.data.matchedProjectName
        ? { ...payload, activeTranscript: state.data.activeTranscript }
        : payload
    state.data = merged
    state.loading = false
    render()
  })

  window.orca.on('workspace.changed', () => {
    state.pinnedKey = null
    void fetchContext()
  })

  window.orca.on('agent.status.changed', () => {
    void fetchContext()
  })

  window.orca.on('theme', () => {
    render()
  })

  render()
  void fetchContext()
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && 'orca' in window) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPanel, { once: true })
  } else {
    initPanel()
  }
}
