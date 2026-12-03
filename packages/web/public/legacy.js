/* todoo Live Gate Memo - Legacy iOS 9+ / Old Safari Client
 * Strictly pure ES5: no const/let, no arrow functions, no template literals,
 * no fetch/Promise/Object.assign/Array.find/Element.closest.
 */
(function () {
  'use strict';

  var ACTIVE_STATUSES = {
    triaging: true,
    queued: true,
    specing: true,
    scaffolding: true,
    coding: true,
    testing: true,
    reviewing: true
  };

  var STATUS_CODE = {
    draft: 'MEMO',
    triaging: 'ROUTE',
    queued: 'QUEUE',
    specing: 'SPEC',
    scaffolding: 'REPO',
    coding: 'BUILD',
    testing: 'TEST',
    reviewing: 'CHECK',
    blocked: 'ASK',
    needs_review: 'CHECK',
    done: 'DONE',
    error: 'ERROR'
  };

  var state = {
    tasks: [],
    orcaOverview: {
      projects: [],
      inboxQuestions: [],
      totalProjects: 0,
      activeAgents: 0,
      attentionCount: 0,
      updatedAt: ''
    },
    runner: {
      connected: false,
      hostname: null,
      orcaReady: false,
      ghReady: false,
      installedAgents: []
    },
    settings: {
      autoDetectEnabled: true,
      autoDetectDelaySeconds: 4,
      defaultAgent: 'antigravity',
      defaultMaxIterations: 3,
      projectsRootDir: 'D:\\AI\\Projects'
    },
    selectedProjectId: '__new__',
    wsConnected: false,
    loaded: false,
    filter: 'all',
    searchOpen: false,
    search: '',
    expandedQuestionKey: null,
    transcriptCache: {},
    transcriptLoading: {},
    analyzingSession: {},
    testingSession: {},
    runningCmdKey: null,
    cmdResults: {},
    openAutoPopoverKey: null,
    checkedSteps: {},
    replyDrafts: {},
    sendingKey: null,
    showIdleProjects: false,
    modal: null,
    taskDetail: null,
    taskDetailLoading: false,
    modalLaunchDraft: '',
    modalReplyDraft: '',
    modalFeedbackDraft: '',
    settingsDraft: null,
    settingsModels: [],
    settingsLoadingModels: false,
    settingsTesting: false,
    settingsSaving: false,
    settingsTestResult: null,
    mem0Health: null,
    mem0Memories: [],
    mem0Loading: false,
    mem0Query: '',
    mem0NewText: '',
    mem0NewProject: '',
    mem0Adding: false,
    autonomy: {
      distillation: {
        running: false,
        lastRunAt: null,
        totalScanned: 0,
        processedCount: 0,
        skippedAlreadyDistilled: 0,
        memoriesAdded: 0,
        memoriesDeduplicated: 0,
        errorCount: 0,
        lastError: null,
        recentFacts: []
      },
      generatingProposals: false,
      lastProposalRunAt: null,
      lastProposalError: null,
      proposals: [],
      autoDecisions: []
    },
    autonomyBusyId: null
  };

  var toastTimer = null;
  var ws = null;
  var wsReconnectTimer = null;
  var pollTimer = null;
  var lastBoardHtml = '';
  var lastModalHtml = '';
  var lastProjectOptionsKey = '';

  // --- Global error safety net (never fail silently to white screen) ---
  window.onerror = function (msg, url, line) {
    var el = document.getElementById('error-banner');
    if (el) {
      el.style.display = 'block';
      el.innerHTML = '画面エラー: ' + escapeHtml(String(msg || 'unknown')) + (line ? ' (L' + line + ')' : '');
    }
  };

  // --- Pure ES5 helpers ---
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function trimStr(s) {
    return String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
  }

  function stripMd(s) {
    return String(s == null ? '' : s)
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\x60([^\x60]+)\x60/g, '$1')
      .replace(/[#*_]/g, '');
  }

  function truncate(s, maxLen) {
    var t = trimStr(stripMd(s)).replace(/\s+/g, ' ');
    if (t.length <= maxLen) return t;
    return t.slice(0, maxLen - 1) + '…';
  }

  // --- Pure ES5 XSS-Safe Markdown Renderer (for iPad mini 1st gen Safari) ---
  function renderInlineMd(rawText) {
    var codeTokens = [];
    var text = String(rawText == null ? '' : rawText);

    // 1. Stash inline code spans before HTML escaping / emphasis parsing
    text = text.replace(/\x60([^\x60]+)\x60/g, function (_, inner) {
      var idx = codeTokens.length;
      codeTokens.push('<code class="md-code">' + escapeHtml(inner) + '</code>');
      return '@@MDCODE' + idx + '@@';
    });

    // 2. Stash markdown links [label](https://...) and format [label](file:///...) as clean file chips
    var linkTokens = [];
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function (_, label, url) {
      var idx = linkTokens.length;
      linkTokens.push(
        '<a class="md-link" href="' +
          escapeHtml(url) +
          '" target="_blank" rel="noopener noreferrer">' +
          escapeHtml(label) +
          '</a>'
      );
      return '@@MDLINK' + idx + '@@';
    });
    text = text.replace(/\[([^\]]+)\]\((?:file|conversation):\/\/[^\s)]+\)/g, function (_, label) {
      var idx = codeTokens.length;
      codeTokens.push('<code class="md-code">' + escapeHtml(label) + '</code>');
      return '@@MDCODE' + idx + '@@';
    });

    // 3. Escape all remaining HTML
    var out = escapeHtml(text);

    // 4. Auto-link bare http(s) URLs
    out = out.replace(/(https?:\/\/[^\s<>)」』】、。]+)/g, function (url) {
      return (
        '<a class="md-link" href="' +
        url +
        '" target="_blank" rel="noopener noreferrer">' +
        url +
        '</a>'
      );
    });

    // 5. Bold, strikethrough, italic
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    // 6. Restore stashed links and code spans
    out = out.replace(/@@MDLINK(\d+)@@/g, function (_, n) {
      return linkTokens[Number(n)] || '';
    });
    out = out.replace(/@@MDCODE(\d+)@@/g, function (_, n) {
      return codeTokens[Number(n)] || '';
    });

    return out;
  }

  function isMdTableSep(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  }

  function splitMdTableRow(line) {
    var trimmed = trimStr(line).replace(/^\|/, '').replace(/\|$/, '');
    var rawCells = trimmed.split('|');
    var cells = [];
    for (var i = 0; i < rawCells.length; i++) {
      cells.push(trimStr(rawCells[i]));
    }
    return cells;
  }

  function renderMarkdown(raw) {
    var src = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var lines = src.split('\n');
    var html = [];
    var i = 0;
    var fenceRe = /^\x60\x60\x60/;

    while (i < lines.length) {
      var line = lines[i];

      if (!trimStr(line)) {
        i++;
        continue;
      }

      // Fenced code block
      if (fenceRe.test(line)) {
        var codeLines = [];
        i++;
        while (i < lines.length && !fenceRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        html.push('<pre class="md-pre"><code>' + escapeHtml(codeLines.join('\n')) + '</code></pre>');
        continue;
      }

      // Headings
      var hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        var lvl = hMatch[1].length;
        var hCls = lvl === 1 ? 'md-h1' : lvl === 2 ? 'md-h2' : 'md-h3';
        html.push('<div class="' + hCls + '">' + renderInlineMd(hMatch[2]) + '</div>');
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
        html.push('<hr class="md-hr" />');
        i++;
        continue;
      }

      // Table
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
        var headers = splitMdTableRow(line);
        i += 2;
        var tRows = [];
        while (i < lines.length && lines[i].indexOf('|') !== -1 && trimStr(lines[i])) {
          tRows.push(splitMdTableRow(lines[i]));
          i++;
        }
        html.push('<div class="md-table-wrap"><table class="md-table"><thead><tr>');
        for (var hi = 0; hi < headers.length; hi++) {
          html.push('<th>' + renderInlineMd(headers[hi]) + '</th>');
        }
        html.push('</tr></thead><tbody>');
        for (var ri = 0; ri < tRows.length; ri++) {
          html.push('<tr>');
          for (var ci = 0; ci < headers.length; ci++) {
            html.push('<td>' + renderInlineMd(tRows[ri][ci] || '') + '</td>');
          }
          html.push('</tr>');
        }
        html.push('</tbody></table></div>');
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        var qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(renderInlineMd(lines[i].replace(/^\s*>\s?/, '')));
          i++;
        }
        html.push('<blockquote class="md-quote">' + qLines.join('<br />') + '</blockquote>');
        continue;
      }

      // Unordered / Checklist
      if (/^\s*[-*•]\s+/.test(line)) {
        var listItems = [];
        var hasChecks = false;
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          var body = lines[i].replace(/^\s*[-*•]\s+/, '');
          var chk = body.match(/^\[([ xX])\]\s+(.+)$/);
          if (chk) {
            hasChecks = true;
            var done = chk[1] === 'x' || chk[1] === 'X';
            listItems.push({ checked: done, content: chk[2] });
          } else {
            listItems.push({ checked: null, content: body });
          }
          i++;
        }
        if (hasChecks) {
          html.push('<ul class="md-check-list">');
          for (var li = 0; li < listItems.length; li++) {
            var it = listItems[li];
            if (it.checked !== null) {
              html.push(
                '<li class="md-check-item"><span class="md-check-box' +
                  (it.checked ? ' is-done' : '') +
                  '">' +
                  (it.checked ? '[✓]' : '[ ]') +
                  '</span>' +
                  renderInlineMd(it.content) +
                  '</li>'
              );
            } else {
              html.push('<li class="md-check-item">• ' + renderInlineMd(it.content) + '</li>');
            }
          }
          html.push('</ul>');
        } else {
          html.push('<ul class="md-list">');
          for (var ui = 0; ui < listItems.length; ui++) {
            html.push('<li>' + renderInlineMd(listItems[ui].content) + '</li>');
          }
          html.push('</ul>');
        }
        continue;
      }

      // Ordered list
      if (/^\s*\d+[.)]\s+/.test(line)) {
        html.push('<ol class="md-list">');
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          var oBody = lines[i].replace(/^\s*\d+[.)]\s+/, '');
          html.push('<li>' + renderInlineMd(oBody) + '</li>');
          i++;
        }
        html.push('</ol>');
        continue;
      }

      // Paragraph
      var pLines = [];
      while (
        i < lines.length &&
        trimStr(lines[i]) &&
        !fenceRe.test(lines[i]) &&
        !/^#{1,4}\s+/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i])
      ) {
        pLines.push(renderInlineMd(lines[i]));
        i++;
      }
      html.push('<p class="md-p">' + pLines.join('<br />') + '</p>');
    }

    return '<div class="md-body">' + html.join('') + '</div>';
  }

  function parseMs(iso) {
    if (!iso) return 0;
    var n = Date.parse(iso);
    return isNaN(n) ? 0 : n;
  }

  function hasClass(el, cls) {
    if (!el) return false;
    return (' ' + (el.className || '') + ' ').indexOf(' ' + cls + ' ') !== -1;
  }

  function addClass(el, cls) {
    if (!el || hasClass(el, cls)) return;
    el.className = trimStr((el.className || '') + ' ' + cls);
  }

  function removeClass(el, cls) {
    if (!el) return;
    var next = (' ' + (el.className || '') + ' ').replace(new RegExp('\\s+' + cls + '(?=\\s)', 'g'), '');
    el.className = trimStr(next);
  }

  function findAttrNode(node, attrName) {
    var cur = node;
    while (cur && cur !== document) {
      if (cur.nodeType === 1 && cur.getAttribute && cur.getAttribute(attrName) !== null) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  function isTextInputFocused(container) {
    var active = document.activeElement;
    if (!active || !container) return false;
    var tag = (active.tagName || '').toUpperCase();
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
    var cur = active;
    while (cur) {
      if (cur === container) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function showToast(text, isError) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.innerHTML = escapeHtml(text);
    if (isError) {
      addClass(el, 'is-error');
    } else {
      removeClass(el, 'is-error');
    }
    el.style.display = 'block';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.style.display = 'none';
    }, 3600);
  }

  // --- XMLHttpRequest JSON helper (iOS 9 native) ---
  function apiRequest(method, path, bodyObj, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, path, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var parsed = {};
      try {
        if (xhr.responseText) parsed = JSON.parse(xhr.responseText);
      } catch (e) {
        parsed = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        cb(null, parsed);
      } else {
        var errMsg = parsed && parsed.error ? parsed.error : 'HTTP ' + xhr.status;
        cb(new Error(errMsg), parsed);
      }
    };
    xhr.onerror = function () {
      cb(new Error('ネットワーク接続エラー'), null);
    };
    try {
      xhr.send(bodyObj !== null && bodyObj !== undefined ? JSON.stringify(bodyObj) : null);
    } catch (e) {
      cb(e, null);
    }
  }

  // --- Theme toggle ---
  function isDarkTheme() {
    return hasClass(document.documentElement, 'theme-dark');
  }

  function updateThemeButton() {
    var btn = document.getElementById('btn-theme');
    if (!btn) return;
    btn.innerHTML = isDarkTheme() ? '☀' : '☾';
  }

  function toggleTheme() {
    var nextDark = !isDarkTheme();
    if (nextDark) {
      addClass(document.documentElement, 'theme-dark');
    } else {
      removeClass(document.documentElement, 'theme-dark');
    }
    try {
      if (window.localStorage) {
        window.localStorage.setItem('todoo-theme', nextDark ? 'dark' : 'light');
      }
    } catch (e) {}
    updateThemeButton();
  }

  // --- Data helpers ---
  function getOrcaAgentMap() {
    var map = {};
    var projects = (state.orcaOverview && state.orcaOverview.projects) || [];
    for (var i = 0; i < projects.length; i++) {
      var proj = projects[i];
      var wts = proj.worktrees || [];
      for (var j = 0; j < wts.length; j++) {
        var wt = wts[j];
        var agents = wt.agents || [];
        for (var k = 0; k < agents.length; k++) {
          var ag = agents[k];
          if (ag && ag.orcaSessionId) {
            map[ag.orcaSessionId] = { project: proj, worktree: wt, agent: ag };
          }
        }
      }
    }
    return map;
  }

  function buildBoardData() {
    var agentMap = getOrcaAgentMap();
    var taskSessionSet = {};
    var rows = [];
    var now = new Date().getTime();
    var i, j, k;

    for (i = 0; i < state.tasks.length; i++) {
      var t = state.tasks[i];
      if (t.orcaSessionId) taskSessionSet[t.orcaSessionId] = true;
      var linked = t.orcaSessionId ? agentMap[t.orcaSessionId] : null;
      var hasQuestion =
        t.status === 'blocked' ||
        t.status === 'needs_review' ||
        Boolean(linked && linked.agent && linked.agent.needsAttention);
      var isActive =
        Boolean(ACTIVE_STATUSES[t.status]) ||
        Boolean(t.detectAfter && t.autoWatch && state.settings.autoDetectEnabled);
      var isDone = t.status === 'done';
      var updatedAtMs = parseMs(t.updatedAt);
      var isFreshDone = isDone && now - updatedAtMs < 30 * 60 * 1000;
      var priority = hasQuestion ? 0 : isActive ? 1 : isFreshDone ? 2 : 3;

      rows.push({
        key: 'task:' + t.id,
        priority: priority,
        updatedAtMs: updatedAtMs,
        kind: 'task',
        task: t,
        project: linked ? linked.project : null,
        worktree: linked ? linked.worktree : null,
        agent: linked ? linked.agent : null,
        hasQuestion: hasQuestion,
        isActive: isActive,
        isDone: isDone,
        isFreshDone: isFreshDone,
        questionSessionId: t.orcaSessionId || null,
        questionReplyTarget: (linked && linked.agent && linked.agent.replyTarget) || t.orcaHandle || null,
        projectLabel: t.targetOrcaRepoName || t.projectSlug || (linked && linked.project ? linked.project.name : null)
      });
    }

    var surfaced = {};
    var projects = (state.orcaOverview && state.orcaOverview.projects) || [];
    for (i = 0; i < projects.length; i++) {
      var proj = projects[i];
      if (proj.name === '~' && !proj.totalAgentCount) continue;
      var wts = proj.worktrees || [];
      for (j = 0; j < wts.length; j++) {
        var wt = wts[j];
        var agents = wt.agents || [];
        for (k = 0; k < agents.length; k++) {
          var ag = agents[k];
          if (taskSessionSet[ag.orcaSessionId]) continue;
          var agTest = ag.autoTest || null;
          var isTesting = Boolean(agTest && (agTest.status === 'judging' || agTest.status === 'running'));
          var hasBug = Boolean(agTest && agTest.status === 'bug_found');
          var isTestPass = Boolean(agTest && agTest.status === 'passed');
          var isLive = ag.state === 'working' || isTesting;
          var agQ = Boolean(ag.needsAttention || hasBug);
          if (isLive || agQ || isTestPass) {
            surfaced[ag.orcaSessionId] = true;
            rows.push({
              key: 'orca:' + ag.orcaSessionId,
              priority: agQ ? 0 : isLive ? 1 : 2,
              updatedAtMs: ag.updatedAt || wt.lastActivityAt || 0,
              kind: 'orca_live',
              task: null,
              project: proj,
              worktree: wt,
              agent: ag,
              hasQuestion: agQ,
              isActive: isLive,
              isDone: isTestPass && !agQ && !isLive,
              isFreshDone: isTestPass && !agQ && !isLive,
              questionSessionId: ag.orcaSessionId,
              questionReplyTarget: ag.replyTarget || null,
              projectLabel: proj.name
            });
          }
        }
      }
    }

    var allTestRows = [];
    var testSummary = {
      testing: 0,
      bug: 0,
      passed: 0,
      error: 0,
      skipped: 0,
      untested: 0,
      total: 0,
      runningProject: '',
      runningSummary: '',
      latestProject: '',
      latestStatus: '',
      latestTimeMs: 0,
      latestTimeStr: ''
    };

    for (i = 0; i < projects.length; i++) {
      var tp = projects[i];
      if (tp.name === '~') continue;
      var twts = tp.worktrees || [];
      for (j = 0; j < twts.length; j++) {
        var twt = twts[j];
        var tagents = twt.agents || [];
        for (k = 0; k < tagents.length; k++) {
          var tag = tagents[k];
          var tat = tag.autoTest || null;
          var tStatus = tat ? tat.status : null;
          var tRank = 5;
          if (tStatus === 'running' || tStatus === 'judging') {
            testSummary.testing++;
            if (!testSummary.runningProject) {
              testSummary.runningProject = tp.name;
              testSummary.runningSummary = (tat && tat.summary) || '自動テスト実行中...';
            }
            tRank = 0;
          } else if (tStatus === 'bug_found') {
            testSummary.bug++;
            tRank = 1;
          } else if (tStatus === 'error') {
            testSummary.error++;
            tRank = 2;
          } else if (tStatus === 'passed') {
            testSummary.passed++;
            tRank = 3;
          } else if (tStatus === 'skipped') {
            testSummary.skipped++;
            tRank = 5;
          } else {
            testSummary.untested++;
            tRank = 4;
          }
          testSummary.total++;

          if (tat && tat.updatedAt && (tStatus === 'passed' || tStatus === 'bug_found' || tStatus === 'error')) {
            var tMs = parseMs(tat.updatedAt);
            if (tMs > testSummary.latestTimeMs) {
              testSummary.latestTimeMs = tMs;
              testSummary.latestProject = tp.name;
              testSummary.latestStatus = tStatus;
              testSummary.latestTimeStr = formatTimeShort(tat.updatedAt);
            }
          }

          allTestRows.push({
            key: 'orca:' + tag.orcaSessionId,
            priority: tRank,
            updatedAtMs: (tat && tat.updatedAt ? parseMs(tat.updatedAt) : 0) || tag.updatedAt || twt.lastActivityAt || 0,
            kind: 'orca_live',
            task: null,
            project: tp,
            worktree: twt,
            agent: tag,
            hasQuestion: Boolean(tag.needsAttention || tStatus === 'bug_found'),
            isActive: tag.state === 'working' || tStatus === 'running' || tStatus === 'judging',
            isDone: tStatus === 'passed',
            isFreshDone: tStatus === 'passed',
            questionSessionId: tag.orcaSessionId,
            questionReplyTarget: tag.replyTarget || null,
            projectLabel: tp.name
          });
        }
      }
    }

    allTestRows.sort(function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.updatedAtMs - a.updatedAtMs;
    });

    rows.sort(function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.updatedAtMs - a.updatedAtMs;
    });

    var inbox = (state.orcaOverview && state.orcaOverview.inboxQuestions) || [];
    var counts = {
      all: rows.length,
      question: inbox.length,
      active: 0,
      tests: testSummary.testing + testSummary.bug + testSummary.error + testSummary.passed,
      done: 0
    };
    for (i = 0; i < rows.length; i++) {
      if (rows[i].hasQuestion) counts.question++;
      if (rows[i].isActive) counts.active++;
      if (rows[i].isDone) counts.done++;
    }

    var q = trimStr(state.search).toLowerCase();
    var sourceRows = state.filter === 'tests' ? allTestRows : rows;
    var filtered = [];
    for (i = 0; i < sourceRows.length; i++) {
      var r = sourceRows[i];
      if (state.filter === 'question' && !r.hasQuestion) continue;
      if (state.filter === 'active' && !r.isActive) continue;
      if (state.filter === 'done' && !r.isDone) continue;
      if (q) {
        var hay = [
          r.task ? r.task.title : '',
          r.task ? r.task.memo : '',
          r.projectLabel || '',
          r.agent ? r.agent.title : '',
          r.agent ? r.agent.lastAssistantMessage : '',
          r.agent && r.agent.autoTest ? r.agent.autoTest.summary || '' : ''
        ]
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      filtered.push(r);
    }

    var idleProjects = [];
    for (i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (p.name === '~' && !p.totalAgentCount) continue;
      var hasUnshown = false;
      var pwts = p.worktrees || [];
      for (j = 0; j < pwts.length; j++) {
        var pagents = pwts[j].agents || [];
        for (k = 0; k < pagents.length; k++) {
          if (!surfaced[pagents[k].orcaSessionId]) {
            hasUnshown = true;
            break;
          }
        }
        if (hasUnshown) break;
      }
      if (hasUnshown || !p.totalAgentCount) {
        idleProjects.push(p);
      }
    }

    return {
      rows: filtered,
      allRows: rows.concat(allTestRows),
      counts: counts,
      testSummary: testSummary,
      idleProjects: idleProjects,
      inbox: inbox
    };
  }

  function findRowByKey(key) {
    var data = buildBoardData();
    for (var i = 0; i < data.allRows.length; i++) {
      if (data.allRows[i].key === key) return data.allRows[i];
    }
    return null;
  }

  function findProjectById(repoId) {
    var projects = (state.orcaOverview && state.orcaOverview.projects) || [];
    for (var i = 0; i < projects.length; i++) {
      if (projects[i].repoId === repoId) return projects[i];
    }
    return null;
  }

  function syncProjectSelector() {
    var sel = document.getElementById('project-select');
    var nameInput = document.getElementById('new-project-name');
    var memoInput = document.getElementById('memo-input');
    if (!sel) return;

    var projects = (state.orcaOverview && state.orcaOverview.projects) || [];
    var usable = [];
    var keyParts = [];
    for (var i = 0; i < projects.length; i++) {
      var p = projects[i];
      if (p.name === '~' && !p.totalAgentCount) continue;
      usable.push(p);
      keyParts.push(p.repoId + ':' + p.name);
    }

    var nextKey = keyParts.join('|');
    if (nextKey !== lastProjectOptionsKey) {
      lastProjectOptionsKey = nextKey;
      var opts = ['<option value="__new__">＋ 新規プロジェクト作成</option>'];
      for (var j = 0; j < usable.length; j++) {
        opts.push(
          '<option value="' +
            escapeHtml(usable[j].repoId) +
            '">既存: ' +
            escapeHtml(usable[j].name) +
            '</option>'
        );
      }
      sel.innerHTML = opts.join('');
    }

    var selectedProj =
      state.selectedProjectId && state.selectedProjectId !== '__new__'
        ? findProjectById(state.selectedProjectId)
        : null;
    if (!selectedProj) {
      state.selectedProjectId = '__new__';
    }
    sel.value = state.selectedProjectId;

    var rootDir = (state.settings && state.settings.projectsRootDir) || 'D:\\AI\\Projects';
    if (nameInput) {
      nameInput.style.display = selectedProj ? 'none' : 'block';
    }
    if (memoInput) {
      memoInput.setAttribute(
        'placeholder',
        selectedProj
          ? '「' + selectedProj.name + '」への要望・修正メモ... 仕様にまとめてOrcaへ指示します'
          : '作りたいものをメモ書き... ' + rootDir + ' にフォルダとGitを自動作成してOrcaで開発します'
      );
    }
  }

  // --- Render Header & Composer Hint ---
  function renderHeader() {
    syncProjectSelector();
    var dot = document.getElementById('runner-dot');
    var label = document.getElementById('runner-label');
    var wsBadge = document.getElementById('ws-badge');
    var btnAuto = document.getElementById('btn-auto');
    var autoLabel = document.getElementById('auto-label');
    var hint = document.getElementById('composer-hint');

    if (dot && label) {
      removeClass(dot, 'dot-ok');
      removeClass(dot, 'dot-warn');
      removeClass(dot, 'dot-off');
      if (state.runner && state.runner.connected) {
        if (state.runner.orcaReady) {
          addClass(dot, 'dot-ok');
          label.innerHTML = escapeHtml((state.runner.hostname || 'TUF01') + ' · ORCA');
        } else {
          addClass(dot, 'dot-warn');
          label.innerHTML = escapeHtml((state.runner.hostname || 'TUF01') + ' · WAIT');
        }
      } else {
        addClass(dot, 'dot-off');
        label.innerHTML = 'OFFLINE';
      }
    }

    if (wsBadge) {
      wsBadge.style.display = state.loaded && !state.wsConnected ? 'inline-block' : 'none';
    }

    if (btnAuto && autoLabel) {
      if (state.settings && state.settings.autoDetectEnabled) {
        addClass(btnAuto, 'is-on');
        autoLabel.innerHTML = '自動検知 ON';
      } else {
        removeClass(btnAuto, 'is-on');
        autoLabel.innerHTML = '自動検知 OFF';
      }
    }

    if (hint) {
      var selProj =
        state.selectedProjectId && state.selectedProjectId !== '__new__'
          ? findProjectById(state.selectedProjectId)
          : null;
      var rootDir = (state.settings && state.settings.projectsRootDir) || 'D:\\AI\\Projects';
      if (state.settings && state.settings.autoDetectEnabled) {
        hint.innerHTML = selProj
          ? '対象: ' + escapeHtml(selProj.name) + ' · 追加の約' + escapeHtml(state.settings.autoDetectDelaySeconds || 4) + '秒後に自動開始'
          : '新規作成 (' + escapeHtml(rootDir) + ' + Git/Orca) · 追加の約' + escapeHtml(state.settings.autoDetectDelaySeconds || 4) + '秒後に自動開始';
      } else {
        hint.innerHTML = '自動開始 OFF · 追加されたメモは下書きとして保存されます';
      }
    }
  }

  var ACTION_KIND_LABEL = {
    device_action: 'PC・デバイス操作',
    question: '質問への回答',
    approval: '実行の確認・許可',
    review: '仕上がり確認',
    none: '確認事項'
  };

  function pickHumanAction(row, cached) {
    var fromCached = cached && cached.humanAction ? cached.humanAction : null;
    var fromAgent = row && row.agent && row.agent.humanAction ? row.agent.humanAction : null;
    if (fromCached && fromCached.source === 'llm') return fromCached;
    if (fromAgent && fromAgent.source === 'llm') return fromAgent;
    return fromCached || fromAgent || null;
  }

  function formatTimeShort(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var hh = d.getHours();
    var mm = d.getMinutes();
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function renderAutoTestChipHtml(autoTest, agentState) {
    if (autoTest) {
      if (autoTest.status === 'running' || autoTest.status === 'judging') {
        return '<span class="action-chip is-running mono">テスト中…</span>';
      }
      if (autoTest.status === 'bug_found') {
        var bCount = (autoTest.bugs && autoTest.bugs.length) || 1;
        return (
          '<span class="action-chip is-bug mono">' +
          (autoTest.reportedToOrca ? 'バグ ' + bCount + '件 · 報告済' : 'バグ ' + bCount + '件') +
          '</span>'
        );
      }
      if (autoTest.status === 'passed') {
        return '<span class="action-chip is-pass mono">テスト合格</span>';
      }
      if (autoTest.status === 'error') {
        return '<span class="action-chip is-bug mono">テストエラー</span>';
      }
      if (autoTest.status === 'skipped') {
        return '<span class="action-chip is-skip mono">テスト対象外</span>';
      }
    }
    if (agentState && agentState !== 'working') {
      return '<span class="action-chip is-pending mono">未テスト</span>';
    }
    return '';
  }

  function pickProjectAutoTest(proj) {
    var wts = (proj && proj.worktrees) || [];
    var best = null;
    for (var wi = 0; wi < wts.length; wi++) {
      var ags = wts[wi].agents || [];
      for (var ai = 0; ai < ags.length; ai++) {
        if (ags[ai].autoTest) {
          var st = ags[ai].autoTest.status;
          if (st === 'running' || st === 'judging' || st === 'bug_found') return ags[ai].autoTest;
          if (!best || st === 'passed') best = ags[ai].autoTest;
        }
      }
    }
    return best;
  }

  function renderAutoTestBoxHtml(autoTest) {
    if (!autoTest) {
      return (
        '<div class="autotest-box">' +
        '<div class="autotest-head">自動テスト: 未実行</div>' +
        '<div>下の「自動テスト」ボタンから今すぐテストを実行できます。</div>' +
        '</div>'
      );
    }
    var boxCls = 'autotest-box';
    var headText = '自動テスト: 対象外';
    if (autoTest.status === 'bug_found') {
      boxCls += ' is-bug';
      headText = '自動テスト: バグ検出 (' + ((autoTest.bugs && autoTest.bugs.length) || 1) + '件)';
    } else if (autoTest.status === 'error') {
      boxCls += ' is-bug';
      headText = '自動テスト: エラー';
    } else if (autoTest.status === 'passed') {
      boxCls += ' is-pass';
      headText = '自動テスト: 合格';
    } else if (autoTest.status === 'running') {
      headText = '自動テスト実行中...';
    } else if (autoTest.status === 'judging') {
      headText = '自動テスト構成を確認中...';
    }
    var timeStr = formatTimeShort(autoTest.updatedAt);

    var h = [];
    h.push('<div class="' + boxCls + '">');
    h.push(
      '<div class="autotest-head">' +
        escapeHtml(headText) +
        (timeStr ? ' <span class="autotest-time mono">' + escapeHtml(timeStr) + '</span>' : '') +
        (autoTest.reportedToOrca ? ' <span class="llm-tag mono">Orcaへ自動報告済</span>' : '') +
        '</div>'
    );
    if (autoTest.summary) {
      h.push('<div>' + escapeHtml(autoTest.summary) + '</div>');
    }
    if (autoTest.commandSummary && autoTest.commandSummary.length > 0) {
      h.push('<div>');
      for (var ci = 0; ci < autoTest.commandSummary.length; ci++) {
        h.push('<span class="autotest-cmd mono">' + escapeHtml(autoTest.commandSummary[ci]) + '</span>');
      }
      h.push('</div>');
    }
    if (autoTest.bugs && autoTest.bugs.length > 0) {
      for (var bi = 0; bi < autoTest.bugs.length; bi++) {
        var b = autoTest.bugs[bi];
        h.push(
          '<div class="autotest-bug-item"><strong>' +
            escapeHtml(b.title || '不具合') +
            ': </strong>' +
            escapeHtml(b.detail || '') +
            '</div>'
        );
      }
    }
    h.push('</div>');
    return h.join('');
  }

  function renderCommandsBoxHtml(sessionId, commands) {
    if (!sessionId || !commands || commands.length === 0) return '';
    var h = [];
    h.push('<div class="cmd-box">');
    h.push('<div class="cmd-head">回答内のコマンド（ワンタッチ実行）</div>');
    for (var ci = 0; ci < commands.length; ci++) {
      var cmd = commands[ci];
      var cKey = sessionId + ':' + cmd.id;
      var isRunning = state.runningCmdKey === cKey;
      var res = state.cmdResults[cKey] || null;
      var dis = Boolean(state.runningCmdKey) || !state.runner.connected ? ' disabled="disabled"' : '';
      h.push('<div class="cmd-item">');
      h.push('<div class="cmd-item-top">');
      h.push('<div class="cmd-item-info">');
      h.push(
        '<div class="cmd-item-label">' +
          escapeHtml(cmd.label || 'コマンド実行') +
          (cmd.dangerous ? ' <span class="action-chip is-bug mono">注意</span>' : '') +
          (res
            ? ' <span class="action-chip ' +
              (res.passed ? 'is-pass' : 'is-bug') +
              ' mono">' +
              (res.passed ? 'PASS' : 'FAIL') +
              '</span>'
            : '') +
          '</div>'
      );
      h.push('<div class="cmd-code mono">' + escapeHtml(cmd.command) + '</div>');
      h.push('</div>');
      h.push(
        '<button type="button" class="cmd-run-btn" data-action="run-cmd" data-session-id="' +
          escapeHtml(sessionId) +
          '" data-cmd-id="' +
          escapeHtml(cmd.id) +
          '" data-command="' +
          escapeHtml(cmd.command) +
          '" data-shell="' +
          escapeHtml(cmd.shell || '') +
          '" data-dangerous="' +
          (cmd.dangerous ? '1' : '0') +
          '"' +
          dis +
          '>' +
          (isRunning ? '実行中...' : '実行') +
          '</button>'
      );
      h.push('</div>');
      if (res) {
        var outText = '';
        if (res.stdout && trimStr(res.stdout)) outText += trimStr(res.stdout);
        if (res.stderr && trimStr(res.stderr)) {
          outText += (outText ? '\n' : '') + trimStr(res.stderr);
        }
        h.push('<div class="cmd-res-bar">');
        h.push(
          '<span class="mono" style="font-size:11px;opacity:0.75;">exit: ' +
            (res.timedOut ? 'timeout' : String(res.exitCode)) +
            ' (' +
            Math.round((res.durationMs || 0) / 100) / 10 +
            's)</span>'
        );
        h.push(
          '<button type="button" class="action-btn" style="height:30px;padding:0 10px;font-size:11.5px;" data-action="send-cmd-result" data-session-id="' +
            escapeHtml(sessionId) +
            '" data-cmd-key="' +
            escapeHtml(cKey) +
            '">結果をOrcaへ送る</button>'
        );
        h.push('</div>');
        if (outText) {
          h.push('<pre class="cmd-out mono">' + escapeHtml(outText.slice(0, 2400)) + '</pre>');
        }
      }
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  }

  // --- Render Board ---
  function renderQuestionDrawerHtml(row) {
    var sessionId = row.questionSessionId;
    var projectName = row.projectLabel || 'Orca';
    var cached = sessionId ? state.transcriptCache[sessionId] : null;
    var loading = sessionId ? Boolean(state.transcriptLoading[sessionId]) : false;
    var analyzing = sessionId ? Boolean(state.analyzingSession[sessionId]) : false;
    var actionPlan = pickHumanAction(row, cached);
    var effectiveQ = (cached && cached.extractedQuestion) || (row.agent && row.agent.extractedQuestion) || null;
    var fallbackText = '';
    if (cached && cached.entries && cached.entries.length > 0) {
      for (var i = cached.entries.length - 1; i >= 0; i--) {
        var e = cached.entries[i];
        if (e.kind === 'message' && e.role === 'assistant' && e.text) {
          fallbackText = e.text;
          break;
        }
      }
    }
    if (!fallbackText && row.agent && row.agent.lastAssistantMessage) {
      fallbackText = row.agent.lastAssistantMessage;
    }
    if (!fallbackText && row.task && row.task.lastError) {
      fallbackText = row.task.lastError;
    }

    var actionKind = (actionPlan && actionPlan.kind) || 'question';
    var isDeviceAction = actionKind === 'device_action';
    var steps = actionPlan && actionPlan.steps ? actionPlan.steps : [];
    var headline = (actionPlan && actionPlan.headline) || '';
    var summary =
      (actionPlan && actionPlan.summary) ||
      (effectiveQ && effectiveQ.summary) ||
      truncate(fallbackText, 240) ||
      '確認・選択が必要です';

    var options =
      actionPlan && actionPlan.options && actionPlan.options.length > 0
        ? actionPlan.options
        : effectiveQ && effectiveQ.options && effectiveQ.options.length > 0
          ? effectiveQ.options
          : isDeviceAction
            ? [
                {
                  label: '操作を完了した・次へ進めて',
                  value: '案内されたPC・デバイスの操作を完了しました。続けてください。',
                  recommended: true
                },
                {
                  label: 'うまくいかなかった・別案を教えて',
                  value: '操作を試しましたがうまくいきませんでした。確認ポイントか別案を教えてください。',
                  recommended: false
                }
              ]
            : [
                { label: 'はい、そのまま進めて', value: 'はい、その内容で進めてください。', recommended: true },
                { label: 'おすすめ案にお任せ', value: 'おすすめ案で進めてください。', recommended: false },
                { label: 'もう少し詳しく教えて', value: '選択肢と違いをもう少し簡潔に教えてください。', recommended: false }
              ];

    var sending = state.sendingKey === row.key;
    var disabledAttr = sending || !state.runner.connected ? ' disabled="disabled"' : '';
    var draft = state.replyDrafts[row.key] || '';

    var html = [];
    html.push('<div class="q-drawer">');
    html.push('<div class="q-drawer-head">');
    html.push(
      '<div class="q-drawer-label"><span class="q-badge-sm mono">' +
        (isDeviceAction ? '⚡' : '?') +
        '</span>' +
        escapeHtml(ACTION_KIND_LABEL[actionKind] || '確認事項') +
        ' · ' +
        escapeHtml(projectName) +
        (actionPlan && actionPlan.source === 'llm'
          ? '<span class="llm-tag mono">ローカルLLM整理</span>'
          : sessionId
            ? '<button type="button" class="llm-analyze-btn mono" data-action="analyze-session" data-session-id="' +
              escapeHtml(sessionId) +
              '"' +
              (analyzing || !state.runner.connected ? ' disabled="disabled"' : '') +
              '>' +
              (analyzing ? 'LLM解析中...' : 'LLMで整理') +
              '</button>'
            : '') +
        (loading ? '（読込中...）' : '') +
        '</div>'
    );
    html.push(
      '<button type="button" class="q-close-btn" data-action="toggle-question" data-key="' +
        escapeHtml(row.key) +
        '" aria-label="閉じる">✕</button>'
    );
    html.push('</div>');

    if (headline) {
      html.push('<p class="q-headline">' + escapeHtml(headline) + '</p>');
    }
    html.push('<div class="q-summary">' + renderMarkdown(summary) + '</div>');

    var drawerAutoTest =
      (cached && cached.autoTest) || (row.agent && row.agent.autoTest) || null;
    if (sessionId) {
      html.push(renderAutoTestBoxHtml(drawerAutoTest));
    }

    var drawerCmds =
      (actionPlan && actionPlan.commands && actionPlan.commands.length > 0 && actionPlan.commands) ||
      (cached && cached.commands && cached.commands.length > 0 && cached.commands) ||
      (row.agent && row.agent.commands) ||
      [];
    if (sessionId && drawerCmds.length > 0) {
      html.push(renderCommandsBoxHtml(sessionId, drawerCmds));
    }

    if (steps.length > 0) {
      html.push('<div class="steps-box">');
      html.push('<div class="steps-head">人間側で行う操作（タップでチェック）</div>');
      for (var sIdx = 0; sIdx < steps.length; sIdx++) {
        var st = steps[sIdx];
        var stepKey = row.key + ':' + sIdx;
        var checked = Boolean(state.checkedSteps[stepKey]);
        html.push(
          '<button type="button" class="step-btn' +
            (checked ? ' is-checked' : '') +
            '" data-action="toggle-step" data-step-key="' +
            escapeHtml(stepKey) +
            '">'
        );
        html.push('<span class="step-num mono">' + (checked ? '✓' : sIdx + 1) + '</span>');
        html.push('<span>');
        if (st.target) {
          html.push('<span class="step-target mono">' + escapeHtml(st.target) + '</span>');
        }
        html.push(
          '<span class="step-text' +
            (checked ? ' is-checked' : '') +
            '">' +
            escapeHtml(st.instruction) +
            '</span>'
        );
        html.push('</span>');
        html.push('</button>');
      }
      html.push('</div>');
    }

    for (var j = 0; j < options.length; j++) {
      var opt = options[j];
      html.push(
        '<button type="button" class="q-opt-btn' +
          (opt.recommended ? ' is-rec' : '') +
          '" data-action="send-option" data-key="' +
          escapeHtml(row.key) +
          '" data-value="' +
          escapeHtml(opt.value) +
          '"' +
          disabledAttr +
          '>' +
          escapeHtml(opt.label) +
          (opt.recommended ? '<span class="q-rec-tag mono">おすすめ</span>' : '') +
          '</button>'
      );
    }

    html.push('<div class="q-reply-row">');
    html.push(
      '<input type="text" class="q-reply-input" data-draft-key="' +
        escapeHtml(row.key) +
        '" value="' +
        escapeHtml(draft) +
        '" placeholder="別の言葉で答える場合はここに入力"' +
        disabledAttr +
        ' />'
    );
    html.push(
      '<button type="button" class="q-send-btn" data-action="send-custom-reply" data-key="' +
        escapeHtml(row.key) +
        '"' +
        disabledAttr +
        '>' +
        (sending ? '送信中' : '送信') +
        '</button>'
    );
    if (sessionId) {
      var testingNow = Boolean(state.testingSession[sessionId]);
      html.push(
        '<button type="button" class="q-full-btn" data-action="run-autotest" data-session-id="' +
          escapeHtml(sessionId) +
          '"' +
          (testingNow || !state.runner.connected ? ' disabled="disabled"' : '') +
          '>' +
          (testingNow ? 'テスト中...' : '自動テスト') +
          '</button>'
      );
    }
    html.push(
      '<button type="button" class="q-full-btn" data-action="open-row-detail" data-key="' +
        escapeHtml(row.key) +
        '">会話全文</button>'
    );
    html.push(
      '<button type="button" class="q-dismiss-btn" data-action="dismiss-question" data-key="' +
        escapeHtml(row.key) +
        '">無視</button>'
    );
    html.push('</div>');
    html.push('</div>');
    return html.join('');
  }

  function renderBoard(force) {
    var root = document.getElementById('board-root');
    if (!root) return;
    // Do not disrupt keyboard focus inside board inputs during background ticks
    if (!force && isTextInputFocused(root)) {
      return;
    }

    if (!state.loaded) {
      root.innerHTML = '<div class="loading-box">読み込み中...</div>';
      return;
    }

    var data = buildBoardData();
    var html = [];
    var i;

    // 1. Inbox Questions (if any)
    for (i = 0; i < data.inbox.length; i++) {
      var iq = data.inbox[i];
      var iKey = 'inbox:' + iq.id;
      var iDraft = state.replyDrafts[iKey] || '';
      html.push('<div class="row-card is-question">');
      html.push('<div class="q-drawer" style="border-top:0;">');
      html.push(
        '<div class="q-drawer-label"><span class="q-badge-sm mono">?</span>' +
          escapeHtml(iq.subject || 'Orca からの質問') +
          '</div>'
      );
      html.push('<div class="q-summary" style="margin-top:8px;">' + renderMarkdown(iq.body || '') + '</div>');
      html.push('<div class="q-reply-row">');
      html.push(
        '<input type="text" class="q-reply-input" data-draft-key="' +
          escapeHtml(iKey) +
          '" value="' +
          escapeHtml(iDraft) +
          '" placeholder="回答を入力..." />'
      );
      html.push(
        '<button type="button" class="q-send-btn" data-action="reply-inbox" data-inbox-id="' +
          escapeHtml(iq.id) +
          '">返信</button>'
      );
      html.push(
        '<button type="button" class="q-dismiss-btn" data-action="dismiss-inbox" data-inbox-id="' +
          escapeHtml(iq.id) +
          '">無視</button>'
      );
      html.push('</div>');
      html.push('</div>');
      html.push('</div>');
    }

    // 1.5 Global Auto-Test Status Strip (always visible above the fold on iPad)
    var ts = data.testSummary;
    var barCls = 'autotest-bar';
    var barTitle = '';
    var barSub = '';
    if (!state.runner.connected) {
      barCls += ' is-off';
      barTitle = '自動テスト停止中（TUF01 ランナー未接続）';
      barSub = 'TUF01 側ランナーが接続されると確認なしで自動テストを再開します';
    } else if (ts.testing > 0) {
      barCls += ' is-running';
      barTitle = '自動テスト実行中: ' + ts.runningProject;
      barSub =
        truncate(ts.runningSummary, 56) +
        ' · 合格 ' +
        ts.passed +
        (ts.bug > 0 ? ' · バグ ' + ts.bug : '') +
        ' · 対象外 ' +
        ts.skipped;
    } else if (ts.bug > 0 || ts.error > 0) {
      barCls += ' is-bug';
      barTitle = '自動テストで不具合検出（バグ ' + ts.bug + '件' + (ts.error > 0 ? ' / エラー ' + ts.error + '件' : '') + '）';
      barSub =
        '合格 ' +
        ts.passed +
        ' · 対象外 ' +
        ts.skipped +
        (ts.latestProject ? ' · 最新: ' + ts.latestProject + ' ' + ts.latestTimeStr : '');
    } else {
      barCls += ' is-ready';
      barTitle = '自動テスト稼働中 · 合格 ' + ts.passed + '件';
      var parts = ['対象外 ' + ts.skipped + '件'];
      if (ts.untested > 0) parts.push('待機 ' + ts.untested + '件');
      if (ts.latestProject) {
        parts.push('最新: ' + ts.latestProject + ' 合格' + (ts.latestTimeStr ? ' (' + ts.latestTimeStr + ')' : ''));
      }
      barSub = parts.join(' · ');
    }
    html.push(
      '<button type="button" class="' +
        barCls +
        '" data-action="set-filter" data-filter="' +
        (state.filter === 'tests' ? 'all' : 'tests') +
        '">'
    );
    html.push('<span class="autotest-bar-main">');
    html.push(
      '<span class="autotest-bar-top"><span class="autotest-bar-dot"></span>' +
        escapeHtml(barTitle) +
        '</span>'
    );
    html.push('<div class="autotest-bar-sub">' + escapeHtml(barSub) + '</div>');
    html.push('</span>');
    html.push(
      '<span class="autotest-bar-cta">' +
        (state.filter === 'tests' ? 'ボードへ' : '状況を見る ▸') +
        '</span>'
    );
    html.push('</button>');

    // 1.6 Mem0 Autonomous Improvement & Auto-Selection Summary Strip
    var aut = state.autonomy || {};
    var dist = aut.distillation || {};
    var allProps = aut.proposals || [];
    var allDecs = aut.autoDecisions || [];
    var activePropCount = 0;
    var latestActiveProp = null;
    for (i = 0; i < allProps.length; i++) {
      if (allProps[i].status !== 'dismissed' && allProps[i].status !== 'applied') {
        activePropCount++;
        if (!latestActiveProp) latestActiveProp = allProps[i];
      }
    }
    if (activePropCount > 0 || dist.running || aut.generatingProposals || allDecs.length > 0) {
      var aBarCls = 'auto-bar' + (dist.running || aut.generatingProposals ? ' is-running' : '');
      var aTitle = dist.running
        ? 'Orca/Antigravity 対話を Mem0 に蒸留中 (' + (dist.processedCount || 0) + '件 · +' + (dist.memoriesAdded || 0) + '記憶)'
        : aut.generatingProposals
          ? 'Mem0 の記憶から改善案と自動選択を生成中...'
          : 'Mem0 自律改善案 ' + activePropCount + '件（選択肢 自動選択済）';
      var aSub = 'Mem0 記憶に基づく改善案と自動選択結果を確認できます';
      if (latestActiveProp) {
        var latestOpt = null;
        var lOpts = latestActiveProp.options || [];
        for (i = 0; i < lOpts.length; i++) {
          if (lOpts[i].id === latestActiveProp.selectedOptionId) {
            latestOpt = lOpts[i];
            break;
          }
        }
        aSub =
          '最新: [' +
          latestActiveProp.projectName +
          '] ' +
          latestActiveProp.title +
          (latestOpt ? ' → 自動選択: ' + latestOpt.label : '');
      } else if (allDecs.length > 0) {
        aSub = '自動選択ログ: [' + allDecs[0].projectName + '] ' + (allDecs[0].selectedLabel || allDecs[0].questionHeadline);
      }
      html.push(
        '<button type="button" class="' +
          aBarCls +
          '" data-action="set-filter" data-filter="' +
          (state.filter === 'improvements' ? 'all' : 'improvements') +
          '">'
      );
      html.push('<span class="autotest-bar-main">');
      html.push('<span class="autotest-bar-top">✦ ' + escapeHtml(aTitle) + '</span>');
      html.push('<div class="autotest-bar-sub">' + escapeHtml(aSub) + '</div>');
      html.push('</span>');
      html.push(
        '<span class="autotest-bar-cta">' +
          (state.filter === 'improvements' ? 'ボードへ' : '結果を見る ▸') +
          '</span>'
      );
      html.push('</button>');
    }

    // 2. Filter Bar
    html.push('<div class="filter-bar">');
    html.push('<div class="filter-pills">');
    var filters = [
      { id: 'all', label: 'すべて', count: data.counts.all },
      { id: 'question', label: '? 要対応', count: data.counts.question, alert: data.counts.question > 0 },
      { id: 'active', label: '進行中', count: data.counts.active },
      {
        id: 'tests',
        label: ts.bug > 0 ? 'テスト BUG' : 'テスト',
        count: ts.bug > 0 ? ts.bug : ts.total,
        isBug: ts.bug > 0,
        isTesting: ts.testing > 0
      },
      {
        id: 'improvements',
        label: '改善案',
        count: activePropCount,
        isTesting: activePropCount > 0 || Boolean(dist.running || aut.generatingProposals)
      },
      { id: 'done', label: 'Done', count: data.counts.done }
    ];
    for (i = 0; i < filters.length; i++) {
      var f = filters[i];
      var cls = 'filter-pill';
      if (state.filter === f.id) {
        cls += ' is-active';
      } else if (f.alert) {
        cls += ' is-alert';
      } else if (f.isBug) {
        cls += ' is-bug';
      } else if (f.isTesting) {
        cls += ' is-testing';
      }
      html.push(
        '<button type="button" class="' +
          cls +
          '" data-action="set-filter" data-filter="' +
          f.id +
          '">' +
          escapeHtml(f.label) +
          '<span class="filter-count mono">' +
          f.count +
          '</span></button>'
      );
    }
    html.push('</div>');
    html.push(
      '<button type="button" class="filter-pill" data-action="toggle-search">' +
        (state.searchOpen ? '検索を閉じる' : '検索') +
        '</button>'
    );
    html.push('</div>');

    if (state.searchOpen) {
      html.push('<div class="search-box">');
      html.push(
        '<input type="text" id="board-search-input" class="search-input" value="' +
          escapeHtml(state.search) +
          '" placeholder="メモやプロジェクト名で絞り込み..." />'
      );
      html.push('</div>');
    }

    // 3. Board Rows OR Autonomous Improvements View
    if (state.filter === 'improvements') {
      html.push(renderAutonomyViewHtml());
    } else if (data.rows.length === 0) {
      html.push(
        '<div class="empty-box">' +
          (state.filter === 'all' && !state.search
            ? '上の欄にアイデアを書くだけで、自動で仕様決定・プロジェクト作成・開発・テストまで進みます。'
            : '該当する項目はありません。') +
          '</div>'
      );
    } else {
      for (i = 0; i < data.rows.length; i++) {
        var row = data.rows[i];
        var isExpanded = state.expandedQuestionKey === row.key;
        var isTestsView = state.filter === 'tests';
        var cardCls = 'row-card';
        if (row.hasQuestion && !isTestsView) cardCls += ' is-question';
        else if (row.agent && row.agent.autoTest && row.agent.autoTest.status === 'bug_found') cardCls += ' is-question';
        else if (row.isFreshDone) cardCls += ' is-fresh-done';

        var title = row.task
          ? row.task.title || truncate(row.task.memo, 60)
          : row.agent
            ? row.agent.title || row.projectLabel || 'Orca セッション'
            : '項目';

        var humanAction = row.agent && row.agent.humanAction ? row.agent.humanAction : null;
        var rowAutoTest = row.agent && row.agent.autoTest ? row.agent.autoTest : null;
        var isDeviceAction = Boolean(
          row.hasQuestion && humanAction && humanAction.needsHumanAction && humanAction.kind === 'device_action'
        );
        var humanChipHtml = '';
        if (row.hasQuestion && humanAction && humanAction.needsHumanAction && !isTestsView) {
          var humanLabel =
            humanAction.kind === 'device_action'
              ? 'PC・操作'
              : humanAction.kind === 'approval'
                ? '承認待ち'
                : humanAction.kind === 'review'
                  ? '確認'
                  : '質問';
          humanChipHtml = '<span class="action-chip mono">' + escapeHtml(humanLabel) + '</span>';
        }
        var testChipHtml = row.agent ? renderAutoTestChipHtml(rowAutoTest, row.agent.state) : '';
        var testCmdChipHtml = '';
        if (rowAutoTest && rowAutoTest.commandSummary && rowAutoTest.commandSummary.length > 0) {
          testCmdChipHtml =
            '<span class="proj-tag mono">' + escapeHtml(rowAutoTest.commandSummary[0]) + '</span>';
        }
        var testTimeHtml =
          rowAutoTest && rowAutoTest.updatedAt
            ? '<span class="autotest-time mono">' + escapeHtml(formatTimeShort(rowAutoTest.updatedAt)) + '</span>'
            : '';

        var subText = '';
        if (isTestsView) {
          if (rowAutoTest) {
            subText = truncate(rowAutoTest.summary || rowAutoTest.judgmentReason || '', 110);
          } else if (row.agent && row.agent.state === 'working') {
            subText = 'Orca 作業中（返答が返ると確認なしで自動テストを実行します）';
          } else {
            subText = '自動テスト待機中（右のボタンから今すぐ実行できます）';
          }
        } else if (rowAutoTest && rowAutoTest.status === 'judging') {
          subText = '自動テスト構成を確認中...';
        } else if (rowAutoTest && rowAutoTest.status === 'running') {
          subText = rowAutoTest.summary || '自動テストを実行中...';
        } else if (rowAutoTest && rowAutoTest.status === 'bug_found') {
          subText = truncate(rowAutoTest.summary, 92);
        } else if (rowAutoTest && rowAutoTest.status === 'passed' && !row.hasQuestion) {
          subText = truncate(rowAutoTest.summary, 90);
        } else if (row.hasQuestion && humanAction && humanAction.needsHumanAction) {
          subText =
            humanAction.steps && humanAction.steps.length > 0
              ? humanAction.headline + '（手順 ' + humanAction.steps.length + '件）'
              : truncate(humanAction.headline + ' — ' + humanAction.summary, 92);
        } else if (row.hasQuestion && row.agent && row.agent.lastAssistantMessage) {
          subText = truncate(row.agent.lastAssistantMessage, 90);
        } else if (row.task) {
          if (row.task.lastError) {
            subText = truncate(row.task.lastError, 90);
          } else if (row.task.triageNote) {
            subText = truncate(row.task.triageNote, 90);
          } else if (row.task.memo && row.task.memo !== row.task.title) {
            subText = truncate(row.task.memo, 90);
          }
        } else if (row.agent && row.agent.lastAssistantMessage) {
          subText = truncate(row.agent.lastAssistantMessage, 90);
        }

        var iconCls = 'row-icon-btn mono';
        var iconText = '·';
        var pillCls = 'status-pill mono';
        var pillText = 'MEMO';

        if (isTestsView) {
          if (rowAutoTest && (rowAutoTest.status === 'bug_found' || rowAutoTest.status === 'error')) {
            iconCls += ' is-error';
            iconText = '!';
          } else if (rowAutoTest && rowAutoTest.status === 'passed') {
            iconCls += ' is-done';
            iconText = '✓';
          } else if (rowAutoTest && (rowAutoTest.status === 'running' || rowAutoTest.status === 'judging')) {
            iconCls += ' is-active';
            iconText = '…';
          } else {
            iconText = '–';
          }
        } else if (row.hasQuestion) {
          iconCls += ' is-question';
          iconText = isDeviceAction ? '⚡' : '?';
        } else if (row.isDone) {
          iconCls += ' is-done';
          iconText = '✓';
          pillCls += ' is-done';
          pillText = 'DONE';
        } else if (row.task && row.task.status === 'error') {
          iconCls += ' is-error';
          iconText = '!';
          pillCls += ' is-error';
          pillText = 'ERROR';
        } else if (row.isActive) {
          iconCls += ' is-active';
          iconText = '…';
          pillCls += ' is-active';
          if (rowAutoTest && rowAutoTest.status === 'judging') {
            pillText = 'TEST判定';
          } else if (rowAutoTest && rowAutoTest.status === 'running') {
            pillText = 'TESTING';
          } else if (row.task) {
            var code = STATUS_CODE[row.task.status] || 'RUN';
            pillText =
              row.task.currentIteration > 0
                ? code + ' ' + row.task.currentIteration + '/' + row.task.maxIterations
                : code;
          } else {
            pillText = 'RUN';
          }
        } else if (row.task) {
          pillText = STATUS_CODE[row.task.status] || 'MEMO';
        }

        html.push('<div class="' + cardCls + '">');
        html.push('<div class="row-main">');

        html.push(
          '<button type="button" class="' +
            iconCls +
            '" data-action="' +
            (row.hasQuestion && !isTestsView ? 'toggle-question' : 'open-row-detail') +
            '" data-key="' +
            escapeHtml(row.key) +
            '">' +
            iconText +
            '</button>'
        );

        html.push(
          '<button type="button" class="row-body-btn" data-action="open-row-detail" data-key="' +
            escapeHtml(row.key) +
            '">'
        );
        html.push('<div class="row-title">' + escapeHtml(title) + '</div>');
        if (row.projectLabel || humanChipHtml || testChipHtml || subText) {
          html.push('<div class="row-meta">');
          if (row.projectLabel) {
            html.push('<span class="proj-tag mono">' + escapeHtml(row.projectLabel) + '</span>');
          }
          if (humanChipHtml) {
            html.push(humanChipHtml);
          }
          if (testChipHtml) {
            html.push(testChipHtml);
          }
          if (testCmdChipHtml) {
            html.push(testCmdChipHtml);
          }
          if (testTimeHtml) {
            html.push(testTimeHtml);
          }
          if (subText) {
            html.push('<span>' + escapeHtml(subText) + '</span>');
          }
          html.push('</div>');
        }
        html.push('</button>');

        if (isTestsView && row.questionSessionId) {
          var rowTesting = Boolean(
            state.testingSession[row.questionSessionId] ||
              (rowAutoTest && (rowAutoTest.status === 'running' || rowAutoTest.status === 'judging'))
          );
          html.push(
            '<button type="button" class="row-retest-btn" data-action="run-autotest" data-session-id="' +
              escapeHtml(row.questionSessionId) +
              '"' +
              (rowTesting || !state.runner.connected ? ' disabled="disabled"' : '') +
              '>' +
              (rowTesting ? '実行中…' : rowAutoTest ? '再テスト' : 'テスト実行') +
              '</button>'
          );
        } else if (row.hasQuestion) {
          html.push('<div class="row-actions">');
          html.push(
            '<button type="button" class="row-action-btn" data-action="toggle-question" data-key="' +
              escapeHtml(row.key) +
              '">' +
              (isExpanded
                ? (isDeviceAction ? '⚡ 閉じる' : '? 閉じる')
                : (isDeviceAction ? '⚡ 操作を見る' : '? 答える')) +
              '</button>'
          );
          html.push(
            '<button type="button" class="row-dismiss-btn" data-action="dismiss-question" data-key="' +
              escapeHtml(row.key) +
              '">無視</button>'
          );
          html.push('</div>');
        } else {
          html.push('<span class="' + pillCls + '">' + escapeHtml(pillText) + '</span>');
        }

        html.push('</div>');

        if (row.hasQuestion && !isTestsView && isExpanded) {
          html.push(renderQuestionDrawerHtml(row));
        }
        html.push('</div>');
      }
    }

    // 4. Collapsible Idle Orca Projects
    if (data.idleProjects.length > 0) {
      html.push('<div class="idle-wrap">');
      html.push(
        '<button type="button" class="idle-toggle" data-action="toggle-idle">' +
          '<span>' +
          (state.showIdleProjects ? '▾ ' : '▸ ') +
          '待機中の Orca プロジェクト</span>' +
          '<span class="mono">' +
          data.idleProjects.length +
          '</span>' +
          '</button>'
      );
      if (state.showIdleProjects) {
        html.push('<div class="idle-list">');
        for (i = 0; i < data.idleProjects.length; i++) {
          var ip = data.idleProjects[i];
          var ipTest = pickProjectAutoTest(ip);
          html.push(
            '<button type="button" class="idle-item" data-action="open-project" data-repo-id="' +
              escapeHtml(ip.repoId) +
              '">'
          );
          html.push('<div>');
          html.push(
            '<div class="idle-name">' +
              escapeHtml(ip.name) +
              (ipTest ? ' ' + renderAutoTestChipHtml(ipTest, 'done') : '') +
              '</div>'
          );
          if (ip.description) {
            html.push('<div class="idle-desc">' + escapeHtml(truncate(ip.description, 88)) + '</div>');
          }
          html.push('</div>');
          html.push('<span class="mono" style="margin-left:10px;">›</span>');
          html.push('</button>');
        }
        html.push('</div>');
      }
      html.push('</div>');
    }

    var nextHtml = html.join('');
    if (nextHtml !== lastBoardHtml) {
      lastBoardHtml = nextHtml;
      root.innerHTML = nextHtml;
    }
  }

  // --- Render Autonomous Improvements & Auto-Selection View (ES5) ---
  function renderAutonomyViewHtml() {
    var aut = state.autonomy || {};
    var dist = aut.distillation || {};
    var props = aut.proposals || [];
    var decs = aut.autoDecisions || [];
    var html = [];
    var i, j;

    var onlyMajor = !state.settings || state.settings.proposeOnlyMajorIssues !== false;
    html.push('<div class="auto-panel-card">');
    html.push(
      '<div class="detail-label">Mem0 対話蒸留 · 自動改善案 ＆ 自動選択' +
        (onlyMajor ? ' <span class="auto-badge">重大バグ・不整合のみ</span>' : '') +
        '</div>'
    );
    html.push(
      '<div style="font-size:13px;margin-bottom:10px;">' +
        escapeHtml(
          dist.running
            ? 'Orca / Antigravity の対話を Mem0 に蒸留中... (' + (dist.processedCount || 0) + '件処理 · +' + (dist.memoriesAdded || 0) + '記憶)'
            : aut.generatingProposals
              ? (onlyMajor ? 'Mem0 と稼働プロジェクトから大きなバグ・不整合を確認中...' : 'Mem0 の記憶から改善案と自動選択を生成中...')
              : dist.lastRunAt
                ? '最終蒸留: スキャン ' + (dist.totalScanned || 0) + '件 · 新規記憶 ' + (dist.memoriesAdded || 0) + '件'
                : 'Orca / Antigravity の過去対話を Mem0 に蒸留し、大きなバグや不整合がある場合のみ対処案を生成します。'
        ) +
        '</div>'
    );
    if (aut.lastProposalNote && !aut.generatingProposals) {
      html.push(
        '<div style="font-size:12.5px;margin-bottom:10px;opacity:0.9;">✓ ' +
          escapeHtml(aut.lastProposalNote) +
          '</div>'
      );
    }
    if (dist.lastError || aut.lastProposalError) {
      html.push(
        '<div class="error-banner" style="margin-bottom:10px;">' +
          escapeHtml(dist.lastError || aut.lastProposalError) +
          '</div>'
      );
    }
    html.push('<div class="detail-actions">');
    html.push(
      '<button type="button" class="action-btn" data-action="autonomy-distill"' +
        (dist.running || !state.runner.connected ? ' disabled="disabled"' : '') +
        '>' +
        (dist.running ? '蒸留中…' : '対話を蒸留') +
        '</button>'
    );
    html.push(
      '<button type="button" class="action-btn is-primary" data-action="autonomy-propose"' +
        (aut.generatingProposals || dist.running ? ' disabled="disabled"' : '') +
        '>' +
        (aut.generatingProposals ? '確認中…' : (onlyMajor ? 'バグ・不整合を確認' : '改善案を生成')) +
        '</button>'
    );
    html.push('</div>');
    html.push('</div>');

    var visibleProps = [];
    for (i = 0; i < props.length; i++) {
      if (props[i].status !== 'dismissed') visibleProps.push(props[i]);
    }

    html.push('<div class="auto-section-title">自動生成された改善案と自動選択結果 (' + visibleProps.length + ') · 効果・優先度順</div>');
    if (visibleProps.length === 0) {
      html.push(
        '<div class="empty-box">' +
          escapeHtml(
            aut.lastProposalNote
              ? aut.lastProposalNote
              : onlyMajor
                ? '現在、対応が必要な大きなバグや不整合はありません（問題がなければ改善案は作成しません）。'
                : 'まだ改善案がありません。上の「対話を蒸留」または「改善案を生成」をタップしてください。'
          ) +
          '</div>'
      );
    } else {
      for (i = 0; i < visibleProps.length; i++) {
        var p = visibleProps[i];
        var pBusy = state.autonomyBusyId === p.id;
        var eff = p.effectiveness || null;
        var effLabel = '優先度: 低 · 未評価';
        var effCls = 'auto-badge';
        var isDemoted = false;
        if (eff && eff.grade !== 'unevaluated') {
          var scoreStr = typeof eff.score === 'number' ? ' (' + eff.score + '点)' : '';
          if (eff.grade === 'high' || eff.priorityTier === 'high') {
            effLabel = '優先度: 高 · 高効果' + scoreStr;
            effCls = 'auto-badge is-selected';
          } else if (eff.grade === 'medium' || eff.priorityTier === 'medium') {
            effLabel = '優先度: 標準 · 中効果' + scoreStr;
            effCls = 'auto-badge is-live';
          } else {
            effLabel = '自動降格 · 低効果' + scoreStr;
            effCls = 'auto-badge is-unsafe';
            isDemoted = true;
          }
        }
        var stLabel =
          p.status === 'applied'
            ? '反映済'
            : p.status === 'executing'
              ? 'Orca実行中'
              : p.status === 'failed'
                ? '実行エラー'
                : p.selectedOptionId
                  ? (p.selectedBy === 'user' ? '手動選択済' : 'AI自動選択済')
                  : '提案中';
        var stCls =
          p.status === 'executing'
            ? 'auto-badge is-live'
            : p.status === 'applied' || p.selectedOptionId
              ? 'auto-badge is-selected'
              : 'auto-badge';

        html.push('<div class="auto-panel-card"' + (isDemoted ? ' style="opacity:0.8;"' : '') + '>');
        html.push('<div>');
        html.push('<span class="auto-badge mono">' + escapeHtml(p.projectName) + '</span>');
        html.push('<span class="' + effCls + '">' + escapeHtml(effLabel) + '</span>');
        if (p.severity === 'critical' || p.severity === 'major') {
          html.push('<span class="auto-badge is-unsafe">' + (p.severity === 'critical' ? '致命的' : '重大') + '</span>');
        }
        html.push('<span class="' + stCls + '">' + escapeHtml(stLabel) + '</span>');
        if (typeof p.selectionConfidence === 'number') {
          html.push('<span class="auto-badge mono">確信度 ' + p.selectionConfidence + '%</span>');
        }
        html.push('</div>');
        html.push('<div style="font-size:15.5px;font-weight:700;margin-top:6px;">' + escapeHtml(p.title) + '</div>');
        html.push('<div style="font-size:13px;margin-top:4px;opacity:0.85;">' + escapeHtml(p.problem) + '</div>');
        if (p.issueEvidence) {
          html.push('<div style="font-size:12px;margin-top:4px;color:#b91c1c;">根拠: ' + escapeHtml(p.issueEvidence) + '</div>');
        }
        if (eff && eff.basis && eff.basis.length > 0) {
          html.push('<div class="auto-reason-box" style="margin-top:6px;">');
          html.push(
            '<strong>効果評価の根拠</strong>' +
              (typeof eff.executionSuccessRate === 'number' ? ' · 実行成功率 ' + eff.executionSuccessRate + '%' : '') +
              (typeof eff.observedPassRate === 'number' ? ' · 画面観測 ' + eff.observedPassRate + '%' : '')
          );
          for (j = 0; j < eff.basis.length; j++) {
            html.push('<div style="margin-top:2px;">・' + escapeHtml(eff.basis[j]) + '</div>');
          }
          html.push('</div>');
        }

        var basis = p.memoryBasis || [];
        if (basis.length > 0) {
          html.push('<div style="margin-top:6px;">');
          for (j = 0; j < basis.length; j++) {
            html.push('<span class="auto-basis-chip">Mem0: ' + escapeHtml(basis[j]) + '</span>');
          }
          html.push('</div>');
        }

        var opts = p.options || [];
        var chosenOpt = null;
        for (j = 0; j < opts.length; j++) {
          var opt = opts[j];
          var isChosen = opt.id === p.selectedOptionId;
          if (isChosen) chosenOpt = opt;
          html.push(
            '<button type="button" class="auto-opt-btn' +
              (isChosen ? ' is-chosen' : '') +
              '" data-action="proposal-select" data-proposal-id="' +
              escapeHtml(p.id) +
              '" data-option-id="' +
              escapeHtml(opt.id) +
              '"' +
              (pBusy || p.status === 'executing' ? ' disabled="disabled"' : '') +
              '>'
          );
          html.push(
            '<div class="auto-opt-head">' +
              (isChosen ? '✓ [自動選択] ' : '') +
              escapeHtml(opt.label) +
              '</div>'
          );
          html.push('<div class="auto-opt-sub">' + escapeHtml(opt.summary) + '</div>');
          html.push(
            '<div class="auto-opt-sub">+ ' +
              escapeHtml(opt.pros) +
              ' / - ' +
              escapeHtml(opt.cons) +
              '</div>'
          );
          html.push('</button>');
        }

        if (chosenOpt && p.selectionReason) {
          html.push('<div class="auto-reason-box">');
          html.push(
            '<div style="font-weight:700;">' +
              escapeHtml(
                p.selectedBy === 'user'
                  ? '選択中の案: ' + chosenOpt.label
                  : '自動選択結果: ' + chosenOpt.label
              ) +
              '</div>'
          );
          html.push('<div style="margin-top:3px;">' + escapeHtml(p.selectionReason) + '</div>');
          if (p.executionSummary) {
            html.push('<div style="margin-top:5px;font-weight:600;">実行状況: ' + escapeHtml(p.executionSummary) + '</div>');
          }
          html.push('</div>');
        }

        html.push('<div class="auto-actions-row">');
        if (p.status !== 'executing' && p.status !== 'applied') {
          html.push(
            '<button type="button" class="action-btn is-primary" data-action="proposal-execute" data-proposal-id="' +
              escapeHtml(p.id) +
              '"' +
              (pBusy ? ' disabled="disabled"' : '') +
              '>選択案を Orca で実行</button>'
          );
        }
        if (p.linkedTaskId) {
          html.push(
            '<button type="button" class="action-btn" data-action="open-task" data-task-id="' +
              escapeHtml(p.linkedTaskId) +
              '">実行タスクを見る</button>'
          );
        }
        if (p.status !== 'applied') {
          html.push(
            '<button type="button" class="action-btn" data-action="proposal-dismiss" data-proposal-id="' +
              escapeHtml(p.id) +
              '"' +
              (pBusy ? ' disabled="disabled"' : '') +
              '>見送る</button>'
          );
        }
        html.push('</div>');
        html.push('</div>');
      }
    }

    html.push('<div class="auto-section-title">Orca 質問の選択肢 自動選択ログ (' + decs.length + ')</div>');
    if (decs.length === 0) {
      html.push('<div class="auto-panel-card" style="font-size:13px;opacity:0.8;">Orca エージェントから質問が届くと、Mem0 の記憶に基づいて自動で最適解を選び、結果がここに記録されます。</div>');
    } else {
      for (i = 0; i < decs.length; i++) {
        var dec = decs[i];
        var dCls =
          dec.status === 'auto_sent' || dec.status === 'completed_no_action'
            ? 'auto-badge is-selected'
            : dec.status === 'skipped_unsafe'
              ? 'auto-badge is-warn'
              : 'auto-badge is-live';
        var dLabel =
          dec.status === 'completed_no_action'
            ? '完了判断 · 何もしない'
            : dec.status === 'auto_sent'
              ? '自動選択 · Orca送信済'
              : dec.status === 'skipped_unsafe'
                ? '手動操作が必要（保留）'
                : dec.status === 'failed'
                  ? '送信エラー'
                  : 'Mem0 自動選択候補';
        html.push('<div class="auto-panel-card">');
        html.push('<div>');
        html.push('<span class="auto-badge mono">' + escapeHtml(dec.projectName) + '</span>');
        html.push('<span class="' + dCls + '">' + escapeHtml(dLabel) + '</span>');
        html.push('<span class="auto-badge mono">確信度 ' + (dec.confidence || 0) + '%</span>');
        html.push('</div>');
        html.push('<div style="font-size:14px;font-weight:700;margin-top:6px;">' + escapeHtml(dec.questionHeadline) + '</div>');
        html.push('<div style="font-size:12.5px;margin-top:2px;opacity:0.85;">' + escapeHtml(dec.questionSummary) + '</div>');
        if (dec.selectedLabel) {
          html.push('<div class="auto-reason-box">');
          html.push('<div style="font-weight:700;">選択された案: ' + escapeHtml(dec.selectedLabel) + '</div>');
          html.push('<div style="margin-top:2px;">' + escapeHtml(dec.reason) + '</div>');
          html.push('</div>');
        }
        if (dec.status === 'suggested' && state.runner.connected) {
          html.push('<div class="auto-actions-row">');
          html.push(
            '<button type="button" class="action-btn is-primary" data-action="autodecision-send" data-session-id="' +
              escapeHtml(dec.sessionId) +
              '">この選択で Orca へ送信</button>'
          );
          html.push('</div>');
        }
        html.push('</div>');
      }
    }

    return html.join('');
  }

  // --- Render Detail Modal ---
  function renderModal(force) {
    var backdrop = document.getElementById('modal-backdrop');
    var panel = document.getElementById('modal-panel');
    if (!backdrop || !panel) return;

    if (!state.modal) {
      backdrop.style.display = 'none';
      if (lastModalHtml !== '') {
        lastModalHtml = '';
        panel.innerHTML = '';
      }
      return;
    }

    if (!force && isTextInputFocused(panel)) {
      return;
    }

    backdrop.style.display = 'block';
    var html = [];
    var i;

    if (state.modal.kind === 'task') {
      var detail = state.taskDetail;
      var task = detail || findTaskById(state.modal.taskId);
      if (!task) {
        panel.innerHTML =
          '<div class="modal-head"><h2 class="modal-title">タスク</h2><button type="button" class="modal-close" data-action="close-modal">✕</button></div><div class="modal-body">読み込み中...</div>';
        return;
      }
      var isRunning = Boolean(ACTIVE_STATUSES[task.status]);

      html.push('<div class="modal-head">');
      html.push('<h2 class="modal-title">' + escapeHtml(task.title || truncate(task.memo, 50)) + '</h2>');
      html.push('<button type="button" class="modal-close" data-action="close-modal">✕</button>');
      html.push('</div>');

      html.push('<div class="modal-body">');

      html.push('<div class="detail-actions">');
      if (!isRunning) {
        html.push(
          '<button type="button" class="action-btn is-primary" data-action="task-start" data-task-id="' +
            escapeHtml(task.id) +
            '">今すぐ実行</button>'
        );
      } else {
        html.push(
          '<button type="button" class="action-btn" data-action="task-cancel" data-task-id="' +
            escapeHtml(task.id) +
            '">停止</button>'
        );
      }
      if (task.status !== 'done') {
        html.push(
          '<button type="button" class="action-btn" data-action="task-done" data-task-id="' +
            escapeHtml(task.id) +
            '">Doneにする</button>'
        );
      }
      if (task.orcaSessionId) {
        html.push(
          '<button type="button" class="action-btn" data-action="open-session" data-session-id="' +
            escapeHtml(task.orcaSessionId) +
            '" data-project-name="' +
            escapeHtml(task.targetOrcaRepoName || task.projectSlug || 'Orca') +
            '">Orca会話を開く</button>'
        );
      }
      html.push(
        '<button type="button" class="action-btn is-danger" data-action="task-delete" data-task-id="' +
          escapeHtml(task.id) +
          '">削除</button>'
      );
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">元のメモ</div>');
      html.push('<pre class="detail-pre">' + escapeHtml(task.memo) + '</pre>');
      html.push('</div>');

      if (task.lastError) {
        html.push('<div class="detail-section">');
        html.push('<div class="detail-label">ステータス / メッセージ</div>');
        html.push('<pre class="detail-pre">' + escapeHtml(task.lastError) + '</pre>');
        html.push('</div>');
      }

      if (task.specMarkdown) {
        html.push('<div class="detail-section">');
        html.push('<div class="detail-label">仕様書 (SPEC)</div>');
        html.push('<div class="detail-md">' + renderMarkdown(task.specMarkdown) + '</div>');
        html.push('</div>');
      }

      // Additional spec feedback
      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">追加の要望・仕様フィードバック</div>');
      html.push('<div class="q-reply-row">');
      html.push(
        '<input type="text" class="q-reply-input" id="modal-feedback-input" value="' +
          escapeHtml(state.modalFeedbackDraft) +
          '" placeholder="例: 完了ボタンをもっと大きくして" />'
      );
      html.push(
        '<button type="button" class="q-send-btn" data-action="task-feedback" data-task-id="' +
          escapeHtml(task.id) +
          '">送る</button>'
      );
      html.push('</div>');
      html.push('</div>');

      if (detail && detail.events && detail.events.length > 0) {
        html.push('<div class="detail-section">');
        html.push('<div class="detail-label">最近のイベント</div>');
        var evs = detail.events.slice(-12).reverse();
        for (i = 0; i < evs.length; i++) {
          html.push(
            '<div class="chat-item"><div class="chat-role mono">' +
              escapeHtml(evs[i].phase || 'event') +
              '</div>' +
              escapeHtml(evs[i].message) +
              '</div>'
          );
        }
        html.push('</div>');
      }

      html.push('</div>');
    } else if (state.modal.kind === 'session') {
      var sid = state.modal.sessionId;
      var pname = state.modal.projectName || 'Orca';
      var tr = state.transcriptCache[sid];
      var loadingTr = Boolean(state.transcriptLoading[sid]);

      html.push('<div class="modal-head">');
      html.push('<h2 class="modal-title">' + escapeHtml(pname) + ' · 会話</h2>');
      html.push('<button type="button" class="modal-close" data-action="close-modal">✕</button>');
      html.push('</div>');

      html.push('<div class="modal-body">');

      var modalAgentHit = getOrcaAgentMap()[sid];
      var modalAutoTest =
        (tr && tr.autoTest) || (modalAgentHit && modalAgentHit.agent && modalAgentHit.agent.autoTest) || null;
      var modalTesting = Boolean(state.testingSession[sid]);
      html.push('<div class="detail-actions">');
      html.push(
        '<button type="button" class="action-btn" data-action="run-autotest" data-session-id="' +
          escapeHtml(sid) +
          '"' +
          (modalTesting || !state.runner.connected ? ' disabled="disabled"' : '') +
          '>' +
          (modalTesting ? '自動テスト判定・実行中...' : '自動テスト判定・実行') +
          '</button>'
      );
      html.push('</div>');
      html.push(renderAutoTestBoxHtml(modalAutoTest));

      var modalCmds =
        (tr && tr.commands && tr.commands.length > 0 && tr.commands) ||
        (tr && tr.humanAction && tr.humanAction.commands && tr.humanAction.commands.length > 0 && tr.humanAction.commands) ||
        (modalAgentHit && modalAgentHit.agent && modalAgentHit.agent.commands) ||
        [];
      if (modalCmds.length > 0) {
        html.push(renderCommandsBoxHtml(sid, modalCmds));
      }

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">返信・追加指示を送る</div>');
      html.push('<div class="q-reply-row">');
      html.push(
        '<input type="text" class="q-reply-input" id="modal-reply-input" value="' +
          escapeHtml(state.modalReplyDraft) +
          '" placeholder="Orcaエージェントに返信..." />'
      );
      html.push(
        '<button type="button" class="q-send-btn" data-action="modal-send-reply" data-session-id="' +
          escapeHtml(sid) +
          '">送信</button>'
      );
      html.push('</div>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push(
        '<div class="detail-label">会話履歴' + (loadingTr ? '（読込中...）' : '') + '</div>'
      );
      if (tr && tr.entries && tr.entries.length > 0) {
        var sessionDecs = (state.autonomy && state.autonomy.autoDecisions) || [];
        for (i = 0; i < tr.entries.length; i++) {
          var ent = tr.entries[i];
          if (ent.kind !== 'message' || !ent.text) continue;
          var isUser = ent.role === 'user';
          var matchedDec = null;
          if (isUser) {
            for (var di = 0; di < sessionDecs.length; di++) {
              var dec = sessionDecs[di];
              if (
                dec &&
                dec.sessionId === sid &&
                dec.sentToOrca &&
                dec.selectedValue &&
                ent.text.indexOf(dec.selectedValue.replace(/^\s+|\s+$/g, '')) !== -1
              ) {
                matchedDec = dec;
                break;
              }
            }
          }
          if (isUser && matchedDec) {
            var popKey = sid + ':' + i;
            var popOpen = state.openAutoPopoverKey === popKey;
            var popUp = i >= tr.entries.length - 2 && tr.entries.length > 1;
            html.push('<div class="chat-row is-user">');
            html.push(
              '<div class="auto-pill-wrap' + (popOpen ? ' is-open' : '') + '">'
            );
            html.push(
              '<button type="button" class="auto-pill-btn' +
                (popOpen ? ' is-active' : '') +
                '" data-action="toggle-auto-popover" data-auto-key="' +
                escapeHtml(popKey) +
                '">AUTO</button>'
            );
            html.push('<div class="auto-popover' + (popUp ? ' is-up' : '') + '">');
            html.push('<div class="auto-popover-head">');
            html.push('<span class="auto-popover-tag">AUTO</span>');
            html.push(
              '<span class="auto-popover-conf">信頼度 ' +
                escapeHtml(String(matchedDec.confidence || 0)) +
                '%</span>'
            );
            html.push('</div>');
            if (matchedDec.selectedLabel) {
              html.push(
                '<div class="auto-popover-choice">選択: ' +
                  escapeHtml(matchedDec.selectedLabel) +
                  '</div>'
              );
            }
            html.push(
              '<div class="auto-popover-reason">' +
                escapeHtml(matchedDec.reason || '') +
                '</div>'
            );
            if (matchedDec.memoryBasis && matchedDec.memoryBasis.length > 0) {
              html.push('<div class="auto-popover-mems-title">根拠になった Mem0 記憶</div>');
              for (var mi = 0; mi < matchedDec.memoryBasis.length; mi++) {
                html.push(
                  '<div class="auto-popover-mem">' +
                    escapeHtml(matchedDec.memoryBasis[mi]) +
                    '</div>'
                );
              }
            }
            html.push('</div>');
            html.push('</div>');
            html.push('<div class="chat-item is-user chat-item-flex">');
            html.push('<div class="chat-role">あなた</div>');
            html.push(renderMarkdown(ent.text));
            html.push('</div>');
            html.push('</div>');
          } else {
            html.push('<div class="chat-item' + (isUser ? ' is-user' : '') + '">');
            html.push('<div class="chat-role">' + (isUser ? 'あなた' : 'Orca') + '</div>');
            html.push(renderMarkdown(ent.text));
            html.push('</div>');
          }
        }
      } else if (!loadingTr) {
        html.push('<div class="empty-box">表示できる会話メッセージがありません。</div>');
      }
      html.push('</div>');
      html.push('</div>');
    } else if (state.modal.kind === 'project') {
      var proj = findProjectById(state.modal.repoId);
      html.push('<div class="modal-head">');
      html.push('<h2 class="modal-title">' + escapeHtml(proj ? proj.name : 'プロジェクト') + '</h2>');
      html.push('<button type="button" class="modal-close" data-action="close-modal">✕</button>');
      html.push('</div>');

      html.push('<div class="modal-body">');
      if (proj) {
        if (proj.description) {
          html.push('<div class="detail-section">');
          html.push('<div class="detail-label">概要</div>');
          html.push('<div class="detail-md">' + renderMarkdown(proj.description) + '</div>');
          html.push('</div>');
        }

        // Sessions in this project
        var wts = proj.worktrees || [];
        var firstWtId = wts.length > 0 ? wts[0].worktreeId : null;
        var hasSessions = false;
        html.push('<div class="detail-section">');
        html.push('<div class="detail-label">セッション</div>');
        for (i = 0; i < wts.length; i++) {
          var ags = wts[i].agents || [];
          for (var j = 0; j < ags.length; j++) {
            hasSessions = true;
            var ag = ags[j];
            html.push(
              '<button type="button" class="q-opt-btn" data-action="open-session" data-session-id="' +
                escapeHtml(ag.orcaSessionId) +
                '" data-project-name="' +
                escapeHtml(proj.name) +
                '">' +
                escapeHtml(ag.title || ag.orcaSessionId) +
                '<span class="q-rec-tag mono">' +
                escapeHtml(ag.state || '') +
                '</span></button>'
            );
          }
        }
        if (!hasSessions) {
          html.push('<div class="detail-label">まだセッションがありません</div>');
        }
        html.push('</div>');

        if (firstWtId) {
          html.push('<div class="detail-section">');
          html.push('<div class="detail-label">このプロジェクトに新しい指示を送る</div>');
          html.push('<div class="q-reply-row">');
          html.push(
            '<input type="text" class="q-reply-input" id="modal-launch-input" value="' +
              escapeHtml(state.modalLaunchDraft) +
              '" placeholder="やりたいこと・修正内容..." />'
          );
          html.push(
            '<button type="button" class="q-send-btn" data-action="launch-session" data-worktree-id="' +
              escapeHtml(firstWtId) +
              '">送信</button>'
          );
          html.push('</div>');
          html.push('</div>');
        }
      }
      html.push('</div>');
    } else if (state.modal.kind === 'settings') {
      var sd = state.settingsDraft || state.settings || {};
      var agents = (state.runner && state.runner.installedAgents && state.runner.installedAgents.length > 0)
        ? state.runner.installedAgents
        : [
            { id: 'antigravity', label: 'Antigravity' },
            { id: 'claude', label: 'Claude' },
            { id: 'codex', label: 'Codex' }
          ];

      html.push('<div class="modal-head">');
      html.push('<h2 class="modal-title">設定（ローカル LLM · プロジェクト）</h2>');
      html.push('<button type="button" class="modal-close" data-action="close-modal">✕</button>');
      html.push('</div>');

      html.push('<div class="modal-body">');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">ローカル LLM 接続先</div>');

      html.push('<div class="detail-actions">');
      html.push(
        '<button type="button" class="action-btn" data-action="settings-preset" data-url="http://127.0.0.1:8083/v1" data-node="server" data-model="inkling-2-mini">ninfer-inkling (intel:8083)</button>'
      );
      html.push(
        '<button type="button" class="action-btn" data-action="settings-preset" data-url="http://127.0.0.1:1234/v1" data-node="runner" data-model="">LM Studio (TUF01:1234)</button>'
      );
      html.push(
        '<button type="button" class="action-btn" data-action="settings-preset" data-url="http://127.0.0.1:11434/v1" data-node="runner" data-model="">Ollama (TUF01:11434)</button>'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-llm-node">実行ノード</label>');
      html.push('<select id="set-llm-node" class="form-select" data-set-field="llmExecutionNode">');
      html.push(
        '<option value="runner"' +
          (sd.llmExecutionNode !== 'server' ? ' selected="selected"' : '') +
          '>TUF01 (Windows PC 側)</option>'
      );
      html.push(
        '<option value="server"' +
          (sd.llmExecutionNode === 'server' ? ' selected="selected"' : '') +
          '>intel-server-LZ (サーバー側)</option>'
      );
      html.push('</select>');
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-llm-url">Base URL (OpenAI互換)</label>');
      html.push(
        '<input type="text" id="set-llm-url" class="form-input mono" data-set-field="llmBaseUrl" value="' +
          escapeHtml(sd.llmBaseUrl || 'http://127.0.0.1:1234/v1') +
          '" placeholder="http://127.0.0.1:1234/v1" />'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-llm-key">API Key / トークン（LM Studio 認証ON時は必須）</label>');
      html.push(
        '<input type="text" id="set-llm-key" class="form-input mono" data-set-field="llmApiKey" value="' +
          escapeHtml(sd.llmApiKey || '') +
          '" placeholder="空欄または lm-studio トークンを入力" />'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-llm-model">モデル名（空欄なら自動選択）</label>');
      html.push(
        '<input type="text" id="set-llm-model" class="form-input mono" data-set-field="llmModel" value="' +
          escapeHtml(sd.llmModel || '') +
          '" placeholder="例: qwen3-8b（空欄で自動）" />'
      );
      html.push('<div class="detail-actions" style="margin-top:8px;margin-bottom:0;">');
      html.push(
        '<button type="button" class="action-btn" data-action="settings-fetch-models"' +
          (state.settingsLoadingModels ? ' disabled="disabled"' : '') +
          '>' +
          (state.settingsLoadingModels ? 'モデル取得中...' : 'モデル一覧を取得') +
          '</button>'
      );
      html.push(
        '<button type="button" class="action-btn" data-action="settings-test-llm"' +
          (state.settingsTesting ? ' disabled="disabled"' : '') +
          '>' +
          (state.settingsTesting ? 'テスト中...' : '接続テスト') +
          '</button>'
      );
      html.push('</div>');

      if (state.settingsModels && state.settingsModels.length > 0) {
        html.push('<div class="model-chips">');
        for (i = 0; i < state.settingsModels.length; i++) {
          var mid = state.settingsModels[i].id;
          html.push(
            '<button type="button" class="model-chip mono" data-action="settings-pick-model" data-model="' +
              escapeHtml(mid) +
              '">' +
              escapeHtml(mid) +
              '</button>'
          );
        }
        html.push('</div>');
      }

      if (state.settingsTestResult) {
        var trRes = state.settingsTestResult;
        html.push('<div class="test-result' + (trRes.ok ? '' : ' is-error') + '">');
        if (trRes.ok) {
          html.push(
            '接続OK · モデル: ' +
              escapeHtml(trRes.model || '') +
              ' (' +
              escapeHtml(trRes.latencyMs || 0) +
              'ms)'
          );
        } else {
          html.push('接続失敗: ' + escapeHtml(trRes.error || 'エラー'));
        }
        html.push('</div>');
      }
      html.push('</div>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">Mem0 長期メモリ</div>');

      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="mem0Enabled"' +
          (sd.mem0Enabled !== false ? ' checked="checked"' : '') +
          ' />ローカルLLMで Mem0 の記憶（自動学習・参照）を使う'
      );
      html.push('</label>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-mem0-url">Mem0 エンドポイント URL</label>');
      html.push(
        '<input type="text" id="set-mem0-url" class="form-input mono" data-set-field="mem0BaseUrl" value="' +
          escapeHtml(sd.mem0BaseUrl || 'http://127.0.0.1:3771') +
          '" placeholder="http://127.0.0.1:3771" />'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-mem0-uid">User ID</label>');
      html.push(
        '<input type="text" id="set-mem0-uid" class="form-input mono" data-set-field="mem0UserId" value="' +
          escapeHtml(sd.mem0UserId || 'default') +
          '" placeholder="default" />'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-mem0-key">Mem0 API Key（セルフホスト時は空欄）</label>');
      html.push(
        '<input type="text" id="set-mem0-key" class="form-input mono" data-set-field="mem0ApiKey" value="' +
          escapeHtml(sd.mem0ApiKey || '') +
          '" placeholder="セルフホスト時は不要" />'
      );
      html.push('</div>');

      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="autoDistillEnabled"' +
          (sd.autoDistillEnabled !== false ? ' checked="checked"' : '') +
          ' />Orca / Antigravity 対話を定期的に Mem0 へ自動蒸留する'
      );
      html.push('</label>');
      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="autoProposeEnabled"' +
          (sd.autoProposeEnabled !== false ? ' checked="checked"' : '') +
          ' />Mem0 の記憶から改善案を自動で生成する'
      );
      html.push('</label>');
      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="proposeOnlyMajorIssues"' +
          (sd.proposeOnlyMajorIssues !== false ? ' checked="checked"' : '') +
          ' />大きなバグや不整合がある場合のみ提案する（問題がなければ何もしない）'
      );
      html.push('</label>');
      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="autoSelectOptionsEnabled"' +
          (sd.autoSelectOptionsEnabled !== false ? ' checked="checked"' : '') +
          ' />改善案・Orca質問の選択肢を Mem0 で自動選択する'
      );
      html.push('</label>');
      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="stopWhenCompleted"' +
          (sd.stopWhenCompleted !== false ? ' checked="checked"' : '') +
          ' />完了と判断したらそれ以上なにもしない'
      );
      html.push('</label>');
      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="autoExecuteProposalsEnabled"' +
          (sd.autoExecuteProposalsEnabled ? ' checked="checked"' : '') +
          ' />自動選択した改善案をそのまま Orca へ自動投入する'
      );
      html.push('</label>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">プロジェクト・Orca 設定</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-proj-root">新規プロジェクト保存先</label>');
      html.push(
        '<input type="text" id="set-proj-root" class="form-input mono" data-set-field="projectsRootDir" value="' +
          escapeHtml(sd.projectsRootDir || 'D:\\AI\\Projects') +
          '" />'
      );
      html.push('</div>');

      html.push('<div class="form-group">');
      html.push('<label class="form-label" for="set-agent">デフォルト Orca エージェント</label>');
      html.push('<select id="set-agent" class="form-select" data-set-field="defaultAgent">');
      for (i = 0; i < agents.length; i++) {
        var agOpt = agents[i];
        html.push(
          '<option value="' +
            escapeHtml(agOpt.id) +
            '"' +
            (sd.defaultAgent === agOpt.id ? ' selected="selected"' : '') +
            '>' +
            escapeHtml(agOpt.label || agOpt.id) +
            '</option>'
        );
      }
      html.push('</select>');
      html.push('</div>');

      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="autoStartLmStudio"' +
          (sd.autoStartLmStudio ? ' checked="checked"' : '') +
          ' />LM Studio サーバーを自動起動する'
      );
      html.push('</label>');

      html.push('<label class="form-check-row">');
      html.push(
        '<input type="checkbox" data-set-check="githubAutoCreate"' +
          (sd.githubAutoCreate ? ' checked="checked"' : '') +
          ' />新規作成時に GitHub プライベートリポジトリも自動作成'
      );
      html.push('</label>');
      html.push('</div>');

      html.push('<div class="detail-actions">');
      html.push(
        '<button type="button" class="action-btn is-primary" data-action="settings-save"' +
          (state.settingsSaving ? ' disabled="disabled"' : '') +
          '>' +
          (state.settingsSaving ? '保存中...' : '設定を保存') +
          '</button>'
      );
      html.push('<button type="button" class="action-btn" data-action="close-modal">閉じる</button>');
      html.push('</div>');

      html.push('</div>');
    } else if (state.modal.kind === 'memory') {
      var mh = state.mem0Health;
      var mems = state.mem0Memories || [];
      var mProjs = (state.orcaOverview && state.orcaOverview.projects) || [];

      html.push('<div class="modal-head">');
      html.push('<h2 class="modal-title">Mem0 メモリ</h2>');
      html.push('<button type="button" class="modal-close" data-action="close-modal">✕</button>');
      html.push('</div>');

      html.push('<div class="modal-body">');

      html.push(
        '<div class="autotest-box' + (mh && mh.ok ? ' is-pass' : ' is-bug') + '" style="margin-top:0;">'
      );
      html.push(
        '<div class="autotest-head">' +
          (mh && mh.ok
            ? 'Mem0 稼働中 (' + escapeHtml(mh.provider || 'mem0-oss') + ') · ' + escapeHtml(mh.totalMemories || 0) + '件'
            : mh && mh.enabled === false
              ? 'Mem0 メモリはオフです'
              : 'Mem0 接続確認中 / 未接続') +
          '</div>'
      );
      html.push(
        '<div class="mono" style="font-size:11px;">' +
          (mh && mh.ok
            ? 'Embed: ' + escapeHtml(mh.embedderModel || '') + ' · LLM: ' + escapeHtml(mh.llmModel || '')
            : escapeHtml((mh && mh.error) || '')) +
          '</div>'
      );
      var memDist = (state.autonomy && state.autonomy.distillation) || {};
      html.push('<div class="detail-actions" style="margin-top:8px;">');
      html.push(
        '<button type="button" class="action-btn is-primary" data-action="autonomy-distill"' +
          (memDist.running || !(mh && mh.ok) || !state.runner.connected ? ' disabled="disabled"' : '') +
          '>' +
          (memDist.running ? '過去対話を蒸留中…' : 'Orca / Antigravity 対話を蒸留') +
          '</button>'
      );
      html.push('</div>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">新しい記憶を追加</div>');
      html.push('<div class="form-group">');
      html.push(
        '<input type="text" id="mem0-new-input" class="form-input" value="' +
          escapeHtml(state.mem0NewText || '') +
          '" placeholder="例: iPad mini 1st gen (iOS 9) でも表示できるUIにして" />'
      );
      html.push('</div>');
      html.push('<div class="detail-actions">');
      html.push('<select id="mem0-proj-select" class="form-select" style="width:auto;max-width:55%;">');
      html.push('<option value="">全プロジェクト共通</option>');
      for (i = 0; i < mProjs.length; i++) {
        if (mProjs[i].name === '~') continue;
        html.push(
          '<option value="' +
            escapeHtml(mProjs[i].name) +
            '"' +
            (state.mem0NewProject === mProjs[i].name ? ' selected="selected"' : '') +
            '>' +
            escapeHtml(mProjs[i].name) +
            '</option>'
        );
      }
      html.push('</select>');
      html.push(
        '<button type="button" class="action-btn is-primary" data-action="mem0-add"' +
          (state.mem0Adding || !(mh && mh.ok) ? ' disabled="disabled"' : '') +
          '>' +
          (state.mem0Adding ? '保存中...' : '記憶する') +
          '</button>'
      );
      html.push('</div>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push('<div class="detail-label">意味検索</div>');
      html.push('<div class="q-reply-row">');
      html.push(
        '<input type="text" id="mem0-search-input" class="q-reply-input" value="' +
          escapeHtml(state.mem0Query || '') +
          '" placeholder="関連する記憶を検索..." />'
      );
      html.push(
        '<button type="button" class="q-send-btn" data-action="mem0-search">検索</button>'
      );
      html.push('</div>');
      html.push('</div>');

      html.push('<div class="detail-section">');
      html.push(
        '<div class="detail-label">' +
          (trimStr(state.mem0Query) ? '検索結果' : '保存済みの記憶') +
          ' (' +
          mems.length +
          '件)' +
          (state.mem0Loading ? ' 読込中...' : '') +
          '</div>'
      );
      if (mems.length === 0 && !state.mem0Loading) {
        html.push(
          '<div class="empty-box">記憶がありません。メモの追加や質問への回答、上の入力欄から自動で蓄積されます。</div>'
        );
      } else {
        for (i = 0; i < mems.length; i++) {
          var mi = mems[i];
          var mProj = mi.metadata && mi.metadata.project ? mi.metadata.project : '';
          html.push('<div class="mem-item">');
          html.push('<div style="min-width:0;-webkit-flex:1;flex:1;">');
          html.push('<div class="mem-text">' + escapeHtml(mi.memory || '') + '</div>');
          html.push('<div class="mem-meta mono">');
          if (mProj) {
            html.push('<span class="proj-tag">' + escapeHtml(mProj) + '</span>');
          }
          if (typeof mi.score === 'number') {
            html.push('関連度 ' + Math.round(mi.score * 100) + '% ');
          }
          if (mi.updatedAt) {
            html.push(escapeHtml(formatTimeShort(mi.updatedAt)));
          }
          html.push('</div>');
          html.push('</div>');
          if (mi.id) {
            html.push(
              '<button type="button" class="mem-del-btn" data-action="mem0-delete" data-mem-id="' +
                escapeHtml(mi.id) +
                '">削除</button>'
            );
          }
          html.push('</div>');
        }
      }
      html.push('</div>');
      html.push('</div>');
    }

    var nextModalHtml = html.join('');
    if (nextModalHtml !== lastModalHtml) {
      lastModalHtml = nextModalHtml;
      panel.innerHTML = nextModalHtml;
    }
  }

  function findTaskById(id) {
    for (var i = 0; i < state.tasks.length; i++) {
      if (state.tasks[i].id === id) return state.tasks[i];
    }
    return null;
  }

  function renderAll(force) {
    renderHeader();
    renderBoard(force);
    renderModal(force);
  }

  function loadMem0Health() {
    apiRequest('GET', '/api/memories/health', null, function (err, data) {
      if (!err && data && data.health) {
        state.mem0Health = data.health;
        var badge = document.getElementById('mem0-count');
        if (badge) {
          badge.innerHTML = data.health.ok ? String(data.health.totalMemories || 0) : '';
        }
      }
    });
  }

  function loadMem0Memories(query) {
    state.mem0Loading = true;
    renderModal(true);
    var url = '/api/memories?limit=80';
    if (query && trimStr(query)) {
      url += '&q=' + encodeURIComponent(trimStr(query));
    }
    apiRequest('GET', url, null, function (err, data) {
      state.mem0Loading = false;
      if (err) {
        showToast(err.message, true);
      } else if (data) {
        state.mem0Health = data.health || state.mem0Health;
        state.mem0Memories = data.memories || [];
        var badge = document.getElementById('mem0-count');
        if (badge && state.mem0Health) {
          badge.innerHTML = state.mem0Health.ok ? String(state.mem0Health.totalMemories || 0) : '';
        }
      }
      renderModal(true);
    });
  }

  // --- API Actions ---
  function loadBootstrap(forceRender) {
    apiRequest('GET', '/api/bootstrap', null, function (err, data) {
      if (err || !data) {
        if (!state.loaded) {
          showToast('読み込みに失敗しました: ' + (err ? err.message : ''), true);
        }
        return;
      }
      state.loaded = true;
      if (data.tasks) state.tasks = data.tasks;
      if (data.runner) state.runner = data.runner;
      if (data.settings) state.settings = data.settings;
      if (data.orcaOverview) state.orcaOverview = data.orcaOverview;
      if (data.autonomy) state.autonomy = data.autonomy;
      renderAll(Boolean(forceRender));
    });
  }

  function loadTranscript(sessionId, limit) {
    if (!sessionId || !state.runner.connected) return;
    state.transcriptLoading[sessionId] = true;
    renderBoard(false);
    renderModal(false);
    apiRequest(
      'GET',
      '/api/orca/sessions/' + encodeURIComponent(sessionId) + '?limit=' + (limit || 20),
      null,
      function (err, data) {
        state.transcriptLoading[sessionId] = false;
        if (!err && data && data.transcript) {
          state.transcriptCache[sessionId] = data.transcript;
        }
        renderBoard(false);
        renderModal(false);
      }
    );
  }

  function loadTaskDetail(taskId) {
    state.taskDetailLoading = true;
    apiRequest('GET', '/api/tasks/' + encodeURIComponent(taskId), null, function (err, data) {
      state.taskDetailLoading = false;
      if (!err && data && data.task) {
        state.taskDetail = data.task;
      }
      renderModal(false);
    });
  }

  function createMemo() {
    var input = document.getElementById('memo-input');
    var nameInput = document.getElementById('new-project-name');
    var btn = document.getElementById('btn-add');
    if (!input) return;
    var text = trimStr(input.value);
    if (!text) return;
    if (btn) btn.disabled = true;

    var selectedProj =
      state.selectedProjectId && state.selectedProjectId !== '__new__'
        ? findProjectById(state.selectedProjectId)
        : null;
    var payload = {
      memo: text,
      autoStart: false,
      autoWatch: true
    };
    if (selectedProj) {
      var wts = selectedProj.worktrees || [];
      var mainWt = wts.length > 0 ? wts[0] : null;
      for (var i = 0; i < wts.length; i++) {
        if (wts[i].isMainWorktree) {
          mainWt = wts[i];
          break;
        }
      }
      payload.projectMode = 'existing';
      payload.targetOrcaRepoId = selectedProj.repoId;
      payload.targetOrcaRepoName = selectedProj.name;
      payload.targetOrcaWorktreeId = mainWt ? mainWt.worktreeId : null;
      payload.targetLocalPath = (mainWt && mainWt.path) || selectedProj.path || null;
    } else {
      payload.projectMode = 'new';
      var customName = nameInput ? trimStr(nameInput.value) : '';
      if (customName) {
        payload.newProjectName = customName;
      }
    }

    apiRequest('POST', '/api/tasks', payload, function (err, data) {
      if (btn) btn.disabled = !trimStr(input.value);
      if (err) {
        showToast(err.message || '追加に失敗しました', true);
        return;
      }
      input.value = '';
      if (nameInput) nameInput.value = '';
      if (btn) btn.disabled = true;
      if (data && data.task) {
        upsertTask(data.task);
        renderBoard(true);
      }
      var targetLabel = selectedProj ? '「' + selectedProj.name + '」' : '新規プロジェクト';
      showToast(
        state.settings.autoDetectEnabled
          ? targetLabel + 'にメモを追加しました（自動開始待機中）'
          : targetLabel + 'にメモを追加しました',
        false
      );
    });
  }

  function sendQuestionReply(rowKey, messageText) {
    var row = findRowByKey(rowKey);
    var text = trimStr(messageText);
    if (!row || !text || state.sendingKey) return;

    var sessionId = row.questionSessionId;
    if (!sessionId) {
      // Fallback: task without Orca session -> send as task feedback
      if (row.task) {
        state.sendingKey = rowKey;
        renderBoard(true);
        apiRequest(
          'POST',
          '/api/tasks/' + encodeURIComponent(row.task.id) + '/feedback',
          { feedback: text, extraIterations: 2 },
          function (err) {
            state.sendingKey = null;
            if (err) {
              showToast(err.message, true);
            } else {
              state.replyDrafts[rowKey] = '';
              state.expandedQuestionKey = null;
              showToast('フィードバックを送信しました', false);
            }
            renderBoard(true);
          }
        );
      }
      return;
    }

    state.sendingKey = rowKey;
    renderBoard(true);
    var cached = state.transcriptCache[sessionId];
    var target =
      (cached && cached.replyTarget) ||
      row.questionReplyTarget ||
      'orca_session_id:' + sessionId;

    apiRequest(
      'POST',
      '/api/orca/sessions/' + encodeURIComponent(sessionId) + '/reply',
      {
        message: text,
        target: target,
        subject: '回答',
        type: 'dispatch'
      },
      function (err) {
        state.sendingKey = null;
        if (err) {
          showToast(err.message, true);
        } else {
          state.replyDrafts[rowKey] = '';
          state.expandedQuestionKey = null;
          showToast((row.projectLabel || 'Orca') + ' へ回答を送信しました', false);
          setTimeout(refreshOrca, 1200);
        }
        renderBoard(true);
      }
    );
  }

  function refreshOrca() {
    apiRequest('POST', '/api/orca/refresh', {}, function (err, data) {
      if (!err && data && data.overview) {
        state.orcaOverview = data.overview;
        renderAll(false);
      } else {
        loadBootstrap(false);
      }
    });
  }

  function toggleAutoDetect() {
    var next = !(state.settings && state.settings.autoDetectEnabled);
    apiRequest('PUT', '/api/settings', { autoDetectEnabled: next }, function (err, data) {
      if (err) {
        showToast(err.message, true);
        return;
      }
      if (data && data.settings) state.settings = data.settings;
      renderHeader();
      showToast(next ? '自動検知をオンにしました' : '自動検知を一時停止しました', false);
    });
  }

  function upsertTask(task) {
    for (var i = 0; i < state.tasks.length; i++) {
      if (state.tasks[i].id === task.id) {
        state.tasks[i] = task;
        return;
      }
    }
    state.tasks.unshift(task);
  }

  // --- Live WebSocket + Polling Fallback ---
  function connectWs() {
    if (typeof window.WebSocket !== 'function') return;
    try {
      var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      var url = proto + '//' + window.location.host + '/ws/ui';
      ws = new WebSocket(url);

      ws.onopen = function () {
        state.wsConnected = true;
        renderHeader();
      };

      ws.onmessage = function (ev) {
        var msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch (e) {
          return;
        }
        if (!msg || !msg.type) return;
        if (msg.type === 'snapshot') {
          state.loaded = true;
          if (msg.tasks) state.tasks = msg.tasks;
          if (msg.runner) state.runner = msg.runner;
          if (msg.settings) state.settings = msg.settings;
          if (msg.orcaOverview) state.orcaOverview = msg.orcaOverview;
          if (msg.autonomy) state.autonomy = msg.autonomy;
          renderAll(false);
        } else if (msg.type === 'task_updated' && msg.task) {
          upsertTask(msg.task);
          if (state.taskDetail && state.taskDetail.id === msg.task.id) {
            state.taskDetail.status = msg.task.status;
            state.taskDetail.title = msg.task.title;
            state.taskDetail.specMarkdown = msg.task.specMarkdown;
            state.taskDetail.lastError = msg.task.lastError;
          }
          renderAll(false);
        } else if (msg.type === 'task_deleted' && msg.taskId) {
          var next = [];
          for (var i = 0; i < state.tasks.length; i++) {
            if (state.tasks[i].id !== msg.taskId) next.push(state.tasks[i]);
          }
          state.tasks = next;
          if (state.modal && state.modal.kind === 'task' && state.modal.taskId === msg.taskId) {
            state.modal = null;
            state.taskDetail = null;
          }
          renderAll(false);
        } else if (msg.type === 'runner_status' && msg.runner) {
          state.runner = msg.runner;
          renderHeader();
        } else if (msg.type === 'orca_overview' && msg.overview) {
          state.orcaOverview = msg.overview;
          renderAll(false);
        } else if (msg.type === 'settings_updated' && msg.settings) {
          state.settings = msg.settings;
          renderHeader();
        } else if (msg.type === 'autonomy_updated' && msg.autonomy) {
          state.autonomy = msg.autonomy;
          if (!msg.autonomy.distillation || !msg.autonomy.distillation.running) {
            loadMem0Health();
          }
          renderAll(false);
        }
      };

      ws.onclose = function () {
        state.wsConnected = false;
        renderHeader();
        if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
        wsReconnectTimer = setTimeout(connectWs, 3500);
      };

      ws.onerror = function () {
        try {
          ws.close();
        } catch (e) {}
      };
    } catch (e) {
      state.wsConnected = false;
    }
  }

  // --- Event Listeners (Delegated for iOS 9 touch reliability) ---
  function bindEvents() {
    var memoInput = document.getElementById('memo-input');
    var projectSelect = document.getElementById('project-select');
    var btnAdd = document.getElementById('btn-add');
    var btnAuto = document.getElementById('btn-auto');
    var btnMemory = document.getElementById('btn-memory');
    var btnTheme = document.getElementById('btn-theme');
    var btnRefresh = document.getElementById('btn-refresh');
    var btnSettings = document.getElementById('btn-settings');
    var runnerPill = document.getElementById('runner-pill');
    var backdrop = document.getElementById('modal-backdrop');

    function openMemoryModal() {
      state.modal = { kind: 'memory' };
      renderModal(true);
      loadMem0Memories(state.mem0Query);
    }

    function openSettingsModal() {
      var s = state.settings || {};
      state.settingsDraft = {
        llmBaseUrl: s.llmBaseUrl || 'http://127.0.0.1:1234/v1',
        llmApiKey: s.llmApiKey || '',
        llmModel: s.llmModel || '',
        llmExecutionNode: s.llmExecutionNode || 'runner',
        projectsRootDir: s.projectsRootDir || 'D:\\AI\\Projects',
        defaultAgent: s.defaultAgent || 'antigravity',
        autoStartLmStudio: s.autoStartLmStudio !== false,
        githubAutoCreate: s.githubAutoCreate !== false,
        mem0Enabled: s.mem0Enabled !== false,
        mem0BaseUrl: s.mem0BaseUrl || 'http://127.0.0.1:3771',
        mem0UserId: s.mem0UserId || 'default',
        mem0ApiKey: s.mem0ApiKey || '',
        autoDistillEnabled: s.autoDistillEnabled !== false,
        autoProposeEnabled: s.autoProposeEnabled !== false,
        proposeOnlyMajorIssues: s.proposeOnlyMajorIssues !== false,
        autoSelectOptionsEnabled: s.autoSelectOptionsEnabled !== false,
        autoExecuteProposalsEnabled: Boolean(s.autoExecuteProposalsEnabled),
        stopWhenCompleted: s.stopWhenCompleted !== false
      };
      state.settingsTestResult = null;
      state.modal = { kind: 'settings' };
      renderModal(true);
    }

    if (btnMemory) btnMemory.addEventListener('click', openMemoryModal);
    if (btnSettings) btnSettings.addEventListener('click', openSettingsModal);
    if (runnerPill) {
      runnerPill.style.cursor = 'pointer';
      runnerPill.addEventListener('click', openSettingsModal);
    }

    if (projectSelect) {
      projectSelect.addEventListener('change', function () {
        state.selectedProjectId = projectSelect.value || '__new__';
        renderHeader();
      });
    }

    if (memoInput && btnAdd) {
      memoInput.addEventListener('input', function () {
        btnAdd.disabled = !trimStr(memoInput.value);
      });
      memoInput.addEventListener('keydown', function (e) {
        if ((e.keyCode === 13 || e.key === 'Enter') && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          createMemo();
        }
      });
      btnAdd.addEventListener('click', createMemo);
    }

    if (btnAuto) btnAuto.addEventListener('click', toggleAutoDetect);
    if (btnTheme) btnTheme.addEventListener('click', toggleTheme);
    if (btnRefresh) {
      btnRefresh.addEventListener('click', function () {
        showToast('最新状態を取得しています...', false);
        refreshOrca();
      });
    }

    if (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          state.modal = null;
          state.taskDetail = null;
          renderModal(true);
        }
      });
    }

    // Track input drafts via delegated input listener
    document.addEventListener('input', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === 'board-search-input') {
        var pos = typeof t.selectionStart === 'number' ? t.selectionStart : t.value.length;
        state.search = t.value;
        renderBoard(true);
        var nextInput = document.getElementById('board-search-input');
        if (nextInput) {
          nextInput.focus();
          try {
            nextInput.setSelectionRange(pos, pos);
          } catch (err) {}
        }
        return;
      }
      if (t.id === 'modal-reply-input') {
        state.modalReplyDraft = t.value;
        return;
      }
      if (t.id === 'modal-launch-input') {
        state.modalLaunchDraft = t.value;
        return;
      }
      if (t.id === 'modal-feedback-input') {
        state.modalFeedbackDraft = t.value;
        return;
      }
      if (t.id === 'mem0-new-input') {
        state.mem0NewText = t.value;
        return;
      }
      if (t.id === 'mem0-search-input') {
        state.mem0Query = t.value;
        return;
      }
      var setField = t.getAttribute && t.getAttribute('data-set-field');
      if (setField && state.settingsDraft) {
        state.settingsDraft[setField] = t.value;
        return;
      }
      var draftKey = t.getAttribute && t.getAttribute('data-draft-key');
      if (draftKey) {
        state.replyDrafts[draftKey] = t.value;
      }
    });

    document.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === 'mem0-proj-select') {
        state.mem0NewProject = t.value || '';
        return;
      }
      if (!t.getAttribute || !state.settingsDraft) return;
      var setField = t.getAttribute('data-set-field');
      if (setField) {
        state.settingsDraft[setField] = t.value;
        return;
      }
      var setCheck = t.getAttribute('data-set-check');
      if (setCheck) {
        state.settingsDraft[setCheck] = Boolean(t.checked);
      }
    });

    // Submit reply inputs on Enter
    document.addEventListener('keydown', function (e) {
      if ((e.keyCode !== 13 && e.key !== 'Enter') || e.isComposing) return;
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var draftKey = t.getAttribute('data-draft-key');
      if (draftKey) {
        e.preventDefault();
        if (draftKey.indexOf('inbox:') === 0) {
          var inboxId = draftKey.slice(6);
          var inboxBtn = document.querySelector('[data-action="reply-inbox"][data-inbox-id="' + inboxId + '"]');
          if (inboxBtn) inboxBtn.click();
        } else {
          sendQuestionReply(draftKey, state.replyDrafts[draftKey] || '');
        }
        return;
      }
      if (t.id === 'modal-reply-input') {
        e.preventDefault();
        var rBtn = document.querySelector('[data-action="modal-send-reply"]');
        if (rBtn) rBtn.click();
      } else if (t.id === 'modal-launch-input') {
        e.preventDefault();
        var lBtn = document.querySelector('[data-action="launch-session"]');
        if (lBtn) lBtn.click();
      } else if (t.id === 'modal-feedback-input') {
        e.preventDefault();
        var fBtn = document.querySelector('[data-action="task-feedback"]');
        if (fBtn) fBtn.click();
      }
    });

    // Delegated click handler for dynamic board & modal controls
    document.addEventListener('click', function (e) {
      var btn = findAttrNode(e.target, 'data-action');
      if (!btn) return;
      var action = btn.getAttribute('data-action');

      if (action === 'set-filter') {
        state.filter = btn.getAttribute('data-filter') || 'all';
        renderBoard(true);
      } else if (action === 'toggle-search') {
        state.searchOpen = !state.searchOpen;
        if (!state.searchOpen) state.search = '';
        renderBoard(true);
      } else if (action === 'toggle-idle') {
        state.showIdleProjects = !state.showIdleProjects;
        renderBoard(true);
      } else if (action === 'toggle-step') {
        var stepKey = btn.getAttribute('data-step-key');
        if (stepKey) {
          state.checkedSteps[stepKey] = !state.checkedSteps[stepKey];
          renderBoard(true);
        }
      } else if (action === 'run-autotest') {
        var tSid = btn.getAttribute('data-session-id');
        if (!tSid || state.testingSession[tSid]) return;
        state.testingSession[tSid] = true;
        renderAll(true);
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(tSid) + '/autotest',
          { allowAutoReport: true },
          function (err, res) {
            state.testingSession[tSid] = false;
            if (err) {
              showToast(err.message, true);
            } else if (res && res.autoTest) {
              if (!state.transcriptCache[tSid]) {
                state.transcriptCache[tSid] = { entries: [] };
              }
              state.transcriptCache[tSid].autoTest = res.autoTest;
              if (res.overview) {
                state.orcaOverview = res.overview;
              }
              if (res.autoTest.status === 'passed') {
                showToast('自動テストに合格しました', false);
              } else if (res.autoTest.status === 'bug_found') {
                showToast(
                  res.autoTest.reportedToOrca
                    ? 'バグを検出し、Orcaへ自動報告しました'
                    : '自動テストでバグを検出しました',
                  true
                );
              } else {
                showToast(res.autoTest.judgmentReason || '自動テスト対象外と判断されました', false);
              }
            }
            renderAll(true);
          }
        );
      } else if (action === 'analyze-session') {
        var aSid = btn.getAttribute('data-session-id');
        if (!aSid || state.analyzingSession[aSid]) return;
        state.analyzingSession[aSid] = true;
        renderBoard(true);
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(aSid) + '/analyze',
          {},
          function (err, res) {
            state.analyzingSession[aSid] = false;
            if (err) {
              showToast(err.message, true);
            } else if (res && res.humanAction) {
              if (!state.transcriptCache[aSid]) {
                state.transcriptCache[aSid] = { entries: [] };
              }
              state.transcriptCache[aSid].humanAction = res.humanAction;
              showToast('ローカルLLMで必要なアクションを整理しました', false);
            }
            renderBoard(true);
          }
        );
      } else if (action === 'run-cmd') {
        var cSid = btn.getAttribute('data-session-id');
        var cId = btn.getAttribute('data-cmd-id');
        var cCmd = btn.getAttribute('data-command');
        var cShell = btn.getAttribute('data-shell') || undefined;
        var cDanger = btn.getAttribute('data-dangerous') === '1';
        if (!cSid || !cCmd || state.runningCmdKey) return;
        if (cDanger && !window.confirm('注意が必要なコマンドです。実行しますか？\n\n' + cCmd)) {
          return;
        }
        var cKey = cSid + ':' + cId;
        state.runningCmdKey = cKey;
        renderAll(true);
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(cSid) + '/run-command',
          { command: cCmd, shell: cShell },
          function (err, res) {
            state.runningCmdKey = null;
            if (err) {
              showToast(err.message, true);
            } else if (res && res.result) {
              state.cmdResults[cKey] = res.result;
              showToast(
                res.result.passed ? 'コマンド実行成功' : 'コマンド失敗 (exit ' + res.result.exitCode + ')',
                !res.result.passed
              );
            }
            renderAll(true);
          }
        );
      } else if (action === 'send-cmd-result') {
        var rSid = btn.getAttribute('data-session-id');
        var rKey = btn.getAttribute('data-cmd-key');
        var rRes = rKey ? state.cmdResults[rKey] : null;
        if (!rSid || !rRes) return;
        var outParts = [];
        if (rRes.stdout && trimStr(rRes.stdout)) outParts.push(trimStr(rRes.stdout));
        if (rRes.stderr && trimStr(rRes.stderr)) outParts.push(trimStr(rRes.stderr));
        var outBody = outParts.join('\n').slice(0, 2200);
        var msgText =
          '回答内のコマンドをワンタッチ実行しました。\n' +
          'コマンド: `' +
          rRes.command +
          '`\n' +
          '結果: ' +
          (rRes.passed ? '成功 (exit 0)' : '失敗 (exit ' + rRes.exitCode + ')') +
          (outBody ? '\n```\n' + outBody + '\n```' : '');
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(rSid) + '/reply',
          { message: msgText, subject: 'コマンド実行結果' },
          function (err) {
            if (err) {
              showToast(err.message, true);
            } else {
              showToast('実行結果をOrcaへ送信しました', false);
              setTimeout(refreshOrca, 1000);
            }
          }
        );
      } else if (action === 'dismiss-question') {
        var disKey = btn.getAttribute('data-key');
        var disRow = findRowByKey(disKey);
        if (!disRow) return;
        var disPath = disRow.task
          ? '/api/tasks/' + encodeURIComponent(disRow.task.id) + '/dismiss'
          : disRow.questionSessionId
            ? '/api/orca/sessions/' + encodeURIComponent(disRow.questionSessionId) + '/dismiss'
            : null;
        if (!disPath) return;
        apiRequest('POST', disPath, {}, function (err, res) {
          if (err) {
            showToast(err.message, true);
            return;
          }
          if (res && res.overview) {
            state.orcaOverview = res.overview;
          }
          if (res && res.task) {
            upsertTask(res.task);
          }
          if (state.expandedQuestionKey === disKey) {
            state.expandedQuestionKey = null;
          }
          showToast('質問を無視しました', false);
          renderAll(true);
        });
      } else if (action === 'dismiss-inbox') {
        var disInboxId = btn.getAttribute('data-inbox-id');
        if (!disInboxId) return;
        apiRequest(
          'POST',
          '/api/orca/inbox/' + encodeURIComponent(disInboxId) + '/dismiss',
          {},
          function (err, res) {
            if (err) {
              showToast(err.message, true);
              return;
            }
            if (res && res.overview) {
              state.orcaOverview = res.overview;
            }
            showToast('質問を無視しました', false);
            renderAll(true);
          }
        );
      } else if (action === 'toggle-question') {
        var key = btn.getAttribute('data-key');
        if (state.expandedQuestionKey === key) {
          state.expandedQuestionKey = null;
        } else {
          state.expandedQuestionKey = key;
          var row = findRowByKey(key);
          if (row && row.questionSessionId) {
            loadTranscript(row.questionSessionId, 12);
          }
        }
        renderBoard(true);
      } else if (action === 'send-option') {
        var optKey = btn.getAttribute('data-key');
        var optVal = btn.getAttribute('data-value');
        sendQuestionReply(optKey, optVal);
      } else if (action === 'send-custom-reply') {
        var repKey = btn.getAttribute('data-key');
        sendQuestionReply(repKey, state.replyDrafts[repKey] || '');
      } else if (action === 'reply-inbox') {
        var inboxId = btn.getAttribute('data-inbox-id');
        var body = trimStr(state.replyDrafts['inbox:' + inboxId] || '');
        if (!body) return;
        apiRequest(
          'POST',
          '/api/orca/inbox/' + encodeURIComponent(inboxId) + '/reply',
          { message: body },
          function (err) {
            if (err) {
              showToast(err.message, true);
            } else {
              state.replyDrafts['inbox:' + inboxId] = '';
              showToast('返信しました', false);
              setTimeout(refreshOrca, 1000);
            }
          }
        );
      } else if (action === 'open-row-detail') {
        var dKey = btn.getAttribute('data-key');
        var dRow = findRowByKey(dKey);
        if (!dRow) return;
        if (dRow.kind === 'task' && dRow.task) {
          state.modal = { kind: 'task', taskId: dRow.task.id };
          state.taskDetail = null;
          state.modalFeedbackDraft = '';
          renderModal(true);
          loadTaskDetail(dRow.task.id);
        } else if (dRow.questionSessionId) {
          state.modal = {
            kind: 'session',
            sessionId: dRow.questionSessionId,
            projectName: dRow.projectLabel || 'Orca'
          };
          state.modalReplyDraft = '';
          renderModal(true);
          loadTranscript(dRow.questionSessionId, 30);
        }
      } else if (action === 'open-project') {
        var repoId = btn.getAttribute('data-repo-id');
        state.modal = { kind: 'project', repoId: repoId };
        state.modalLaunchDraft = '';
        renderModal(true);
      } else if (action === 'open-session') {
        var sid = btn.getAttribute('data-session-id');
        var pname = btn.getAttribute('data-project-name') || 'Orca';
        state.modal = { kind: 'session', sessionId: sid, projectName: pname };
        state.modalReplyDraft = '';
        renderModal(true);
        loadTranscript(sid, 30);
      } else if (action === 'settings-preset') {
        if (!state.settingsDraft) return;
        state.settingsDraft.llmBaseUrl = btn.getAttribute('data-url') || 'http://127.0.0.1:1234/v1';
        state.settingsDraft.llmExecutionNode = btn.getAttribute('data-node') || 'runner';
        var presetModel = btn.getAttribute('data-model');
        if (presetModel !== null) {
          state.settingsDraft.llmModel = presetModel;
        }
        renderModal(true);
      } else if (action === 'settings-pick-model') {
        if (!state.settingsDraft) return;
        state.settingsDraft.llmModel = btn.getAttribute('data-model') || '';
        renderModal(true);
      } else if (action === 'settings-fetch-models') {
        if (!state.settingsDraft || state.settingsLoadingModels) return;
        state.settingsLoadingModels = true;
        renderModal(true);
        apiRequest('POST', '/api/llm/models', state.settingsDraft, function (err, res) {
          state.settingsLoadingModels = false;
          if (err) {
            showToast(err.message, true);
          } else {
            state.settingsModels = (res && res.models) || [];
            showToast('モデル ' + state.settingsModels.length + '件を取得しました', false);
          }
          renderModal(true);
        });
      } else if (action === 'settings-test-llm') {
        if (!state.settingsDraft || state.settingsTesting) return;
        state.settingsTesting = true;
        state.settingsTestResult = null;
        renderModal(true);
        apiRequest('POST', '/api/llm/test', state.settingsDraft, function (err, res) {
          state.settingsTesting = false;
          if (err) {
            state.settingsTestResult = { ok: false, error: err.message };
          } else {
            state.settingsTestResult = (res && res.result) || { ok: false, error: '応答なし' };
          }
          renderModal(true);
        });
      } else if (action === 'settings-save') {
        if (!state.settingsDraft || state.settingsSaving) return;
        state.settingsSaving = true;
        renderModal(true);
        apiRequest('PUT', '/api/settings', state.settingsDraft, function (err, res) {
          state.settingsSaving = false;
          if (err) {
            showToast(err.message, true);
            renderModal(true);
            return;
          }
          if (res && res.settings) {
            state.settings = res.settings;
          }
          state.modal = null;
          showToast('設定を保存しました', false);
          loadMem0Health();
          renderAll(true);
        });
      } else if (action === 'mem0-add') {
        var memText = trimStr(state.mem0NewText);
        if (!memText || state.mem0Adding) return;
        state.mem0Adding = true;
        renderModal(true);
        apiRequest(
          'POST',
          '/api/memories',
          {
            text: memText,
            project: state.mem0NewProject || undefined,
            infer: false
          },
          function (err, res) {
            state.mem0Adding = false;
            if (err) {
              showToast(err.message, true);
              renderModal(true);
              return;
            }
            state.mem0NewText = '';
            if (res && res.health) {
              state.mem0Health = res.health;
            }
            showToast('Mem0 に記憶を追加しました', false);
            loadMem0Memories(state.mem0Query);
          }
        );
      } else if (action === 'mem0-search') {
        loadMem0Memories(state.mem0Query);
      } else if (action === 'mem0-delete') {
        var delMemId = btn.getAttribute('data-mem-id');
        if (!delMemId) return;
        apiRequest('DELETE', '/api/memories/' + encodeURIComponent(delMemId), null, function (err, res) {
          if (err) {
            showToast(err.message, true);
            return;
          }
          if (res && res.health) {
            state.mem0Health = res.health;
          }
          showToast('記憶を削除しました', false);
          loadMem0Memories(state.mem0Query);
        });
      } else if (action === 'autonomy-distill') {
        apiRequest(
          'POST',
          '/api/autonomy/distill',
          { force: false, autoProposeAfter: true, wait: false },
          function (err, res) {
            if (err) {
              showToast(err.message, true);
              return;
            }
            if (res && res.autonomy) state.autonomy = res.autonomy;
            showToast('Orca / Antigravity 対話の Mem0 蒸留を開始しました', false);
            renderAll(true);
            renderModal(true);
          }
        );
      } else if (action === 'autonomy-propose') {
        apiRequest('POST', '/api/autonomy/propose', { count: 3, wait: false }, function (err, res) {
          if (err) {
            showToast(err.message, true);
            return;
          }
          if (res && res.autonomy) state.autonomy = res.autonomy;
          showToast('Mem0 の記憶から改善案と自動選択を生成しています…', false);
          renderAll(true);
        });
      } else if (action === 'proposal-select') {
        var spId = btn.getAttribute('data-proposal-id');
        var soId = btn.getAttribute('data-option-id');
        if (!spId || !soId || state.autonomyBusyId) return;
        state.autonomyBusyId = spId;
        renderBoard(true);
        apiRequest(
          'POST',
          '/api/autonomy/proposals/' + encodeURIComponent(spId) + '/select',
          { optionId: soId },
          function (err, res) {
            state.autonomyBusyId = null;
            if (err) {
              showToast(err.message, true);
            } else {
              if (res && res.autonomy) state.autonomy = res.autonomy;
              showToast('選択案を切り替えました', false);
            }
            renderBoard(true);
          }
        );
      } else if (action === 'proposal-execute') {
        var epId = btn.getAttribute('data-proposal-id');
        if (!epId || state.autonomyBusyId) return;
        state.autonomyBusyId = epId;
        renderBoard(true);
        apiRequest(
          'POST',
          '/api/autonomy/proposals/' + encodeURIComponent(epId) + '/execute',
          {},
          function (err, res) {
            state.autonomyBusyId = null;
            if (err) {
              showToast(err.message, true);
            } else {
              if (res && res.autonomy) state.autonomy = res.autonomy;
              if (res && res.task) upsertTask(res.task);
              showToast('選択案を Orca 実行キューに追加しました', false);
            }
            renderAll(true);
          }
        );
      } else if (action === 'proposal-dismiss') {
        var dpId = btn.getAttribute('data-proposal-id');
        if (!dpId || state.autonomyBusyId) return;
        state.autonomyBusyId = dpId;
        renderBoard(true);
        apiRequest(
          'POST',
          '/api/autonomy/proposals/' + encodeURIComponent(dpId) + '/dismiss',
          {},
          function (err, res) {
            state.autonomyBusyId = null;
            if (err) {
              showToast(err.message, true);
            } else {
              if (res && res.autonomy) state.autonomy = res.autonomy;
              showToast('改善案を見送りました', false);
            }
            renderBoard(true);
          }
        );
      } else if (action === 'autodecision-send') {
        var adSid = btn.getAttribute('data-session-id');
        if (!adSid) return;
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(adSid) + '/auto-select',
          { sendNow: true },
          function (err, res) {
            if (err) {
              showToast(err.message, true);
              return;
            }
            if (res && res.autonomy) state.autonomy = res.autonomy;
            if (res && res.overview) state.orcaOverview = res.overview;
            showToast('自動選択された回答を Orca へ送信しました', false);
            renderAll(true);
          }
        );
      } else if (action === 'open-task') {
        var otId = btn.getAttribute('data-task-id');
        if (!otId) return;
        state.modal = { kind: 'task', taskId: otId };
        state.taskDetail = null;
        renderModal(true);
        loadTaskDetail(otId);
      } else if (action === 'toggle-auto-popover') {
        var popK = btn.getAttribute('data-auto-key');
        if (!popK) return;
        state.openAutoPopoverKey = state.openAutoPopoverKey === popK ? null : popK;
        renderModal(true);
      } else if (action === 'close-modal') {
        state.modal = null;
        state.taskDetail = null;
        state.openAutoPopoverKey = null;
        renderModal(true);
      } else if (action === 'modal-send-reply') {
        var mSid = btn.getAttribute('data-session-id');
        var mMsg = trimStr(state.modalReplyDraft);
        if (!mSid || !mMsg) return;
        var mTr = state.transcriptCache[mSid];
        apiRequest(
          'POST',
          '/api/orca/sessions/' + encodeURIComponent(mSid) + '/reply',
          {
            message: mMsg,
            target: (mTr && mTr.replyTarget) || 'orca_session_id:' + mSid,
            subject: '回答',
            type: 'dispatch'
          },
          function (err) {
            if (err) {
              showToast(err.message, true);
            } else {
              state.modalReplyDraft = '';
              showToast('送信しました', false);
              renderModal(true);
              setTimeout(function () {
                loadTranscript(mSid, 30);
                refreshOrca();
              }, 1000);
            }
          }
        );
      } else if (action === 'launch-session') {
        var wtId = btn.getAttribute('data-worktree-id');
        var prompt = trimStr(state.modalLaunchDraft);
        if (!wtId || !prompt) return;
        apiRequest(
          'POST',
          '/api/orca/worktrees/launch',
          {
            worktreeId: wtId,
            agent: (state.settings && state.settings.defaultAgent) || 'antigravity',
            prompt: prompt
          },
          function (err) {
            if (err) {
              showToast(err.message, true);
            } else {
              state.modalLaunchDraft = '';
              state.modal = null;
              showToast('Orcaへ指示を送信しました', false);
              renderModal(true);
              setTimeout(refreshOrca, 1200);
            }
          }
        );
      } else if (action === 'task-start') {
        var tid = btn.getAttribute('data-task-id');
        apiRequest('POST', '/api/tasks/' + encodeURIComponent(tid) + '/start', {}, function (err) {
          if (err) showToast(err.message, true);
          else {
            showToast('実行キューに追加しました', false);
            loadTaskDetail(tid);
          }
        });
      } else if (action === 'task-cancel') {
        var cTid = btn.getAttribute('data-task-id');
        apiRequest('POST', '/api/tasks/' + encodeURIComponent(cTid) + '/cancel', {}, function (err) {
          if (err) showToast(err.message, true);
          else {
            showToast('実行を停止しました', false);
            loadTaskDetail(cTid);
          }
        });
      } else if (action === 'task-done') {
        var dTid = btn.getAttribute('data-task-id');
        apiRequest('POST', '/api/tasks/' + encodeURIComponent(dTid) + '/done', {}, function (err) {
          if (err) showToast(err.message, true);
          else {
            showToast('Doneにしました', false);
            loadTaskDetail(dTid);
          }
        });
      } else if (action === 'task-delete') {
        var delTid = btn.getAttribute('data-task-id');
        if (!window.confirm('このメモを削除しますか？')) return;
        apiRequest('DELETE', '/api/tasks/' + encodeURIComponent(delTid), null, function (err) {
          if (err) showToast(err.message, true);
          else {
            state.modal = null;
            state.taskDetail = null;
            showToast('削除しました', false);
            renderModal(true);
            loadBootstrap(true);
          }
        });
      } else if (action === 'task-feedback') {
        var fTid = btn.getAttribute('data-task-id');
        var fMsg = trimStr(state.modalFeedbackDraft);
        if (!fMsg) return;
        apiRequest(
          'POST',
          '/api/tasks/' + encodeURIComponent(fTid) + '/feedback',
          { feedback: fMsg, extraIterations: 2 },
          function (err) {
            if (err) showToast(err.message, true);
            else {
              state.modalFeedbackDraft = '';
              showToast('フィードバックを送信しました', false);
              renderModal(true);
              loadTaskDetail(fTid);
            }
          }
        );
      }
    });

    window.addEventListener('focus', function () {
      loadBootstrap(false);
    });
  }

  // --- Init ---
  updateThemeButton();
  bindEvents();
  loadBootstrap(true);
  loadMem0Health();
  connectWs();
  pollTimer = setInterval(function () {
    if (!state.wsConnected) {
      loadBootstrap(false);
    }
  }, 10000);
})();
