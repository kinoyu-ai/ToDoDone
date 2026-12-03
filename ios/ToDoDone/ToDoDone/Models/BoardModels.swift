import Foundation

// MARK: - Status Display Metadata

enum StatusTone: Hashable, Sendable {
    case neutral
    case live
    case alert
    case done
    case danger
}

struct StatusDisplay: Hashable, Sendable {
    let label: String
    let code: String
    let tone: StatusTone
    let active: Bool
    let stepIndex: Int
}

enum StatusMeta {
    static let pipelineSteps: [String] = ["仕様", "Repo", "制作", "テスト", "確認", "完了"]

    static func display(for status: TodooTaskStatus) -> StatusDisplay {
        switch status {
        case .draft:
            return StatusDisplay(label: "メモ", code: "MEMO", tone: .neutral, active: false, stepIndex: 0)
        case .memoOnly:
            return StatusDisplay(label: "メモ", code: "NOTE", tone: .neutral, active: false, stepIndex: 0)
        case .queued:
            return StatusDisplay(label: "待機中", code: "QUEUE", tone: .live, active: true, stepIndex: 0)
        case .triaging:
            return StatusDisplay(label: "プロジェクト判定中", code: "ROUTE", tone: .live, active: true, stepIndex: 1)
        case .specifying:
            return StatusDisplay(label: "仕様を作成中", code: "SPEC", tone: .live, active: true, stepIndex: 1)
        case .scaffolding:
            return StatusDisplay(label: "リポジトリ作成中", code: "REPO", tone: .live, active: true, stepIndex: 2)
        case .building:
            return StatusDisplay(label: "Orcaで制作中", code: "BUILD", tone: .live, active: true, stepIndex: 3)
        case .testing:
            return StatusDisplay(label: "自動テスト中", code: "TEST", tone: .live, active: true, stepIndex: 4)
        case .reviewing:
            return StatusDisplay(label: "仕様チェック中", code: "CHECK", tone: .live, active: true, stepIndex: 5)
        case .fixing:
            return StatusDisplay(label: "改善を反映中", code: "FIX", tone: .live, active: true, stepIndex: 3)
        case .blocked:
            return StatusDisplay(label: "質問・確認あり", code: "ASK", tone: .alert, active: true, stepIndex: 3)
        case .needsReview:
            return StatusDisplay(label: "確認が必要", code: "REVIEW", tone: .alert, active: false, stepIndex: 5)
        case .done:
            return StatusDisplay(label: "完了", code: "DONE", tone: .done, active: false, stepIndex: 6)
        case .failed:
            return StatusDisplay(label: "停止", code: "ERROR", tone: .danger, active: false, stepIndex: 0)
        }
    }

    static func orcaStateDisplay(_ state: String) -> (label: String, code: String, tone: StatusTone) {
        switch state {
        case "working": return ("稼働中", "LIVE", .live)
        case "waiting": return ("回答待ち", "ASK", .alert)
        case "blocked": return ("確認待ち", "ASK", .alert)
        default: return ("待機", "DONE", .done)
        }
    }

    static func autoTestBadge(_ autoTest: AutoTestResult?, agentState: String? = nil) -> (label: String, tone: StatusTone)? {
        if let autoTest {
            switch autoTest.status {
            case .running, .judging:
                return ("テスト中…", .live)
            case .bugFound:
                let count = max(1, autoTest.bugs.count)
                return (autoTest.reportedToOrca ? "バグ \(count)件 · 報告済" : "バグ \(count)件", .danger)
            case .passed:
                return ("テスト合格", .done)
            case .error:
                return ("テストエラー", .danger)
            case .skipped:
                return ("テスト対象外", .neutral)
            case .idle:
                break
            }
        }
        if let agentState, agentState != "working" {
            return ("未テスト", .neutral)
        }
        return nil
    }
}

// MARK: - Board Row & Auto-Test Summary

enum BoardRowKind: Hashable, Sendable {
    case task
    case orcaLive
}

