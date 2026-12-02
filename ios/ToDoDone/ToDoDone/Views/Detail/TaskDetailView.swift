import SwiftUI

/// Native push detail screen for a `todoo` task:
/// 6-step pipeline indicator, segmented views (Spec / Iterations / Chat / Events),
/// and a thumb-reachable context-aware bottom action bar.
struct TaskDetailView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let taskId: String

    private enum DetailSegment: String, CaseIterable, Identifiable {
        case spec = "仕様"
        case iterations = "ループ"
        case chat = "会話"
        case logs = "ログ"
        var id: String { rawValue }
    }

    @State private var segment: DetailSegment = .spec
    @State private var isLoading = true
    @State private var showFeedbackSheet = false
    @State private var feedbackText = ""
    @State private var isSendingFeedback = false
    @State private var showDeleteConfirm = false
    @State private var isGeneratingSpec = false

    private var summaryTask: TodooTask? {
        store.tasks.first { $0.id == taskId }
    }

    private var detail: TodooTaskDetail? {
        store.activeTaskDetail?.id == taskId ? store.activeTaskDetail : nil
    }

    private var status: TodooTaskStatus {
        detail?.status ?? summaryTask?.status ?? .draft
    }

    private var titleText: String {
        detail?.title ?? summaryTask?.title ?? "タスク詳細"
    }

    private var memoText: String {
        detail?.memo ?? summaryTask?.memo ?? ""
    }

    private var sessionId: String? {
        detail?.orcaSessionId ?? summaryTask?.orcaSessionId
    }

    private var repoId: String? {
        detail?.orcaRepoId ?? summaryTask?.orcaRepoId
    }

    var body: some View {
        VStack(spacing: 0) {
            Picker("表示切替", selection: $segment) {
                ForEach(availableSegments) { seg in
                    Text(seg.rawValue).tag(seg)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(AppTheme.groupedBackground)

            if segment == .chat, let sessionId {
                OrcaSessionView(sessionId: sessionId, repoId: repoId, embedded: true)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        headerCard

                        switch segment {
                        case .spec:
                            specSection
                        case .iterations:
                            iterationsSection
                        case .chat:
                            ContentUnavailableView(
                                "Orca 会話がまだありません",
                                systemImage: "bubble.left.and.bubble.right",
                                description: Text("制作が開始されるとここにエージェントとの会話が表示されます。")
                            )
                            .padding(.top, 24)
                        case .logs:
                            logsSection
                        }
                    }
                    .padding(16)
                }
                .background(AppTheme.groupedBackground)
                .refreshable {
                    await store.loadTaskDetail(id: taskId)
                }
            }
        }
        .navigationTitle(titleText)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if let urlStr = detail?.githubUrl ?? summaryTask?.githubUrl,
                       let url = URL(string: urlStr) {
                        Link(destination: url) {
                            Label("GitHub を開く", systemImage: "safari")
                        }
                    }
                    Button {
                        Task { await generateSpecPreview() }
                    } label: {
                        Label("仕様書だけ再生成", systemImage: "doc.text.magnifyingglass")
                    }
                    .disabled(isGeneratingSpec || status.isActive)

                    if status.needsAttention {
                        Button {
                            Task { await store.dismissTaskQuestion(id: taskId) }
                        } label: {
                            Label("質問を無視", systemImage: "eye.slash")
                        }
                    }
                    Divider()
                    Button(role: .destructive) {
                        showDeleteConfirm = true
                    } label: {
                        Label("メモを削除", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if segment != .chat {
                bottomActionBar
            }
        }
        .sheet(isPresented: $showFeedbackSheet) {
            feedbackComposerSheet
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
        }
        .confirmationDialog("メモを削除しますか？", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
            Button("削除する", role: .destructive) {
                Task {
                    await store.deleteTask(id: taskId)
                    dismiss()
                }
            }
            Button("キャンセル", role: .cancel) {}
        } message: {
            Text("ローカルのリポジトリやファイルは削除されません。")
        }
        .task {
            isLoading = true
            await store.loadTaskDetail(id: taskId)
            isLoading = false
        }
    }

    private var availableSegments: [DetailSegment] {
        var segs: [DetailSegment] = [.spec, .iterations]
        if sessionId != nil { segs.append(.chat) }
        segs.append(.logs)
        return segs
    }

    // MARK: - Header & 6-step Pipeline

    private var headerCard: some View {
        let meta = StatusMeta.display(for: status)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                StatusPill(text: meta.label, tone: meta.tone, showPulse: meta.active)
                if let proj = detail?.targetOrcaRepoName ?? detail?.projectSlug ?? summaryTask?.targetOrcaRepoName ?? summaryTask?.projectSlug {
                    ProjectTag(name: proj)
                }
                Spacer()
                if let iter = detail?.currentIteration ?? summaryTask?.currentIteration,
                   let maxIter = detail?.maxIterations ?? summaryTask?.maxIterations, iter > 0 {
                    Text("Loop \(iter)/\(maxIter)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }

            // Clean 6-step progress bar
            HStack(spacing: 4) {
                ForEach(Array(StatusMeta.pipelineSteps.enumerated()), id: \.offset) { idx, label in
                    let reached = meta.stepIndex > idx
                    let current = meta.stepIndex == idx + 1 && meta.active
                    VStack(spacing: 4) {
                        Capsule()
                            .fill(reached ? (status == .done ? AppTheme.done : AppTheme.live) : AppTheme.subtleFill)
                            .frame(height: 5)
                            .opacity(current ? 0.75 : 1)
                        Text(label)
                            .font(.caption2)
                            .foregroundStyle(reached ? .primary : .tertiary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity)
                }
            }

            if let err = detail?.lastError ?? summaryTask?.lastError, !err.isEmpty {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.danger)
                    Text(err)
                        .font(.footnote)
                        .foregroundStyle(.primary)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.dangerSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
        .padding(14)
        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    // MARK: - Spec Section

    private var specSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("元のアイデアメモ")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(memoText)
                    .font(.body)
                    .textSelection(.enabled)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

            if let specMd = detail?.specMarkdown, !specMd.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("プロダクト仕様書 (SPEC.md)")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                    MarkdownTextView(source: specMd)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else if isLoading {
                ProgressView("詳細を読み込み中…")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    Text("仕様書はまだ作成されていません")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                    Button {
                        Task { await generateSpecPreview() }
                    } label: {
                        if isGeneratingSpec {
                            ProgressView().controlSize(.small)
                        } else {
                            Label("ローカル LLM で仕様書プレビューを作る", systemImage: "sparkles")
                                .font(.subheadline.weight(.semibold))
                        }
                    }
                    .buttonStyle(.bordered)
                    .disabled(isGeneratingSpec)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    // MARK: - Iterations Section

    private var iterationsSection: some View {
        let iterations = detail?.iterations ?? []
        return Group {
            if iterations.isEmpty {
                ContentUnavailableView(
                    "改善ループはまだありません",
                    systemImage: "arrow.triangle.2.circlepath",
                    description: Text("制作と自動テストが進むと、各ループの評価スコアとテスト結果がここに記録されます。")
                )
                .padding(.top, 20)
            } else {
                VStack(spacing: 12) {
                    ForEach(iterations.reversed()) { iter in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text("ループ #\(iter.iteration)")
                                    .font(.headline.monospacedDigit())
                                StatusPill(
                                    text: iter.status == "passed" ? "合格" : (iter.status == "running" ? "実行中" : iter.status),
                                    tone: iter.status == "passed" ? .done : (iter.status == "failed" ? .danger : .live)
                                )
                                Spacer()
                                if let score = iter.feedback?.score {
                                    Text("\(Int(score)) 点")
                                        .font(.subheadline.weight(.bold).monospacedDigit())
                                        .foregroundStyle(score >= 80 ? AppTheme.done : AppTheme.alertBorder)
                                }
                            }

                            if let fb = iter.feedback {
                                Text(fb.summary)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                if !fb.criteriaResults.isEmpty {
                                    VStack(alignment: .leading, spacing: 6) {
                                        ForEach(fb.criteriaResults) { crit in
                                            HStack(alignment: .top, spacing: 8) {
                                                Image(systemName: crit.met ? "checkmark.circle.fill" : "xmark.circle.fill")
                                                    .foregroundStyle(crit.met ? AppTheme.done : AppTheme.danger)
                                                    .font(.subheadline)
                                                VStack(alignment: .leading, spacing: 2) {
                                                    Text(crit.criterion)
                                                        .font(.footnote.weight(.medium))
                                                    if !crit.note.isEmpty {
                                                        Text(crit.note)
                                                            .font(.caption)
                                                            .foregroundStyle(.secondary)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    .padding(.top, 2)
                                }
                            }

                            if let report = iter.testReport, !report.commands.isEmpty {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        ForEach(report.commands) { cmd in
                                            StatusPill(
                                                text: "\(cmd.label): \(cmd.passed ? "PASS" : "FAIL")",
                                                tone: cmd.passed ? .done : .danger,
                                                monospaced: true
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                }
            }
        }
    }

    // MARK: - Logs Section

    private var logsSection: some View {
        let events = detail?.events ?? []
        return Group {
            if events.isEmpty {
                ContentUnavailableView("ログはまだありません", systemImage: "list.bullet.rectangle")
                    .padding(.top, 20)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(events.reversed()) { ev in
                        HStack(alignment: .top, spacing: 10) {
                            Circle()
                                .fill(eventColor(ev.level))
                                .frame(width: 8, height: 8)
                                .padding(.top, 6)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(ev.phase.uppercased())
                                        .font(.caption2.weight(.semibold).monospaced())
                                        .foregroundStyle(.secondary)
                                    Spacer()
                                    Text(DateFormatting.shortTime(fromISO: ev.createdAt))
                                        .font(.caption2.monospacedDigit())
                                        .foregroundStyle(.tertiary)
                                }
                                Text(ev.message)
                                    .font(.subheadline)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        if ev.id != events.first?.id {
                            Divider()
                        }
                    }
                }
                .padding(14)
                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    private func eventColor(_ level: String) -> Color {
        switch level {
        case "success": return AppTheme.done
        case "error": return AppTheme.danger
        case "warn": return AppTheme.alertBorder
        default: return AppTheme.live
        }
    }

    // MARK: - Bottom Action Bar

    private var bottomActionBar: some View {
        HStack(spacing: 10) {
            if status.isActive {
                Button(role: .destructive) {
                    Task { await store.cancelTask(id: taskId) }
                } label: {
                    Label("実行を停止", systemImage: "stop.fill")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(AppTheme.danger)
            } else {
                if status == .draft || status == .memoOnly || status == .failed {
                    Button {
                        Task { await store.startTask(id: taskId) }
                    } label: {
                        Label("今すぐ自動制作", systemImage: "play.fill")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.primaryButtonBackground)
                    .foregroundStyle(AppTheme.primaryButtonForeground)
                } else {
                    Button {
                        showFeedbackSheet = true
                    } label: {
                        Label("追加フィードバック", systemImage: "bubble.and.pencil")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.primaryButtonBackground)
                    .foregroundStyle(AppTheme.primaryButtonForeground)
                }

                if status != .done {
                    Button {
                        Task { await store.markTaskDone(id: taskId) }
                    } label: {
                        Label("完了", systemImage: "checkmark")
                            .font(.subheadline.weight(.semibold))
                            .frame(minWidth: 86, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .tint(AppTheme.done)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.regularMaterial)
        .overlay(alignment: .top) { Divider() }
    }

    private var feedbackComposerSheet: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                Text("追加の要望や直してほしい点を書くと、改善ループを再開します。")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                TextField("例: 検索結果の件数も表示してほしい", text: $feedbackText, axis: .vertical)
                    .lineLimit(4 ... 8)
                    .padding(12)
                    .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                Spacer()
            }
            .padding(16)
            .background(AppTheme.groupedBackground)
            .navigationTitle("追加フィードバック")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { showFeedbackSheet = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await submitFeedback() }
                    } label: {
                        if isSendingFeedback {
                            ProgressView()
                        } else {
                            Text("送信").fontWeight(.semibold)
                        }
                    }
                    .disabled(feedbackText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSendingFeedback)
                }
            }
        }
    }

    private func generateSpecPreview() async {
        guard !isGeneratingSpec else { return }
        isGeneratingSpec = true
        defer { isGeneratingSpec = false }
        do {
            _ = try await store.api.generateSpecOnly(id: taskId)
            await store.loadTaskDetail(id: taskId)
            Haptics.success()
            store.showToast("仕様書を作成しました", kind: .success)
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }

    private func submitFeedback() async {
        let text = feedbackText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isSendingFeedback else { return }
        isSendingFeedback = true
        defer { isSendingFeedback = false }
        do {
            try await store.sendTaskFeedback(id: taskId, feedback: text)
            feedbackText = ""
            showFeedbackSheet = false
            await store.loadTaskDetail(id: taskId)
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }
}
