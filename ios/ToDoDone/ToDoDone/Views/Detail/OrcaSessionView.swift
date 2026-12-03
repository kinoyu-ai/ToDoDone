import SwiftUI

/// Native Orca agent conversation screen (also supports launching a new session on an idle project).
struct OrcaSessionView: View {
    @Environment(AppStore.self) private var store

    let initialSessionId: String?
    let repoId: String?
    var embedded: Bool = false

    @State private var activeSessionId: String?
    @State private var transcript: OrcaSessionTranscript?
    @State private var isLoading = false
    @State private var loadError: String?
    @State private var replyText = ""
    @State private var isSending = false
    @State private var isRunningAutoTest = false
    @State private var localAutoTest: AutoTestResult?
    @State private var expandedToolGroups: Set<String> = []

    // New session launcher state
    @State private var showLaunchSheet = false
    @State private var launchAgent = "antigravity"
    @State private var launchPrompt = ""
    @State private var isLaunching = false

    init(sessionId: String?, repoId: String?, embedded: Bool = false) {
        self.initialSessionId = sessionId
        self.repoId = repoId
        self.embedded = embedded
        self._activeSessionId = State(initialValue: sessionId)
    }

    private var project: OrcaProjectSummary? {
        if let repoId {
            return store.orcaOverview.projects.first { $0.repoId == repoId }
        }
        if let sid = activeSessionId {
            return store.findAgent(sessionId: sid)?.0
        }
        return nil
    }

    private var projectSessions: [OrcaAgentSummary] {
        project?.worktrees.flatMap(\.agents) ?? []
    }

    private var currentAgent: OrcaAgentSummary? {
        guard let sid = activeSessionId else { return nil }
        return store.findAgent(sessionId: sid)?.2
    }

    private var currentState: String {
        transcript?.state ?? currentAgent?.state ?? "done"
    }

    private var autoTest: AutoTestResult? {
        localAutoTest ?? transcript?.autoTest ?? currentAgent?.autoTest
    }

    private var projectDisplayName: String {
        project?.name ?? transcript?.repo ?? "Orca"
    }

    private var sessionCommands: [ExtractedCommand] {
        let lists: [[ExtractedCommand]] = [
            transcript?.commands ?? [],
            transcript?.humanAction?.commands ?? [],
            currentAgent?.commands ?? [],
            currentAgent?.humanAction?.commands ?? [],
        ]
        var seen = Set<String>()
        var out: [ExtractedCommand] = []
        for list in lists {
            for cmd in list {
                let key = cmd.command.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if key.isEmpty || seen.contains(key) { continue }
                seen.insert(key)
                out.append(cmd)
            }
        }
        return out
    }

    private enum ChatBlock: Identifiable {
        case message(id: String, role: String, text: String)
        case tools(id: String, tools: [(name: String, state: String)])

        var id: String {
            switch self {
            case .message(let id, _, _), .tools(let id, _): return id
            }
        }
    }