struct BoardRowItem: Identifiable, Hashable, Sendable {
    var id: String { key }
    let key: String
    let priority: Int // 0: question, 1: active, 2: fresh done, 3: done/memo
    let updatedAtMs: Double
    let kind: BoardRowKind
    let task: TodooTask?
    let project: OrcaProjectSummary?
    let worktree: OrcaWorktreeSummary?
    let agent: OrcaAgentSummary?
    let hasQuestion: Bool
    let isActive: Bool
    let isDone: Bool
    let isFreshDone: Bool
    let questionSessionId: String?
    let questionReplyTarget: String?
    let projectLabel: String?

    var displayTitle: String {
        if let task {
            return task.title.isEmpty ? task.memo : task.title
        }
        if let headline = agent?.humanAction?.headline, !headline.isEmpty, agent?.needsAttention == true {
            return headline
        }
        if let title = agent?.title, !title.isEmpty {
            return title
        }
        return projectLabel ?? "Orca セッション"
    }

    var previewSubtitle: String? {
        if hasQuestion {
            if let summary = agent?.humanAction?.summary, !summary.isEmpty {
                return summary
            }
            if let summary = agent?.extractedQuestion?.summary, !summary.isEmpty {
                return summary
            }
            if let err = task?.lastError, !err.isEmpty {
                return err
            }
            if let msg = agent?.lastAssistantMessage, !msg.isEmpty {
                return msg
            }
        }
        if let test = agent?.autoTest, !test.summary.isEmpty {
            return test.summary
        }
        if let task {
            if let err = task.lastError, !err.isEmpty { return err }
            if task.memo != task.title { return task.memo }
        }
        if let msg = agent?.lastAssistantMessage, !msg.isEmpty {
            return msg
        }
        return nil
    }
}

struct AutoTestSummary: Hashable, Sendable {
    var testing: Int = 0
    var bug: Int = 0
    var passed: Int = 0
    var error: Int = 0
    var skipped: Int = 0
    var untested: Int = 0
    var total: Int = 0
    var runningProject: String = ""
    var runningSummary: String = ""
    var latestProject: String = ""
    var latestStatus: AutoTestStatus? = nil
    var latestTimeMs: Double = 0
    var latestTimeStr: String = ""
}

// MARK: - Board Assembly Engine (Matches Server/Web Logic 1:1)

enum BoardAssembler {
    struct Output: Sendable {
        let allRows: [BoardRowItem]
        let questionRows: [BoardRowItem]
        let activeRows: [BoardRowItem]
        let otherRows: [BoardRowItem]
        let testRows: [BoardRowItem]
        let idleProjects: [OrcaProjectSummary]
        let testSummary: AutoTestSummary
    }

