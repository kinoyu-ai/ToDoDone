import SwiftUI

enum HomeRoute: Hashable {
    case task(taskId: String)
    case orcaSession(sessionId: String, repoId: String?)
    case orcaProject(repoId: String)
}

/// Pure Apple Native Home screen with Liquid Glass floating controls
/// and 1-tap launch into the Quizlet-layout Apple Question Deck.
struct HomeView: View {
    @Environment(AppStore.self) private var store
    @Binding var selectedTab: AppTab

    @State private var path = NavigationPath()
    @State private var searchText = ""
    @State private var showDoneItems = true
    @State private var showIdleProjects = false
    @State private var isQuickCaptureOpen = false
    @State private var activeQuestionDeck: QuestionDeckPayload?
    @State private var activeInboxQuestion: OrcaInboxQuestion?
    @State private var taskPendingDelete: TodooTask?

    private var board: BoardAssembler.Output { store.board }

    private var filteredQuestions: [BoardRowItem] { filterRows(board.questionRows) }
    private var filteredActive: [BoardRowItem] { filterRows(board.activeRows) }
    private var filteredOthers: [BoardRowItem] {
        filterRows(board.otherRows).filter { showDoneItems || !$0.isDone }
    }
    private var filteredInbox: [OrcaInboxQuestion] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return store.orcaOverview.inboxQuestions }
        return store.orcaOverview.inboxQuestions.filter {
            $0.subject.lowercased().contains(q) || $0.body.lowercased().contains(q)
        }
    }

    private var isCompletelyEmpty: Bool {
        filteredInbox.isEmpty && filteredQuestions.isEmpty && filteredActive.isEmpty && filteredOthers.isEmpty
    }

    private var answerableTargets: [QuestionSheetTarget] {
        filteredQuestions.compactMap(makeQuestionTarget)
    }

    var body: some View {
        NavigationStack(path: $path) {
            ZStack(alignment: .bottomTrailing) {
                List {
                    if store.connectionError != nil || !store.runner.connected {
                        Section {
                            ConnectionBannerView(
                                connectionError: store.connectionError,
                                wsConnected: store.wsConnected,
                                runner: store.runner,
                                activeURL: store.serverConfig.activeURLString,
                                onRetry: { Task { await store.refreshAll() } },
                                onOpenSettings: { selectedTab = .settings }
                            )
                        }
                    }

                    // 1. Human Action Needed (`?`)
                    if !filteredInbox.isEmpty || !filteredQuestions.isEmpty {
                        Section {
                            if answerableTargets.count > 1 {
                                Button {
                                    Haptics.light()
                                    activeQuestionDeck = QuestionDeckPayload(
                                        targets: answerableTargets,
                                        initialIndex: 0
                                    )
                                } label: {
                                    HStack(spacing: 12) {
                                        ZStack {
                                            Circle()
                                                .fill(AppTheme.accentSurface)
                                                .frame(width: 34, height: 34)
                                            Image(systemName: "rectangle.stack.fill")
                                                .font(.footnote.weight(.semibold))
                                                .foregroundStyle(AppTheme.accent)
                                        }
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text("まとめて回答する")
                                                .font(.body.weight(.semibold))
                                                .foregroundStyle(.primary)
                                            Text("\(answerableTargets.count) 件の質問を順に選択")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        Image(systemName: "chevron.right")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.tertiary)
                                    }
                                    .padding(.vertical, 3)
                                }
                                .buttonStyle(.plain)
                            }

                            ForEach(filteredInbox) { inbox in
                                Button {
                                    activeInboxQuestion = inbox
                                } label: {
                                    inboxRow(inbox)
                                }
                                .buttonStyle(.plain)
                                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                    Button {
                                        activeInboxQuestion = inbox
                                    } label: {
                                        Label("答える", systemImage: "arrowshape.turn.up.left.fill")
                                    }
                                    .tint(AppTheme.accent)
                                }
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    Button(role: .destructive) {
                                        Task { await store.dismissOrcaInbox(messageId: inbox.id) }
                                    } label: {
                                        Label("スキップ", systemImage: "eye.slash")
                                    }
                                }
                            }

                            ForEach(filteredQuestions) { row in
                                Button {
                                    openRowPrimaryAction(row)
                                } label: {
                                    BoardRowView(
                                        row: row,
                                        isTesting: row.questionSessionId.map { store.testingSessionIds.contains($0) } ?? false
                                    )
                                }
                                .buttonStyle(.plain)
                                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                    Button {
                                        openQuestionSheet(for: row)
                                    } label: {
                                        Label("回答", systemImage: "questionmark.bubble.fill")
                                    }
                                    .tint(AppTheme.accent)
                                }
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    Button(role: .destructive) {
                                        Task { await dismissRowQuestion(row) }
                                    } label: {
                                        Label("スキップ", systemImage: "eye.slash")
                                    }
                                }
                                .contextMenu {
                                    Button {
                                        openQuestionSheet(for: row)
                                    } label: {
                                        Label("質問に回答", systemImage: "questionmark.bubble")
                                    }
                                    Button {
                                        navigateToDetail(for: row)
                                    } label: {
                                        Label("詳細・会話を見る", systemImage: "doc.text.magnifyingglass")
                                    }
                                    if let sid = row.questionSessionId {
                                        Button {
                                            Task {
                                                _ = await store.runAutoTest(sessionId: sid, projectName: row.projectLabel ?? "Orca")
                                            }
                                        } label: {
                                            Label("自動テストを実行", systemImage: "flask")
                                        }
                                    }
                                    Divider()
                                    Button(role: .destructive) {
                                        Task { await dismissRowQuestion(row) }
                                    } label: {
                                        Label("スキップ", systemImage: "eye.slash")
                                    }
                                }
                            }
                        } header: {
                            HStack(spacing: 6) {
                                Circle()
                                    .fill(AppTheme.alert)
                                    .frame(width: 7, height: 7)
                                Text("要対応 (\(filteredInbox.count + filteredQuestions.count))")
                            }
                        }
                    }

                    // 2. Live Autonomous Progress
                    if !filteredActive.isEmpty {
                        Section {
                            ForEach(filteredActive) { row in
                                Button {
                                    navigateToDetail(for: row)
                                } label: {
                                    BoardRowView(
                                        row: row,
                                        isTesting: row.questionSessionId.map { store.testingSessionIds.contains($0) } ?? false
                                    )
                                }
                                .buttonStyle(.plain)
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    if let task = row.task, task.status.isActive {
                                        Button(role: .destructive) {
                                            Task { await store.cancelTask(id: task.id) }
                                        } label: {
                                            Label("停止", systemImage: "stop.circle")
                                        }
                                    } else if let sid = row.questionSessionId {
                                        Button {
                                            Task {
                                                _ = await store.runAutoTest(sessionId: sid, projectName: row.projectLabel ?? "Orca")
                                            }
                                        } label: {
                                            Label("再テスト", systemImage: "flask")
                                        }
                                        .tint(AppTheme.accent)
                                    }
                                }
                            }
                        } header: {
                            HStack(spacing: 6) {
                                LivePulseDot(color: AppTheme.live, size: 7)
                                Text("進行中 (\(filteredActive.count))")
                            }
                        }
                    }

                    // 3. Memos & Done Items
                    if !filteredOthers.isEmpty || (!showDoneItems && board.otherRows.contains(where: \.isDone)) {
                        Section {
                            ForEach(filteredOthers) { row in
                                Button {
                                    navigateToDetail(for: row)
                                } label: {
                                    BoardRowView(
                                        row: row,
                                        isTesting: row.questionSessionId.map { store.testingSessionIds.contains($0) } ?? false
                                    )
                                }
                                .buttonStyle(.plain)
                                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                    if let task = row.task {
                                        if task.status == .done {
                                            Button {
                                                Task { await store.startTask(id: task.id) }
                                            } label: {
                                                Label("再実行", systemImage: "play.fill")
                                            }
                                            .tint(AppTheme.accent)
                                        } else {
                                            Button {
                                                Task { await store.markTaskDone(id: task.id) }
                                            } label: {
                                                Label("完了", systemImage: "checkmark.circle.fill")
                                            }
                                            .tint(AppTheme.done)
                                        }
                                    } else if let sid = row.questionSessionId {
                                        Button {
                                            Task {
                                                _ = await store.runAutoTest(sessionId: sid, projectName: row.projectLabel ?? "Orca")
                                            }
                                        } label: {
                                            Label("再テスト", systemImage: "flask")
                                        }
                                        .tint(AppTheme.accent)
                                    }
                                }
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    if let task = row.task {
                                        Button(role: .destructive) {
                                            taskPendingDelete = task
                                        } label: {
                                            Label("削除", systemImage: "trash")
                                        }
                                    }
                                }
                            }
                        } header: {
                            HStack {
                                Text("メモ・完了")
                                Spacer()
                                if board.otherRows.contains(where: \.isDone) {
                                    Button(showDoneItems ? "完了を隠す" : "完了を表示") {
                                        withAnimation(.easeOut(duration: 0.18)) {
                                            showDoneItems.toggle()
                                        }
                                    }
                                    .font(.caption.weight(.medium))
                                    .textCase(nil)
                                }
                            }
                        }
                    }

                    if isCompletelyEmpty && !store.isBootstrapping {
                        Section {
                            ContentUnavailableView {
                                Label(
                                    searchText.isEmpty ? "メモはまだありません" : "一致する項目がありません",
                                    systemImage: searchText.isEmpty ? "note.text.badge.plus" : "magnifyingglass"
                                )
                            } description: {
                                Text(
                                    searchText.isEmpty
                                        ? "右下の ＋ からアイデアを1行メモすると、仕様作成から制作・自動テストまで自動で進みます。"
                                        : "別のキーワードで検索してみてください。"
                                )
                            }
                            .padding(.vertical, 16)
                        }
                        .listRowBackground(Color.clear)
                    }

                    // 4. Collapsible Idle Orca Projects
                    if !board.idleProjects.isEmpty {
                        Section {
                            DisclosureGroup(isExpanded: $showIdleProjects) {
                                ForEach(board.idleProjects) { proj in
                                    Button {
                                        path.append(HomeRoute.orcaProject(repoId: proj.repoId))
                                    } label: {
                                        HStack(spacing: 10) {
                                            Image(systemName: "folder.fill")
                                                .foregroundStyle(AppTheme.accent)
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(proj.name)
                                                    .font(.subheadline.weight(.medium))
                                                    .foregroundStyle(.primary)
                                                Text(proj.path)
                                                    .font(.caption2.monospaced())
                                                    .foregroundStyle(.tertiary)
                                                    .lineLimit(1)
                                            }
                                            Spacer()
                                            Image(systemName: "chevron.right")
                                                .font(.caption.weight(.semibold))
                                                .foregroundStyle(.tertiary)
                                        }
                                        .padding(.vertical, 2)
                                    }
                                    .buttonStyle(.plain)
                                }
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: "folder")
                                        .foregroundStyle(.secondary)
                                    Text("待機中のプロジェクト")
                                        .font(.subheadline.weight(.medium))
                                    Spacer()
                                    Text("\(board.idleProjects.count)")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    Color.clear
                        .frame(height: 76)
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
                .listStyle(.insetGrouped)
                .searchable(text: $searchText, prompt: "メモ・プロジェクトを検索")
                .refreshable {
                    await store.refreshAll()
                }

                // Floating Apple Liquid Glass `+` Compose Control
                Button {
                    Haptics.medium()
                    isQuickCaptureOpen = true
                } label: {
                    Image(systemName: "plus")
                        .font(.title2.weight(.semibold))
                        .foregroundStyle(AppTheme.accent)
                        .frame(width: 58, height: 58)
                        .liquidGlass(in: Circle(), interactive: true, prominent: true)
                }
                .buttonStyle(.plain)
                .padding(.trailing, 20)
                .padding(.bottom, 18)
                .accessibilityLabel("新しいメモを追加")
            }
            .navigationTitle("todoo")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    connectionStatusPill
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        Task { await store.toggleAutoDetect() }
                    } label: {
                        Image(systemName: store.settings.autoDetectEnabled ? "bolt.fill" : "bolt.slash")
                            .foregroundStyle(store.settings.autoDetectEnabled ? AppTheme.accent : .secondary)
                    }
                    .accessibilityLabel(store.settings.autoDetectEnabled ? "自動検知オン" : "自動検知オフ")

                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        if store.isRefreshingOrca {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .accessibilityLabel("最新状態を取得")
                }
            }
            .navigationDestination(for: HomeRoute.self) { route in
                switch route {
                case .task(let taskId):
                    TaskDetailView(taskId: taskId)
                case .orcaSession(let sessionId, let repoId):
                    OrcaSessionView(sessionId: sessionId, repoId: repoId)
                case .orcaProject(let repoId):
                    OrcaSessionView(sessionId: nil, repoId: repoId)
                }
            }
            .sheet(isPresented: $isQuickCaptureOpen) {
                QuickCaptureSheet()
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .sheet(item: $activeQuestionDeck) { deck in
                QuestionActionSheet(
                    targets: deck.targets,
                    initialIndex: deck.initialIndex
                ) { sessionId, repoId in
                    path.append(HomeRoute.orcaSession(sessionId: sessionId, repoId: repoId))
                }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
            }
            .sheet(item: $activeInboxQuestion) { q in
                InboxQuestionSheet(question: q)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .confirmationDialog(
                "メモを削除しますか？",
                isPresented: Binding(
                    get: { taskPendingDelete != nil },
                    set: { if !$0 { taskPendingDelete = nil } }
                ),
                titleVisibility: .visible
            ) {
                if let task = taskPendingDelete {
                    Button("削除する", role: .destructive) {
                        Task { await store.deleteTask(id: task.id) }
                    }
                }
                Button("キャンセル", role: .cancel) {}
            } message: {
                if let task = taskPendingDelete {
                    Text("「\(task.title)」を削除します。ローカルのファイルやリポジトリは消えません。")
                }
            }
        }
    }

    private var connectionStatusPill: some View {
        Button {
            if store.connectionError != nil {
                selectedTab = .settings
            } else {
                Task { await store.refreshAll() }
            }
        } label: {
            HStack(spacing: 6) {
                LivePulseDot(
                    color: store.connectionError != nil
                        ? AppTheme.danger
                        : (store.runner.connected && store.wsConnected ? AppTheme.done : AppTheme.alert),
                    size: 7,
                    animate: store.wsConnected && store.runner.connected
                )
                Text(statusPillLabel)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.primary)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .liquidGlass(in: Capsule(), interactive: true)
        }
        .buttonStyle(.plain)
    }

    private var statusPillLabel: String {
        if store.connectionError != nil { return "未接続" }
        if store.runner.connected {
            return store.runner.hostname ?? "オンライン"
        }
        return store.wsConnected ? "待機中" : "接続中…"
    }

    private func inboxRow(_ inbox: OrcaInboxQuestion) -> some View {
        HStack(alignment: .center, spacing: 12) {
            RowStatusGlyph(kind: .question(isDeviceAction: false))
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(inbox.subject.isEmpty ? "Orca からの質問" : inbox.subject)
                        .font(.body.weight(.semibold))
                        .lineLimit(2)
                    Spacer(minLength: 4)
                    Text(DateFormatting.relativeString(fromISO: inbox.createdAt))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.tertiary)
                }
                Text(inbox.body)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Text("インボックス")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(AppTheme.alert)
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }

    private func filterRows(_ rows: [BoardRowItem]) -> [BoardRowItem] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return rows }
        return rows.filter { row in
            let fields = [
                row.displayTitle,
                row.previewSubtitle,
                row.projectLabel,
                row.task?.memo,
                row.agent?.lastAssistantMessage,
                row.agent?.autoTest?.summary,
            ].compactMap { $0?.lowercased() }
            return fields.contains { $0.contains(q) }
        }
    }

    private func openRowPrimaryAction(_ row: BoardRowItem) {
        if row.hasQuestion && row.questionSessionId != nil {
            openQuestionSheet(for: row)
        } else {
            navigateToDetail(for: row)
        }
    }

    private func makeQuestionTarget(for row: BoardRowItem) -> QuestionSheetTarget? {
        guard let sid = row.questionSessionId else { return nil }
        return QuestionSheetTarget(
            sessionId: sid,
            replyTarget: row.questionReplyTarget,
            projectName: row.projectLabel ?? "Orca",
            repoId: row.project?.repoId ?? row.task?.orcaRepoId,
            taskId: row.task?.id,
            initialQuestion: row.agent?.extractedQuestion,
            initialAction: row.agent?.humanAction,
            initialAutoTest: row.agent?.autoTest,
            initialCommands: row.agent?.commands ?? row.agent?.humanAction?.commands ?? [],
            fallbackMessage: row.agent?.lastAssistantMessage ?? row.task?.lastError
        )
    }

    private func openQuestionSheet(for row: BoardRowItem) {
        guard let target = makeQuestionTarget(for: row) else {
            navigateToDetail(for: row)
            return
        }
        Haptics.light()
        let queue = answerableTargets
        if let idx = queue.firstIndex(where: { $0.sessionId == target.sessionId }) {
            activeQuestionDeck = QuestionDeckPayload(targets: queue, initialIndex: idx)
        } else {
            activeQuestionDeck = QuestionDeckPayload(targets: [target], initialIndex: 0)
        }
    }

    private func navigateToDetail(for row: BoardRowItem) {
        if let task = row.task {
            path.append(HomeRoute.task(taskId: task.id))
        } else if let sid = row.questionSessionId {
            path.append(HomeRoute.orcaSession(sessionId: sid, repoId: row.project?.repoId))
        } else if let repoId = row.project?.repoId {
            path.append(HomeRoute.orcaProject(repoId: repoId))
        }
    }

    private func dismissRowQuestion(_ row: BoardRowItem) async {
        if let task = row.task {
            await store.dismissTaskQuestion(id: task.id)
        } else if let sid = row.questionSessionId {
            await store.dismissOrcaSession(sessionId: sid)
        }
    }
}
