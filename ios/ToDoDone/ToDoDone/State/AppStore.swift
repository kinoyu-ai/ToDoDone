import Foundation
import Observation
import SwiftUI

struct ToastMessage: Identifiable, Equatable {
    enum Kind {
        case info
        case success
        case error
    }

    let id = UUID()
    let text: String
    let kind: Kind
}

@MainActor
@Observable
final class AppStore {
    // MARK: - Live Server Data
    var tasks: [TodooTask] = []
    var runner: RunnerStatus = .empty
    var settings: AppSettings = .default
    var orcaOverview: OrcaOverview = .empty
    var autonomy: AutonomyOverview = .empty

    // MARK: - Mem0 Data
    var mem0Health: Mem0HealthStatus?
    var memories: [Mem0MemoryItem] = []
    var isLoadingMemories = false

    // MARK: - Connection & UI State
    var serverConfig: ServerConfiguration
    var appearance: AppAppearance
    var wsConnected = false
    var isBootstrapping = false
    var isRefreshingOrca = false
    var connectionError: String?
    var testingSessionIds: Set<String> = []
    var toast: ToastMessage?

    // Active detail cache (receives live iteration & event stream)
    var activeTaskDetail: TodooTaskDetail?

    // MARK: - Internals
    let api: APIClient
    private let ws = LiveWebSocketClient()
    private var toastDismissTask: Task<Void, Never>?

    init() {
        let loaded = ServerConfiguration.load()
        self.serverConfig = loaded
        self.appearance = ServerConfiguration.loadAppearance()
        self.api = APIClient(baseURLString: loaded.activeURLString)

        ws.onConnectionChanged = { [weak self] connected in
            guard let self else { return }
            self.wsConnected = connected
            if connected {
                self.connectionError = nil
            }
        }
        ws.onMessage = { [weak self] msg in
            self?.handleWsMessage(msg)
        }
    }

    // MARK: - Derived Board State

    var board: BoardAssembler.Output {
        BoardAssembler.build(tasks: tasks, overview: orcaOverview, settings: settings)
    }

    var pendingAttentionCount: Int {
        board.questionRows.count + orcaOverview.inboxQuestions.count
    }

    var activeProposalCount: Int {
        autonomy.proposals.filter { $0.status != "dismissed" && $0.status != "applied" }.count
    }

    var selectableProjects: [OrcaProjectSummary] {
        orcaOverview.projects.filter { !($0.name == "~" && $0.totalAgentCount == 0) }
    }

    var installedAgentOptions: [InstalledAgentInfo] {
        if !runner.installedAgents.isEmpty {
            return runner.installedAgents
        }
        return [
            InstalledAgentInfo(id: "antigravity", label: "Antigravity", isDefault: true),
            InstalledAgentInfo(id: "claude", label: "Claude", isDefault: false),
            InstalledAgentInfo(id: "codex", label: "Codex", isDefault: false),
        ]
    }

    // MARK: - Lifecycle & Connection

    func startLiveConnection() async {
        await api.setBaseURL(serverConfig.activeURLString)
        await bootstrapWithOptionalFallback()
        connectWebSocket()
        await refreshMem0Health()
    }

    func handleScenePhaseChange(_ phase: ScenePhase) {
        switch phase {
        case .active:
            connectWebSocket()
            Task {
                await refreshAll(silent: true)
            }
        case .background:
            ws.stop()
        default:
            break
        }
    }

    func applyServerConfiguration(_ next: ServerConfiguration) async {
        serverConfig = next
        next.save()
        connectionError = nil
        ws.stop()
        await api.setBaseURL(next.activeURLString)
        await bootstrapWithOptionalFallback()
        connectWebSocket()
        await refreshMem0Health()
    }

    func setAppearance(_ next: AppAppearance) {
        appearance = next
        ServerConfiguration.saveAppearance(next)
    }

    private func connectWebSocket() {
        guard let url = serverConfig.activeWebSocketURL else { return }
        ws.start(url: url)
    }

    private func bootstrapWithOptionalFallback() async {
        isBootstrapping = true
        defer { isBootstrapping = false }

        do {
            let boot = try await api.bootstrap(timeout: 7)
            applyBootstrap(boot)
            connectionError = nil
            return
        } catch {
            // Try automatic LAN <-> Tailscale fallback when enabled
            if let fallbackURL = serverConfig.fallbackURLString,
               let altPreset = serverConfig.preset.alternate {
                do {
                    let (_, _) = try await api.checkHealth(overrideBaseURL: fallbackURL, timeout: 4)
                    var switched = serverConfig
                    switched.preset = altPreset
                    serverConfig = switched
                    switched.save()
                    await api.setBaseURL(switched.activeURLString)
                    let boot = try await api.bootstrap(timeout: 8)
                    applyBootstrap(boot)
                    connectionError = nil
                    showToast("\(altPreset.shortLabel) へ自動で切り替えました", kind: .info)
                    return
                } catch {
                    // Fall through to primary error
                }
            }
            connectionError = error.localizedDescription
        }
    }

