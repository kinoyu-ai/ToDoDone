import SwiftUI

struct QuestionSheetTarget: Identifiable, Hashable {
    var id: String { sessionId }
    let sessionId: String
    let replyTarget: String?
    let projectName: String
    let repoId: String?
    let taskId: String?
    let initialQuestion: ExtractedQuestion?
    let initialAction: HumanActionPlan?
    let initialAutoTest: AutoTestResult?
    let initialCommands: [ExtractedCommand]
    let fallbackMessage: String?
}

struct QuestionDeckPayload: Identifiable, Hashable {
    var id: String {
        "\(initialIndex)-\(targets.map(\.sessionId).joined(separator: ","))"
    }
    let targets: [QuestionSheetTarget]
    let initialIndex: Int
}

/// Quizlet Learn Mode spatial layout dressed 100% in Apple Native + Liquid Glass visuals:
/// 1. Top progress rail (`1 / N`) + step controls when multiple questions are queued.
/// 2. Calm, spacious Apple Prompt Card (project context, headline, summary, optional steps/commands).
/// 3. Symmetrical Quizlet numbered choice grid (`1`, `2`, `3`, `4`) in pure Apple elevated tiles.
/// 4. Floating Liquid Glass custom reply capsule dock at the bottom.
struct QuestionActionSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let targets: [QuestionSheetTarget]
    let onOpenFullChat: (String, String?) -> Void

    @State private var remainingTargets: [QuestionSheetTarget]
    @State private var currentIndex: Int

    @State private var transcript: OrcaSessionTranscript?
    @State private var manualAction: HumanActionPlan?
    @State private var manualAutoTest: AutoTestResult?
    @State private var isLoadingTranscript = false
    @State private var isAnalyzing = false
    @State private var isTesting = false
    @State private var isSending = false
    @State private var selectedOptionIndex: Int?
    @State private var checkedSteps: Set<Int> = []
    @State private var customReply = ""
    @State private var errorMessage: String?

    init(
        target: QuestionSheetTarget,
        onOpenFullChat: @escaping (String, String?) -> Void
    ) {
        self.init(targets: [target], initialIndex: 0, onOpenFullChat: onOpenFullChat)
    }

    init(
        targets: [QuestionSheetTarget],
        initialIndex: Int = 0,
        onOpenFullChat: @escaping (String, String?) -> Void
    ) {
        self.targets = targets
        self.onOpenFullChat = onOpenFullChat
        self._remainingTargets = State(initialValue: targets)
        let safeIdx = targets.isEmpty ? 0 : max(0, min(initialIndex, targets.count - 1))
        self._currentIndex = State(initialValue: safeIdx)
    }

    private var target: QuestionSheetTarget? {
        guard !remainingTargets.isEmpty else { return nil }
        let idx = max(0, min(currentIndex, remainingTargets.count - 1))
        return remainingTargets[idx]
    }

    private var actionPlan: HumanActionPlan? {
        guard let target else { return nil }
        let candidates = [manualAction, transcript?.humanAction, target.initialAction].compactMap { $0 }
        return candidates.first(where: { $0.source == "llm" }) ?? candidates.first
    }

    private var autoTest: AutoTestResult? {
        guard let target else { return nil }
        return manualAutoTest ?? transcript?.autoTest ?? target.initialAutoTest
    }

    private var effectiveQuestion: ExtractedQuestion? {
        guard let target else { return nil }
        return transcript?.extractedQuestion ?? target.initialQuestion
    }

    private var lastAssistantText: String {
        if let msg = transcript?.entries.reversed().first(where: { $0.kind == "message" && $0.role == "assistant" && !($0.text ?? "").isEmpty })?.text {
            return msg
        }
        return target?.fallbackMessage ?? ""
    }

    private var actionKind: HumanActionKind {
        actionPlan?.kind ?? .question
    }

    private var headline: String {
        guard let target else { return "確認" }
        if let h = actionPlan?.headline, !h.isEmpty { return h }
        return "\(target.projectName) からの確認"
    }

    private var summary: String {
        if let s = actionPlan?.summary, !s.isEmpty { return s }
        if let s = effectiveQuestion?.summary, !s.isEmpty { return s }
        if !lastAssistantText.isEmpty { return String(lastAssistantText.prefix(280)) }
        return "確認・選択が必要です"
    }

    private var steps: [HumanActionStep] {
        actionPlan?.steps ?? []
    }

    private var runnableCommands: [ExtractedCommand] {
        guard let target else { return [] }
        let lists: [[ExtractedCommand]] = [
            transcript?.commands ?? [],
            actionPlan?.commands ?? [],
            target.initialCommands,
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

    private var options: [ExtractedQuestionOption] {
        if let opts = actionPlan?.options, !opts.isEmpty { return opts }
        if let opts = effectiveQuestion?.options, !opts.isEmpty { return opts }
        if actionKind == .deviceAction {
            return [
                ExtractedQuestionOption(
                    label: "操作を完了した・次へ進めて",
                    value: "案内されたPC・デバイスの操作を完了しました。続けてください。",
                    recommended: true
                ),
                ExtractedQuestionOption(
                    label: "うまくいかなかった・別案を教えて",
                    value: "操作を試しましたがうまくいきませんでした。確認ポイントか別案を教えてください。",
                    recommended: false
                ),
            ]
        }
        return [
            ExtractedQuestionOption(
                label: "はい、そのまま進めて",
                value: "はい、その内容で進めてください。",
                recommended: true
            ),
            ExtractedQuestionOption(
                label: "おすすめ案にお任せ",
                value: "おすすめ案で進めてください。",
                recommended: false
            ),
        ]
    }

    /// Use Quizlet's symmetrical 2-column grid when labels are short enough to stay clean on mobile.
    private var useTwoColumnGrid: Bool {
        options.count >= 2 && options.allSatisfy { $0.label.count <= 14 }
    }

    var body: some View {
        NavigationStack {
            if let currentTarget = target {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        // 1. Quizlet Top Progress Rail (Apple Native)
                        QuizletProgressRail(
                            title: "要対応",
                            currentIndex: currentIndex,
                            totalCount: remainingTargets.count,
                            accentColor: AppTheme.accent,
                            onPrev: remainingTargets.count > 1 ? { stepQueue(by: -1) } : nil,
                            onNext: remainingTargets.count > 1 ? { stepQueue(by: 1) } : nil
                        )

                        // 2. Upper Stage: Quizlet Prompt Card (100% Apple Native Surface)
                        VStack(alignment: .leading, spacing: 14) {
                            HStack(spacing: 8) {
                                Text(currentTarget.projectName)
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.primary)
                                Text("·")
                                    .foregroundStyle(.tertiary)
                                Text(actionKind.label)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(AppTheme.alert)

                                Spacer()

                                if actionPlan?.source != "llm" && store.runner.connected {
                                    Button {
                                        Task { await analyzeNow(sessionId: currentTarget.sessionId) }
                                    } label: {
                                        if isAnalyzing {
                                            ProgressView().controlSize(.mini)
                                        } else {
                                            Text("LLM整理")
                                                .font(.caption.weight(.medium))
                                                .foregroundStyle(AppTheme.accent)
                                        }
                                    }
                                    .disabled(isAnalyzing)
                                }
                            }

                            VStack(alignment: .leading, spacing: 8) {
                                Text(headline)
                                    .font(.title3.weight(.semibold))
                                    .foregroundStyle(.primary)
                                    .fixedSize(horizontal: false, vertical: true)

                                if !summary.isEmpty && summary != headline {
                                    Text(summary)
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }

                            if isLoadingTranscript {
                                HStack(spacing: 6) {
                                    ProgressView().controlSize(.mini)
                                    Text("最新の内容を確認中…")
                                        .font(.caption)
                                        .foregroundStyle(.tertiary)
                                }
                            }
                        }
                        .padding(18)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .appleContentCard(cornerRadius: 22)

                        // Optional PC/Device Steps Checklist (Apple Reminders circles)
                        if !steps.isEmpty {
                            VStack(alignment: .leading, spacing: 0) {
                                HStack {
                                    Text("実行する手順")
                                        .font(.footnote.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                    Spacer()
                                    Text("\(checkedSteps.count) / \(steps.count)")
                                        .font(.caption.weight(.medium).monospacedDigit())
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 12)

                                Divider().padding(.leading, 16)

                                ForEach(Array(steps.enumerated()), id: \.offset) { idx, step in
                                    let isChecked = checkedSteps.contains(idx)
                                    Button {
                                        Haptics.light()
                                        if isChecked {
                                            checkedSteps.remove(idx)
                                        } else {
                                            checkedSteps.insert(idx)
                                        }
                                    } label: {
                                        HStack(alignment: .top, spacing: 12) {
                                            ZStack {
                                                Circle()
                                                    .fill(isChecked ? AppTheme.done : Color.clear)
                                                    .frame(width: 22, height: 22)
                                                Circle()
                                                    .strokeBorder(
                                                        isChecked ? AppTheme.done : AppTheme.hairline,
                                                        lineWidth: 1.5
                                                    )
                                                    .frame(width: 22, height: 22)
                                                if isChecked {
                                                    Image(systemName: "checkmark")
                                                        .font(.caption2.weight(.bold))
                                                        .foregroundStyle(.white)
                                                }
                                            }
                                            .padding(.top, 1)

                                            VStack(alignment: .leading, spacing: 2) {
                                                if let stepTarget = step.target, !stepTarget.isEmpty {
                                                    Text(stepTarget)
                                                        .font(.caption2.weight(.medium))
                                                        .foregroundStyle(.tertiary)
                                                }
                                                Text(step.instruction)
                                                    .font(.subheadline)
                                                    .foregroundStyle(isChecked ? .tertiary : .primary)
                                                    .strikethrough(isChecked)
                                                    .multilineTextAlignment(.leading)
                                            }
                                            Spacer(minLength: 0)
                                        }
                                        .padding(.horizontal, 16)
                                        .padding(.vertical, 12)
                                    }
                                    .buttonStyle(.plain)

                                    if idx < steps.count - 1 {
                                        Divider().padding(.leading, 50)
                                    }
                                }
                            }
                            .appleContentCard(cornerRadius: 20)
                        }

                        // Optional Runnable Commands
                        if !runnableCommands.isEmpty {
                            CommandRunnerCard(
                                sessionId: currentTarget.sessionId,
                                commands: runnableCommands
                            ) { formattedResult in
                                await sendAnswer(formattedResult, for: currentTarget)
                            }
                        }

                        // Compact Auto-Test Notice (only when meaningful)
                        if let at = autoTest, at.status != .idle && at.status != .skipped {
                            autoTestCard(at, sessionId: currentTarget.sessionId, projectName: currentTarget.projectName)
                        }

                        // 3. Lower Stage: Quizlet Numbered Choice Grid (100% Apple Native Tiles)
                        VStack(alignment: .leading, spacing: 12) {
                            Text("回答を選択")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 4)

                            if useTwoColumnGrid {
                                LazyVGrid(
                                    columns: [
                                        GridItem(.flexible(), spacing: 10),
                                        GridItem(.flexible(), spacing: 10),
                                    ],
                                    spacing: 10
                                ) {
                                    choiceTiles(for: currentTarget)
                                }
                            } else {
                                VStack(spacing: 10) {
                                    choiceTiles(for: currentTarget)
                                }
                            }
                        }

                        // Quiet Secondary Utility Row
                        VStack(spacing: 10) {
                            if actionKind != .deviceAction {
                                Button {
                                    Task {
                                        isSending = true
                                        await store.autoSelectOrcaSession(
                                            sessionId: currentTarget.sessionId,
                                            sendNow: true
                                        )
                                        isSending = false
                                        advanceOrDismiss(removing: currentTarget.sessionId)
                                    }
                                } label: {
                                    Label("Mem0 の記憶で自動選択", systemImage: "cpu")
                                        .font(.subheadline.weight(.medium))
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                }
                                .buttonStyle(.bordered)
                                .tint(AppTheme.accent)
                                .disabled(isSending || !store.runner.connected)
                            }

                            HStack(spacing: 10) {
                                Button {
                                    let sid = currentTarget.sessionId
                                    let rid = currentTarget.repoId
                                    dismiss()
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                                        onOpenFullChat(sid, rid)
                                    }
                                } label: {
                                    Label("会話全文", systemImage: "bubble.left.and.bubble.right")
                                        .font(.subheadline.weight(.medium))
                                        .frame(maxWidth: .infinity, minHeight: 42)
                                }
                                .buttonStyle(.bordered)

                                Button {
                                    Task { await runAutoTestNow(sessionId: currentTarget.sessionId, projectName: currentTarget.projectName) }
                                } label: {
                                    if isTesting {
                                        ProgressView().controlSize(.small)
                                            .frame(minWidth: 74, minHeight: 42)
                                    } else {
                                        Label("テスト", systemImage: "flask")
                                            .font(.subheadline.weight(.medium))
                                            .frame(minWidth: 74, minHeight: 42)
                                    }
                                }
                                .buttonStyle(.bordered)
                                .disabled(isTesting || !store.runner.connected)

                                Button(role: .destructive) {
                                    Task { await dismissQuestion(currentTarget) }
                                } label: {
                                    Text("スキップ")
                                        .font(.subheadline.weight(.medium))
                                        .frame(minWidth: 74, minHeight: 42)
                                }
                                .buttonStyle(.bordered)
                                .disabled(isSending)
                            }
                        }

                        if let errorMessage {
                            Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                                .font(.footnote)
                                .foregroundStyle(AppTheme.danger)
                        }
                    }
                    .padding(16)
                    .padding(.bottom, 12)
                }
                .background(AppTheme.groupedBackground)
                .safeAreaInset(edge: .bottom) {
                    // 4. Floating Liquid Glass Custom Reply Capsule Dock
                    HStack(alignment: .bottom, spacing: 10) {
                        TextField("別の言葉で回答…", text: $customReply, axis: .vertical)
                            .lineLimit(1 ... 4)
                            .font(.body)
                            .padding(.leading, 14)
                            .padding(.vertical, 10)
                            .disabled(isSending || !store.runner.connected)

                        Button {
                            Task { await sendAnswer(customReply, for: currentTarget) }
                        } label: {
                            Image(systemName: "arrow.up.circle.fill")
                                .font(.system(size: 34))
                                .foregroundStyle(canSendCustom ? AppTheme.accent : Color.secondary.opacity(0.32))
                        }
                        .frame(width: 40, height: 40)
                        .padding(.trailing, 4)
                        .padding(.bottom, 2)
                        .disabled(!canSendCustom)
                        .accessibilityLabel("回答を送信")
                    }
                    .liquidGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous), prominent: true)
                    .padding(.horizontal, 14)
                    .padding(.top, 6)
                    .padding(.bottom, 10)
                }
                .navigationTitle("要対応")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("閉じる") { dismiss() }
                    }
                }
                .task(id: currentTarget.sessionId) {
                    resetTransientState()
                    await fetchLatestTranscript(sessionId: currentTarget.sessionId)
                }
            } else {
                ContentUnavailableView(
                    "すべての要対応を完了しました",
                    systemImage: "checkmark.circle.fill"
                )
                .onAppear {
                    dismiss()
                }
            }
        }
    }

    @ViewBuilder
    private func choiceTiles(for currentTarget: QuestionSheetTarget) -> some View {
        ForEach(Array(options.enumerated()), id: \.offset) { idx, opt in
            AppleChoiceTile(
                number: idx + 1,
                title: opt.label,
                badgeLabel: opt.recommended == true ? "推奨" : nil,
                isSelected: selectedOptionIndex == idx,
                isRecommended: opt.recommended == true,
                isLoading: isSending && selectedOptionIndex == idx,
                disabled: isSending || !store.runner.connected
            ) {
                selectedOptionIndex = idx
                Task { await sendAnswer(opt.value, for: currentTarget) }
            }
        }
    }

    private var canSendCustom: Bool {
        !customReply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending && store.runner.connected
    }

    private func autoTestCard(_ at: AutoTestResult, sessionId: String, projectName: String) -> some View {
        let badge = StatusMeta.autoTestBadge(at)
        let tint: Color = {
            switch at.status {
            case .passed: return AppTheme.done
            case .bugFound, .error: return AppTheme.danger
            default: return AppTheme.live
            }
        }()
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: at.status == .passed ? "checkmark.circle.fill" : (at.status == .bugFound || at.status == .error ? "exclamationmark.triangle.fill" : "flask.fill"))
                    .foregroundStyle(tint)
                Text(badge?.label ?? "自動テスト")
                    .font(.subheadline.weight(.semibold))
                Spacer()
                if !at.updatedAt.isEmpty {
                    Text(DateFormatting.shortTime(fromISO: at.updatedAt))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.tertiary)
                }
            }

            if !at.summary.isEmpty {
                Text(at.summary)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if !at.bugs.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(at.bugs) { bug in
                        Text("・\(bug.title): \(bug.detail)")
                            .font(.caption)
                            .foregroundStyle(.primary)
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            at.status == .bugFound || at.status == .error
                ? AppTheme.dangerSurface
                : (at.status == .passed ? AppTheme.doneSurface : AppTheme.surfaceBackground),
            in: RoundedRectangle(cornerRadius: 18, style: .continuous)
        )
    }

    private func resetTransientState() {
        transcript = nil
        manualAction = nil
        manualAutoTest = nil
        checkedSteps = []
        customReply = ""
        selectedOptionIndex = nil
        errorMessage = nil
    }

    private func stepQueue(by delta: Int) {
        guard remainingTargets.count > 1 else { return }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
            currentIndex = (currentIndex + delta + remainingTargets.count) % remainingTargets.count
        }
    }

    private func advanceOrDismiss(removing sessionId: String) {
        remainingTargets.removeAll { $0.sessionId == sessionId }
        if remainingTargets.isEmpty {
            dismiss()
        } else {
            withAnimation(.spring(response: 0.32, dampingFraction: 0.85)) {
                currentIndex = min(currentIndex, remainingTargets.count - 1)
            }
        }
    }

    private func fetchLatestTranscript(sessionId: String) async {
        guard store.runner.connected else { return }
        isLoadingTranscript = true
        defer { isLoadingTranscript = false }
        if let res = try? await store.api.readOrcaSession(sessionId: sessionId, limit: 12) {
            transcript = res
        }
    }

    private func analyzeNow(sessionId: String) async {
        guard !isAnalyzing else { return }
        isAnalyzing = true
        defer { isAnalyzing = false }
        do {
            if let plan = try await store.api.analyzeOrcaSession(sessionId: sessionId) {
                manualAction = plan
                Haptics.light()
                store.showToast("ローカル LLM で内容を整理しました", kind: .info)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func runAutoTestNow(sessionId: String, projectName: String) async {
        guard !isTesting else { return }
        isTesting = true
        defer { isTesting = false }
        if let result = await store.runAutoTest(sessionId: sessionId, projectName: projectName) {
            manualAutoTest = result
        }
    }

    private func sendAnswer(_ text: String, for currentTarget: QuestionSheetTarget) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending else { return }
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        let replyTarget = transcript?.replyTarget ?? currentTarget.replyTarget ?? "orca_session_id:\(currentTarget.sessionId)"
        do {
            try await store.replyOrcaSession(
                sessionId: currentTarget.sessionId,
                message: trimmed,
                target: replyTarget,
                projectName: currentTarget.projectName
            )
            customReply = ""
            selectedOptionIndex = nil
            advanceOrDismiss(removing: currentTarget.sessionId)
        } catch {
            selectedOptionIndex = nil
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }

    private func dismissQuestion(_ currentTarget: QuestionSheetTarget) async {
        if let taskId = currentTarget.taskId {
            await store.dismissTaskQuestion(id: taskId)
        } else {
            await store.dismissOrcaSession(sessionId: currentTarget.sessionId)
        }
        advanceOrDismiss(removing: currentTarget.sessionId)
    }
}