    static func build(
        tasks: [TodooTask],
        overview: OrcaOverview,
        settings: AppSettings,
        now: Date = Date()
    ) -> Output {
        var agentLookup: [String: (OrcaProjectSummary, OrcaWorktreeSummary, OrcaAgentSummary)] = [:]
        for proj in overview.projects {
            for wt in proj.worktrees {
                for agent in wt.agents {
                    agentLookup[agent.orcaSessionId] = (proj, wt, agent)
                }
            }
        }

        let taskSessionIds = Set(tasks.compactMap(\.orcaSessionId))
        let nowMs = now.timeIntervalSince1970 * 1000
        var rows: [BoardRowItem] = []

        for task in tasks {
            let linked = task.orcaSessionId.flatMap { agentLookup[$0] }
            let hasQuestion = task.status.needsAttention || (linked?.2.needsAttention == true)
            let isPendingAutoDetect = task.detectAfter != nil && task.autoWatch && settings.autoDetectEnabled
            let isActive = task.status.isActive || isPendingAutoDetect
            let isDone = task.status == .done
            let updatedAtMs = DateFormatting.epochMilliseconds(fromISO: task.updatedAt) ?? 0
            let isFreshDone = isDone && (nowMs - updatedAtMs) < 30 * 60 * 1000
            let priority = hasQuestion ? 0 : (isActive ? 1 : (isFreshDone ? 2 : 3))

            rows.append(BoardRowItem(
                key: "task:\(task.id)",
                priority: priority,
                updatedAtMs: updatedAtMs,
                kind: .task,
                task: task,
                project: linked?.0,
                worktree: linked?.1,
                agent: linked?.2,
                hasQuestion: hasQuestion,
                isActive: isActive,
                isDone: isDone,
                isFreshDone: isFreshDone,
                questionSessionId: task.orcaSessionId,
                questionReplyTarget: linked?.2.replyTarget ?? task.orcaHandle,
                projectLabel: task.targetOrcaRepoName ?? task.projectSlug ?? linked?.0.name
            ))
        }

        var surfacedSessionIds = Set<String>()
        for proj in overview.projects {
            if proj.name == "~" && proj.totalAgentCount == 0 { continue }
            for wt in proj.worktrees {
                for agent in wt.agents {
                    if taskSessionIds.contains(agent.orcaSessionId) { continue }
                    let at = agent.autoTest
                    let isTesting = at?.status == .judging || at?.status == .running
                    let hasBug = at?.status == .bugFound
                    let isTestPassed = at?.status == .passed
                    let isJudgedCompleted =
                        settings.stopWhenCompleted &&
                        (agent.humanAction?.completed == true) &&
                        agent.humanAction?.needsHumanAction != true &&
                        !hasBug
                    let isLive = agent.state == "working" || isTesting
                    let hasQuestion = isJudgedCompleted ? false : (agent.needsAttention || hasBug)
                    if isLive || hasQuestion || isTestPassed {
                        surfacedSessionIds.insert(agent.orcaSessionId)
                        rows.append(BoardRowItem(
                            key: "orca:\(agent.orcaSessionId)",
                            priority: hasQuestion ? 0 : (isLive ? 1 : 2),
                            updatedAtMs: agent.updatedAt > 0 ? agent.updatedAt : wt.lastActivityAt,
                            kind: .orcaLive,
                            task: nil,
                            project: proj,
                            worktree: wt,
                            agent: agent,
                            hasQuestion: hasQuestion,
                            isActive: isLive,
                            isDone: isTestPassed && !hasQuestion && !isLive,
                            isFreshDone: isTestPassed && !hasQuestion && !isLive,
                            questionSessionId: agent.orcaSessionId,
                            questionReplyTarget: agent.replyTarget,
                            projectLabel: proj.name
                        ))
                    }
                }
            }
        }

        rows.sort { lhs, rhs in
            if lhs.priority != rhs.priority { return lhs.priority < rhs.priority }
            return lhs.updatedAtMs > rhs.updatedAtMs
        }

        // Auto-test rows across all non-home Orca projects
        var testRows: [BoardRowItem] = []
        var summary = AutoTestSummary()

        for proj in overview.projects where proj.name != "~" {
            for wt in proj.worktrees {
                for agent in wt.agents {
                    let at = agent.autoTest
                    let st = at?.status
                    let rank: Int
                    switch st {
                    case .running, .judging:
                        summary.testing += 1
                        if summary.runningProject.isEmpty {
                            summary.runningProject = proj.name
                            summary.runningSummary = at?.summary.isEmpty == false ? at!.summary : "自動テスト実行中…"
                        }
                        rank = 0
                    case .bugFound:
                        summary.bug += 1
                        rank = 1
                    case .error:
                        summary.error += 1
                        rank = 2
                    case .passed:
                        summary.passed += 1
                        rank = 3
                    case .skipped:
                        summary.skipped += 1
                        rank = 5
                    case .idle, .none:
                        summary.untested += 1
                        rank = 4
                    }
                    summary.total += 1

                    if let updatedIso = at?.updatedAt, st == .passed || st == .bugFound || st == .error,
                       let ms = DateFormatting.epochMilliseconds(fromISO: updatedIso),
                       ms > summary.latestTimeMs {
                        summary.latestTimeMs = ms
                        summary.latestProject = proj.name
                        summary.latestStatus = st
                        summary.latestTimeStr = DateFormatting.shortTime(fromISO: updatedIso)
                    }

                    let testUpdatedMs = at.flatMap { DateFormatting.epochMilliseconds(fromISO: $0.updatedAt) }
                        ?? (agent.updatedAt > 0 ? agent.updatedAt : wt.lastActivityAt)

                    testRows.append(BoardRowItem(
                        key: "test:\(agent.orcaSessionId)",
                        priority: rank,
                        updatedAtMs: testUpdatedMs,
                        kind: .orcaLive,
                        task: nil,
                        project: proj,
                        worktree: wt,
                        agent: agent,
                        hasQuestion: agent.needsAttention || st == .bugFound,
                        isActive: agent.state == "working" || st == .running || st == .judging,
                        isDone: st == .passed,
                        isFreshDone: st == .passed,
                        questionSessionId: agent.orcaSessionId,
                        questionReplyTarget: agent.replyTarget,
                        projectLabel: proj.name
                    ))
                }
            }
        }

        testRows.sort { lhs, rhs in
            if lhs.priority != rhs.priority { return lhs.priority < rhs.priority }
            return lhs.updatedAtMs > rhs.updatedAtMs
        }

        let idleProjects = overview.projects.filter { proj in
            if proj.name == "~" && proj.totalAgentCount == 0 { return false }
            let hasUnsurfaced = proj.worktrees.contains { wt in
                wt.agents.contains { !surfacedSessionIds.contains($0.orcaSessionId) }
            }
            return hasUnsurfaced || proj.totalAgentCount == 0
        }

        let questionRows = rows.filter(\.hasQuestion)
        let activeRows = rows.filter { !$0.hasQuestion && $0.isActive }
        let otherRows = rows.filter { !$0.hasQuestion && !$0.isActive }

        return Output(
            allRows: rows,
            questionRows: questionRows,
            activeRows: activeRows,
            otherRows: otherRows,
            testRows: testRows,
            idleProjects: idleProjects,
            testSummary: summary
        )
    }
}