    private func applyBootstrap(_ boot: BootstrapResponse) {
        tasks = boot.tasks
        runner = boot.runner
        settings = boot.settings
        orcaOverview = boot.orcaOverview
        if let aut = boot.autonomy {
            autonomy = aut
        }
    }

    func refreshAll(silent: Bool = false) async {
        isRefreshingOrca = true
        defer { isRefreshingOrca = false }
        do {
            let boot = try await api.bootstrap(timeout: 10)
            applyBootstrap(boot)
            connectionError = nil
            if runner.connected {
                if let fresh = try? await api.refreshOrcaOverview() {
                    orcaOverview = fresh
                }
            }
            await refreshMem0Health()
        } catch {
            connectionError = error.localizedDescription
            if !silent {
                showToast(error.localizedDescription, kind: .error)
            }
        }
    }

    // MARK: - Task Mutations

    func createMemo(_ payload: CreateTaskPayload) async throws {
        let created = try await api.createTask(payload)
        upsertTask(created)
        Haptics.success()
        let label = created.targetOrcaRepoName.map { "「\($0)」" } ?? "新規プロジェクト"
        if created.detectAfter != nil && settings.autoDetectEnabled {
            showToast("\(label)に追加（\(settings.autoDetectDelaySeconds)秒後に自動開始）", kind: .success)
        } else {
            showToast("\(label)にメモを追加しました", kind: .success)
        }
    }