    private var blocks: [ChatBlock] {
        var result: [ChatBlock] = []
        for entry in transcript?.entries ?? [] {
            if entry.kind == "tool" {
                let item = (name: entry.toolName ?? "tool", state: entry.toolState ?? "completed")
                if case .tools(let id, var list) = result.last {
                    list.append(item)
                    result[result.count - 1] = .tools(id: id, tools: list)
                } else {
                    result.append(.tools(id: "tools-\(entry.index)", tools: [item]))
                }
            } else if entry.kind == "message", let text = entry.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                result.append(.message(id: "msg-\(entry.index)", role: entry.role ?? "assistant", text: text))
            }
        }
        return result
    }

    var body: some View {
        Group {
            if let sid = activeSessionId {
                chatContent(sessionId: sid)
            } else {
                idleProjectContent
            }
        }
        .navigationTitle(embedded ? "" : projectDisplayName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !embedded {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if projectSessions.count > 1 {
                        Menu {
                            ForEach(projectSessions) { ag in
                                Button {
                                    activeSessionId = ag.orcaSessionId
                                    transcript = nil
                                    Task { await fetchTranscript(silent: false) }
                                } label: {
                                    if ag.orcaSessionId == activeSessionId {
                                        Label(ag.title.isEmpty ? ag.agent : ag.title, systemImage: "checkmark")
                                    } else {
                                        Text(ag.title.isEmpty ? ag.agent : ag.title)
                                    }
                                }
                            }
                        } label: {
                            Image(systemName: "rectangle.stack")
                        }
                        .accessibilityLabel("セッションを切替")
                    }

                    if project?.worktrees.first != nil {
                        Button {
                            launchAgent = store.settings.defaultAgent
                            showLaunchSheet = true
                        } label: {
                            Image(systemName: "square.and.pencil")
                        }
                        .accessibilityLabel("新しいセッションを開始")
                    }
                }
            }
        }
        .sheet(isPresented: $showLaunchSheet) {
            newSessionSheet
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .task(id: activeSessionId) {
            if activeSessionId == nil, let first = projectSessions.first {
                activeSessionId = first.orcaSessionId
                return
            }
            await fetchTranscript(silent: false)
            // Poll smoothly while agent is working
            while !Task.isCancelled {
                let intervalNs: UInt64 = currentState == "working" ? 4_000_000_000 : 14_000_000_000
                try? await Task.sleep(nanoseconds: intervalNs)
                guard !Task.isCancelled else { break }
                if activeSessionId != nil && store.runner.connected {
                    await fetchTranscript(silent: true)
                }
            }
        }
    }

    private func chatContent(sessionId: String) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    // Compact status & auto-test strip
                    sessionHeaderBar(sessionId: sessionId)

                    if !sessionCommands.isEmpty {
                        CommandRunnerCard(
                            sessionId: sessionId,
                            commands: sessionCommands
                        ) { formattedResult in
                            await sendDirectMessage(sessionId: sessionId, text: formattedResult)
                        }
                    }

                    if isLoading && blocks.isEmpty {
                        ProgressView("会話履歴を読み込み中…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 40)
                    } else if let loadError, blocks.isEmpty {
                        ContentUnavailableView {
                            Label("会話を読み込めませんでした", systemImage: "exclamationmark.triangle")
                        } description: {
                            Text(loadError)
                        } actions: {
                            Button("再読み込み") {
                                Task { await fetchTranscript(silent: false) }
                            }
                            .buttonStyle(.bordered)
                        }
                        .padding(.top, 24)
                    } else if blocks.isEmpty {
                        ContentUnavailableView(
                            "メッセージはまだありません",
                            systemImage: "bubble.left",
                            description: Text("下の入力欄からエージェントへ指示を送れます。")
                        )
                        .padding(.top, 24)
                    } else {
                        ForEach(blocks) { block in
                            switch block {
                            case .message(_, let role, let text):
                                messageBubble(role: role, text: text)
                            case .tools(let id, let tools):
                                toolAccordion(id: id, tools: tools)
                            }
                        }
                    }

                    Color.clear
                        .frame(height: 1)
                        .id("bottom-anchor")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
            }
            .background(AppTheme.groupedBackground)
            .refreshable {
                await fetchTranscript(silent: false)
            }
            .onChange(of: blocks.count) { _, _ in
                withAnimation(.easeOut(duration: 0.2)) {
                    proxy.scrollTo("bottom-anchor", anchor: .bottom)
                }
            }
            .safeAreaInset(edge: .bottom) {
                replyComposerBar(sessionId: sessionId)
            }
        }
    }

    private func sessionHeaderBar(sessionId: String) -> some View {
        let st = StatusMeta.orcaStateDisplay(currentState)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                StatusPill(text: st.label, tone: st.tone, showPulse: currentState == "working")
                if let agentName = transcript?.agent ?? currentAgent?.agent {
                    Text(agentName)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button {
                    Task { await runAutoTestNow(sessionId: sessionId) }
                } label: {
                    if isRunningAutoTest {
                        ProgressView().controlSize(.small)
                    } else {
                        Label("自動テスト", systemImage: "flask")
                            .font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(isRunningAutoTest || !store.runner.connected)
            }

            if let at = autoTest, let badge = StatusMeta.autoTestBadge(at) {
                HStack(spacing: 6) {
                    StatusPill(text: badge.label, tone: badge.tone)
                    if !at.summary.isEmpty {
                        Text(at.summary)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                }
            }
        }
        .padding(12)
        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func matchedAutoDecision(forUserText text: String) -> AutoDecisionRecord? {
        guard let sid = activeSessionId else { return nil }
        return store.autonomy.autoDecisions.first { dec in
            guard dec.sessionId == sid, dec.sentToOrca, let val = dec.selectedValue else { return false }
            let needle = val.trimmingCharacters(in: .whitespacesAndNewlines)
            return !needle.isEmpty && text.contains(needle)
        }
    }

    private func messageBubble(role: String, text: String) -> some View {
        let isUser = role == "user"
        let decision = isUser ? matchedAutoDecision(forUserText: text) : nil
        return HStack(alignment: .top, spacing: 6) {
            if isUser {
                Spacer(minLength: decision != nil ? 12 : 36)
                if let decision {
                    AutoBadgePopoverButton(decision: decision)
                        .padding(.top, 8)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(isUser ? "あなた" : (transcript?.agent ?? "エージェント"))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(isUser ? AppTheme.primaryButtonForeground.opacity(0.75) : .secondary)

                if isUser {
                    Text(text)
                        .font(.body)
                        .foregroundStyle(AppTheme.primaryButtonForeground)
                        .textSelection(.enabled)
                } else {
                    MarkdownTextView(source: text)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(
                isUser ? AppTheme.primaryButtonBackground : AppTheme.surfaceBackground,
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            if !isUser { Spacer(minLength: 20) }
        }
    }

    private func toolAccordion(id: String, tools: [(name: String, state: String)]) -> some View {
        let isOpen = expandedToolGroups.contains(id)
        return VStack(alignment: .leading, spacing: 6) {
            Button {
                withAnimation(.easeOut(duration: 0.16)) {
                    if isOpen {
                        expandedToolGroups.remove(id)
                    } else {
                        expandedToolGroups.insert(id)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "wrench.and.screwdriver")
                        .font(.caption2)
                    Text("ツール実行 \(tools.count) 件")
                        .font(.caption.weight(.medium).monospacedDigit())
                    Spacer()
                    Image(systemName: isOpen ? "chevron.up" : "chevron.down")
                        .font(.caption2)
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .buttonStyle(.plain)

            if isOpen {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(tools.enumerated()), id: \.offset) { _, tool in
                        HStack {
                            Text(tool.name)
                                .font(.caption.monospaced())
                            Spacer()
                            Text(tool.state)
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(10)
                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }

    private func replyComposerBar(sessionId: String) -> some View {
        let canSend = !replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending && store.runner.connected
        return HStack(alignment: .bottom, spacing: 10) {
            TextField("エージェントに指示・回答を送る…", text: $replyText, axis: .vertical)
                .lineLimit(1 ... 4)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .stroke(AppTheme.hairline.opacity(0.6), lineWidth: 1)
                )
                .disabled(isSending || !store.runner.connected)

            Button {
                Task { await sendReply(sessionId: sessionId) }
            } label: {
                if isSending {
                    ProgressView()
                        .frame(width: 36, height: 36)
                } else {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 36))
                        .foregroundStyle(canSend ? AppTheme.primaryButtonBackground : Color.secondary.opacity(0.35))
                }
            }
            .frame(width: 44, height: 44)
            .disabled(!canSend)
            .accessibilityLabel("送信")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.regularMaterial)
        .overlay(alignment: .top) { Divider() }
    }

    private var idleProjectContent: some View {
        VStack(spacing: 20) {
            ContentUnavailableView {
                Label(project?.name ?? "プロジェクト", systemImage: "folder")
            } description: {
                Text(project?.path ?? "アクティブな会話セッションがありません。")
            } actions: {
                if project?.worktrees.first != nil {
                    Button {
                        launchAgent = store.settings.defaultAgent
                        showLaunchSheet = true
                    } label: {
                        Label("新しい会話を開始", systemImage: "plus.bubble.fill")
                            .fontWeight(.semibold)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.primaryButtonBackground)
                    .foregroundStyle(AppTheme.primaryButtonForeground)
                    .disabled(!store.runner.connected)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppTheme.groupedBackground)
    }

    private var newSessionSheet: some View {
        NavigationStack {
            Form {
                Section("対象プロジェクト") {
                    Text(project?.name ?? "-")
                        .font(.headline)
                    if let path = project?.path {
                        Text(path)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }
                Section("エージェント") {
                    Picker("エージェント", selection: $launchAgent) {
                        ForEach(store.installedAgentOptions) { ag in
                            Text(ag.label).tag(ag.id)
                        }
                    }
                }
                Section("最初の指示") {
                    TextField("やってほしいことを入力…", text: $launchPrompt, axis: .vertical)
                        .lineLimit(4 ... 8)
                }
            }
            .navigationTitle("新しい会話")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { showLaunchSheet = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await launchNewSession() }
                    } label: {
                        if isLaunching { ProgressView() } else { Text("開始").fontWeight(.semibold) }
                    }
                    .disabled(launchPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isLaunching)
                }
            }
        }
    }

    private func fetchTranscript(silent: Bool) async {
        guard let sid = activeSessionId, store.runner.connected else { return }
        if !silent { isLoading = true }
        loadError = nil
        defer { if !silent { isLoading = false } }
        do {
            transcript = try await store.api.readOrcaSession(sessionId: sid, limit: 50)
        } catch {
            if !silent { loadError = error.localizedDescription }
        }
    }

    private func sendReply(sessionId: String) async {
        let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending else { return }
        await sendDirectMessage(sessionId: sessionId, text: trimmed, clearComposer: true)
    }

    private func sendDirectMessage(sessionId: String, text: String, clearComposer: Bool = false) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending else { return }
        isSending = true
        defer { isSending = false }
        let target = transcript?.replyTarget ?? currentAgent?.replyTarget ?? "orca_session_id:\(sessionId)"
        do {
            try await store.replyOrcaSession(sessionId: sessionId, message: trimmed, target: target, projectName: projectDisplayName)
            if clearComposer { replyText = "" }
            try? await Task.sleep(nanoseconds: 800_000_000)
            await fetchTranscript(silent: true)
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }

    private func runAutoTestNow(sessionId: String) async {
        guard !isRunningAutoTest else { return }
        isRunningAutoTest = true
        defer { isRunningAutoTest = false }
        if let result = await store.runAutoTest(sessionId: sessionId, projectName: projectDisplayName) {
            localAutoTest = result
        }
    }

    private func launchNewSession() async {
        guard let wt = project?.worktrees.first else { return }
        let prompt = launchPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty, !isLaunching else { return }
        isLaunching = true
        defer { isLaunching = false }
        do {
            let info = try await store.launchOrcaSession(worktreeId: wt.worktreeId, agent: launchAgent, prompt: prompt)
            launchPrompt = ""
            showLaunchSheet = false
            if let sid = info.sessionId {
                activeSessionId = sid
            }
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }
}

private struct AutoBadgePopoverButton: View {
    let decision: AutoDecisionRecord
    @State private var showPopover = false

    var body: some View {
        Button {
            Haptics.light()
            showPopover.toggle()
        } label: {
            Text("AUTO")
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .tracking(0.6)
                .foregroundStyle(showPopover ? AppTheme.primaryButtonForeground : .secondary)
                .padding(.horizontal, 6)
                .padding(.vertical, 4)
                .background(
                    showPopover ? AppTheme.primaryButtonBackground : AppTheme.surfaceBackground,
                    in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .strokeBorder(
                            showPopover ? AppTheme.primaryButtonBackground : Color.secondary.opacity(0.35),
                            lineWidth: 1
                        )
                )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("自動選択の詳細を表示")
        .popover(isPresented: $showPopover, arrowEdge: .bottom) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text("AUTO")
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(AppTheme.primaryButtonBackground, in: RoundedRectangle(cornerRadius: 4))
                            .foregroundStyle(AppTheme.primaryButtonForeground)

                        Text("信頼度 \(decision.confidence)%")
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(.secondary)

                        Spacer()
                    }

                    if let label = decision.selectedLabel, !label.isEmpty {
                        Text("選択: \(label)")
                            .font(.subheadline.weight(.semibold))
                    }

                    if !decision.reason.isEmpty {
                        Text(decision.reason)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if !decision.memoryBasis.isEmpty {
                        Divider()
                        Text("根拠になった Mem0 記憶")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Array(decision.memoryBasis.prefix(4).enumerated()), id: \.offset) { _, mem in
                                Text(mem)
                                    .font(.caption2)
                                    .foregroundStyle(.primary)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 5)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            }
                        }
                    }
                }
                .padding(14)
            }
            .frame(width: 280)
            .frame(maxHeight: 340)
            .presentationCompactAdaptation(.popover)
        }
    }
}