// MARK: - Date Formatting Helpers

enum DateFormatting {
    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let isoPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static let timeHM: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "HH:mm"
        return f
    }()

    private static let monthDay: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "M/d"
        return f
    }()

    private static let monthDayTime: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ja_JP")
        f.dateFormat = "M/d HH:mm"
        return f
    }()

    static func parseISO(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        return isoFractional.date(from: iso) ?? isoPlain.date(from: iso)
    }

    static func epochMilliseconds(fromISO iso: String?) -> Double? {
        parseISO(iso).map { $0.timeIntervalSince1970 * 1000 }
    }

    static func shortTime(fromISO iso: String?) -> String {
        guard let date = parseISO(iso) else { return "" }
        return timeHM.string(from: date)
    }

    static func shortMonthDayTime(fromISO iso: String?) -> String {
        guard let date = parseISO(iso) else { return "" }
        return monthDayTime.string(from: date)
    }

    static func relativeString(fromISO iso: String?, now: Date = Date()) -> String {
        guard let date = parseISO(iso) else { return "" }
        return relativeString(from: date, now: now)
    }

    static func relativeString(fromEpochMs ms: Double, now: Date = Date()) -> String {
        guard ms > 0 else { return "" }
        return relativeString(from: Date(timeIntervalSince1970: ms / 1000), now: now)
    }

    static func relativeString(from date: Date, now: Date = Date()) -> String {
        let diff = max(0, Int(now.timeIntervalSince(date)))
        if diff < 60 { return "たった今" }
        let mins = diff / 60
        if mins < 60 { return "\(mins)分前" }
        let hrs = mins / 60
        if hrs < 24 { return "\(hrs)時間前" }
        let days = hrs / 24
        if days < 14 { return "\(days)日前" }
        return monthDay.string(from: date)
    }
}