    func loadTaskDetail(id: String) async {
        do {
            let detail = try await api.getTaskDetail(id: id)
            activeTaskDetail = detail
        } catch {
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func startTask(id: String, specOnly: Bool = false) async {
        do {
            let updated = try await api.startTask(id: id, specOnly: specOnly)
            upsertTask(updated)
            Haptics.medium()
            showToast(specOnly ? "仕様プレビューを開始しました" : "自動制作をキューに追加しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func cancelTask(id: String) async {
        do {
            let updated = try await api.cancelTask(id: id)
            upsertTask(updated)
            Haptics.warning()
            showToast("タスクを停止しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func markTaskDone(id: String) async {
        do {
            let updated = try await api.markTaskDone(id: id)
            upsertTask(updated)
            Haptics.success()
            showToast("完了にしました", kind: .success)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func deleteTask(id: String) async {
        do {
            try await api.deleteTask(id: id)
            tasks.removeAll { $0.id == id }
            if activeTaskDetail?.id == id { activeTaskDetail = nil }
            Haptics.light()
            showToast("メモを削除しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func sendTaskFeedback(id: String, feedback: String) async throws {
        let updated = try await api.sendTaskFeedback(id: id, feedback: feedback)
        upsertTask(updated)
        Haptics.success()
        showToast("追加フィードバックを送信しました", kind: .success)
    }

    func dismissTaskQuestion(id: String) async {
        do {
            let res = try await api.dismissTaskQuestion(id: id)
            upsertTask(res.task)
            orcaOverview = res.overview
            Haptics.light()
            showToast("質問を無視しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    // MARK: - Orca Actions

    func dismissOrcaSession(sessionId: String) async {
        do {
            let overview = try await api.dismissOrcaSession(sessionId: sessionId)
            orcaOverview = overview
            Haptics.light()
            showToast("質問を無視しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func replyOrcaSession(sessionId: String, message: String, target: String?, projectName: String) async throws {
        _ = try await api.replyOrcaSession(sessionId: sessionId, message: message, target: target)
        Haptics.success()
        showToast("\(projectName) へ回答を送信しました", kind: .success)
        Task {
            try? await Task.sleep(nanoseconds: 900_000_000)
            if let fresh = try? await api.refreshOrcaOverview() {
                orcaOverview = fresh
            }
        }
    }

    func replyOrcaInbox(messageId: String, message: String) async throws {
        _ = try await api.replyOrcaInbox(messageId: messageId, message: message)
        Haptics.success()
        showToast("質問に返信しました", kind: .success)
        if let fresh = try? await api.refreshOrcaOverview() {
            orcaOverview = fresh
        }
    }

    func dismissOrcaInbox(messageId: String) async {
        do {
            let overview = try await api.dismissOrcaInbox(messageId: messageId)
            orcaOverview = overview
            Haptics.light()
            showToast("インボックス質問を無視しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func runAutoTest(sessionId: String, projectName: String) async -> AutoTestResult? {
        guard !testingSessionIds.contains(sessionId) else { return nil }
        testingSessionIds.insert(sessionId)
        defer { testingSessionIds.remove(sessionId) }
        Haptics.light()
        do {
            let res = try await api.runOrcaSessionAutoTest(sessionId: sessionId, allowAutoReport: true)
            orcaOverview = res.overview
            switch res.autoTest.status {
            case .passed:
                Haptics.success()
                showToast("\(projectName): 自動テスト合格", kind: .success)
            case .bugFound:
                Haptics.warning()
                let msg = res.autoTest.reportedToOrca
                    ? "\(projectName): バグ検出 → Orca へ報告済"
                    : "\(projectName): バグを検出しました"
                showToast(msg, kind: .error)
            default:
                showToast(res.autoTest.judgmentReason.isEmpty ? "自動テスト完了" : res.autoTest.judgmentReason, kind: .info)
            }
            return res.autoTest
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
            return nil
        }
    }

    func runSessionCommand(
        sessionId: String,
        command: String,
        shell: String? = nil
    ) async -> CommandExecutionResult? {
        do {
            let result = try await api.runOrcaSessionCommand(
                sessionId: sessionId,
                command: command,
                shell: shell
            )
            if result.passed {
                Haptics.success()
                let secs = String(format: "%.1f", result.durationMs / 1000.0)
                showToast("コマンド実行成功 (\(secs)s)", kind: .success)
            } else {
                Haptics.warning()
                let codeStr = result.timedOut ? "timeout" : (result.exitCode.map(String.init) ?? "err")
                showToast("コマンド失敗 (\(codeStr))", kind: .error)
            }
            return result
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
            return nil
        }
    }

    func launchOrcaSession(worktreeId: String, agent: String, prompt: String) async throws -> OrcaLaunchInfo {
        let info = try await api.launchOrcaSession(worktreeId: worktreeId, agent: agent, prompt: prompt)
        Haptics.success()
        showToast("新しい \(agent) セッションを起動しました", kind: .success)
        if let fresh = try? await api.refreshOrcaOverview() {
            orcaOverview = fresh
        }
        return info
    }

    // MARK: - Settings Actions

    func toggleAutoDetect() async {
        let next = !settings.autoDetectEnabled
        do {
            let updated = try await api.updateAutoDetect(enabled: next)
            settings = updated
            Haptics.light()
            showToast(next ? "自動検知をオンにしました" : "自動検知を一時停止しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func saveSettings(_ draft: AppSettings) async throws {
        let updated = try await api.updateSettings(draft)
        settings = updated
        Haptics.success()
        showToast("設定を保存しました", kind: .success)
        await refreshMem0Health()
    }

    func refreshRunner() async {
        do {
            let res = try await api.refreshRunner()
            runner = res.runner
            if let ov = res.orcaOverview {
                orcaOverview = ov
            }
            Haptics.light()
            showToast("Runner と Orca 情報を再取得しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    // MARK: - Mem0 Memory Actions

    func refreshMem0Health() async {
        if let health = try? await api.getMem0Health() {
            mem0Health = health
        }
    }

    func loadMemories(query: String = "") async {
        isLoadingMemories = true
        defer { isLoadingMemories = false }
        do {
            let res = try await api.getMemories(query: query)
            mem0Health = res.health
            memories = res.memories
        } catch {
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func addMemory(text: String, project: String?, infer: Bool) async throws {
        let res = try await api.addMemory(text: text, project: project, infer: infer)
        mem0Health = res.health
        Haptics.success()
        showToast("Mem0 に記憶を追加しました", kind: .success)
        await loadMemories()
    }

    func deleteMemory(id: String) async {
        do {
            let res = try await api.deleteMemory(id: id)
            mem0Health = res.health
            memories.removeAll { $0.id == id }
            Haptics.light()
            showToast("記憶を削除しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func clearAllMemories() async {
        do {
            let res = try await api.clearMemories()
            mem0Health = res.health
            memories = []
            Haptics.warning()
            showToast("すべての記憶を削除しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    // MARK: - Autonomy Actions

    func refreshAutonomy() async {
        if let fresh = try? await api.getAutonomy() {
            autonomy = fresh
        }
    }

    func triggerDistillation(force: Bool = false) async {
        do {
            let updated = try await api.triggerDistillation(force: force)
            autonomy = updated
            Haptics.medium()
            showToast("Orca / Antigravity 対話の Mem0 蒸留を開始しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func generateProposals(count: Int = 3) async {
        do {
            let updated = try await api.generateProposals(count: count)
            autonomy = updated
            Haptics.medium()
            showToast("Mem0 の記憶から改善案と自動選択を生成しています…", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func selectProposalOption(proposalId: String, optionId: String) async {
        do {
            let updated = try await api.selectProposalOption(proposalId: proposalId, optionId: optionId)
            autonomy = updated
            Haptics.light()
            showToast("選択案を切り替えました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func executeProposal(proposalId: String) async {
        do {
            let res = try await api.executeProposal(proposalId: proposalId)
            autonomy = res.autonomy
            upsertTask(res.task)
            Haptics.success()
            showToast("「\(res.proposal.title)」を Orca 実行キューに追加しました", kind: .success)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func dismissProposal(proposalId: String) async {
        do {
            let updated = try await api.dismissProposal(proposalId: proposalId)
            autonomy = updated
            Haptics.light()
            showToast("改善案を見送りました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func deleteProposal(proposalId: String) async {
        do {
            let updated = try await api.deleteProposal(proposalId: proposalId)
            autonomy = updated
            Haptics.light()
            showToast("改善案を削除しました", kind: .info)
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    func autoSelectOrcaSession(sessionId: String, sendNow: Bool = true) async {
        do {
            let res = try await api.autoSelectOrcaSession(sessionId: sessionId, sendNow: sendNow)
            autonomy = res.autonomy
            orcaOverview = res.overview
            Haptics.success()
            if let dec = res.decision, dec.sentToOrca {
                showToast("「\(dec.selectedLabel ?? "最適案")」を自動選択・送信しました", kind: .success)
            } else {
                showToast("Mem0 の自動選択候補を更新しました", kind: .info)
            }
        } catch {
            Haptics.error()
            showToast(error.localizedDescription, kind: .error)
        }
    }

    // MARK: - Toast

    func showToast(_ text: String, kind: ToastMessage.Kind = .info) {
        toastDismissTask?.cancel()
        let msg = ToastMessage(text: text, kind: kind)
        withAnimation(.easeOut(duration: 0.2)) {
            toast = msg
        }
        toastDismissTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_400_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.2)) {
                if self?.toast?.id == msg.id {
                    self?.toast = nil
                }
            }
        }
    }

    // MARK: - WebSocket Message Handling

    private func handleWsMessage(_ message: UiWsMessage) {
        switch message {
        case .snapshot(let tasks, let runner, let settings, let orcaOverview, let autonomy):
            self.tasks = tasks
            self.runner = runner
            self.settings = settings
            self.orcaOverview = orcaOverview
            if let autonomy {
                self.autonomy = autonomy
            }
        case .taskUpdated(let task):
            upsertTask(task)
        case .taskDeleted(let taskId):
            tasks.removeAll { $0.id == taskId }
            if activeTaskDetail?.id == taskId { activeTaskDetail = nil }
        case .iterationUpdated(let iteration):
            guard var detail = activeTaskDetail, detail.id == iteration.taskId else { return }
            if let idx = detail.iterations.firstIndex(where: { $0.id == iteration.id }) {
                detail.iterations[idx] = iteration
            } else {
                detail.iterations.append(iteration)
            }
            activeTaskDetail = detail
        case .taskEvent(let event):
            guard var detail = activeTaskDetail, detail.id == event.taskId else { return }
            if !detail.events.contains(where: { $0.id == event.id }) {
                detail.events.append(event)
                if detail.events.count > 300 {
                    detail.events = Array(detail.events.suffix(300))
                }
                activeTaskDetail = detail
            }
        case .runnerStatus(let runner):
            self.runner = runner
        case .orcaOverview(let overview):
            self.orcaOverview = overview
        case .settingsUpdated(let settings):
            self.settings = settings
        case .autonomyUpdated(let autonomy):
            self.autonomy = autonomy
            if !autonomy.distillation.running {
                Task { await refreshMem0Health() }
            }
        case .unknown:
            break
        }
    }

    private func upsertTask(_ task: TodooTask) {
        if let idx = tasks.firstIndex(where: { $0.id == task.id }) {
            tasks[idx] = task
        } else {
            tasks.insert(task, at: 0)
        }
        if var detail = activeTaskDetail, detail.id == task.id {
            detail.merge(task: task)
            activeTaskDetail = detail
        }
    }

    func findAgent(sessionId: String) -> (OrcaProjectSummary, OrcaWorktreeSummary, OrcaAgentSummary)? {
        for proj in orcaOverview.projects {
            for wt in proj.worktrees {
                if let agent = wt.agents.first(where: { $0.orcaSessionId == sessionId }) {
                    return (proj, wt, agent)
                }
            }
        }
        return nil
    }
}
