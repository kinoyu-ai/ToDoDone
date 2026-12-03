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

/// Focused 1-handed `?` question resolution sheet:
/// Shows the LLM-structured summary, optional physical/PC steps checklist,
/// auto-test status card, thumb-sized 50pt+ tap-to-choose options, and a keyboard-docked reply bar.
struct QuestionActionSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let target: QuestionSheetTarget
    let onOpenFullChat: (String, String?) -> Void

    @State private var transcript: OrcaSessionTranscript?
    @State private var manualAction: HumanActionPlan?
    @State private var manualAutoTest: AutoTestResult?
    @State private var isLoadingTranscript = false
    @State private var isAnalyzing = false
    @State private var isTesting = false
    @State private var isSending = false
    @State private var checkedSteps: Set<Int> = []
    @State private var customReply = ""
    @State private var errorMessage: String?

    private var actionPlan: HumanActionPlan? {
        let candidates = [manualAction, transcript?.humanAction, target.initialAction].compactMap { $0 }
        return candidates.first(where: { $0.source == "llm" }) ?? candidates.first
    }

    private var autoTest: AutoTestResult? {
        manualAutoTest ?? transcript?.autoTest ?? target.initialAutoTest
    }

    private var effectiveQuestion: ExtractedQuestion? {
        transcript?.extractedQuestion ?? target.initialQuestion
    }

    private var lastAssistantText: String {
        if let msg = transcript?.entries.reversed().first(where: { $0.kind == "message" && $0.role == "assistant" && !($0.text ?? "").isEmpty })?.text {
            return msg
        }
        return target.fallbackMessage ?? ""
    }

    private var actionKind: HumanActionKind {
        actionPlan?.kind ?? .question
    }

    private var headline: String {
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

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // Header metadata pills
                    HStack(spacing: 8) {
                        StatusPill(text: actionKind.label, tone: .alert)
                        ProjectTag(name: target.projectName)
                        Spacer()
                        if actionPlan?.source == "llm" {
                            Text("LLM整理")
                                .font(.caption2.weight(.medium).monospaced())
                                .foregroundStyle(.secondary)
                        } else if store.runner.connected {
                            Button {
                                Task { await analyzeNow() }
                            } label: {
                                Label(isAnalyzing ? "解析中…" : "LLM整理", systemImage: "sparkles")
                                    .font(.caption.weight(.semibold))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.mini)
                            .disabled(isAnalyzing)
                        }
                    }

                    // Main Question Headline & Summary
                    VStack(alignment: .leading, spacing: 8) {
                        Text(headline)
                            .font(.title3.weight(.bold))
                            .fixedSize(horizontal: false, vertical: true)

                        Text(summary)
                            .font(.body)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(AppTheme.alertSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(AppTheme.alertBorder.opacity(0.65), lineWidth: 1)
                    )

                    // Interactive PC/Device steps checklist (when present)
                    if !steps.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text("行う操作（タップでチェック）")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Text("\(checkedSteps.count)/\(steps.count)")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }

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
                                                .fill(isChecked ? AppTheme.done : AppTheme.alert)
                                                .frame(width: 24, height: 24)
                                            if isChecked {
                                                Image(systemName: "checkmark")
                                                    .font(.caption.weight(.bold))
                                                    .foregroundStyle(.white)
                                            } else {
                                                Text("\(idx + 1)")
                                                    .font(.caption.weight(.bold).monospacedDigit())
                                                    .foregroundStyle(AppTheme.alertInk)
                                            }
                                        }
                                        .padding(.top, 1)

                                        VStack(alignment: .leading, spacing: 4) {
                                            if let stepTarget = step.target, !stepTarget.isEmpty {
                                                Text(stepTarget)
                                                    .font(.caption2.weight(.semibold).monospaced())
                                                    .foregroundStyle(.secondary)
                                                    .padding(.horizontal, 6)
                                                    .padding(.vertical, 2)
                                                    .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                                            }
                                            Text(step.instruction)
                                                .font(.subheadline)
                                                .foregroundStyle(isChecked ? .secondary : .primary)
                                                .strikethrough(isChecked)
                                                .multilineTextAlignment(.leading)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(12)
                                    .frame(minHeight: 48)
                                    .background(
                                        isChecked ? AppTheme.doneSurface : AppTheme.surfaceBackground,
                                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // One-Touch Runnable Commands found in reply
                    if !runnableCommands.isEmpty {
                        CommandRunnerCard(
                            sessionId: target.sessionId,
                            commands: runnableCommands
                        ) { formattedResult in
                            await sendAnswer(formattedResult)
                        }
                    }

                    // Compact Auto-Test Verification Status
                    autoTestCard

                    // Thumb-sized 1-tap Choice Buttons (50pt+ height)
                    VStack(alignment: .leading, spacing: 10) {
                        Text("ワンタップで回答")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 2)

                        ForEach(options) { opt in
                            let isRec = opt.recommended == true
                            Button {
                                Task { await sendAnswer(opt.value) }
                            } label: {
                                HStack(spacing: 12) {
                                    Text(opt.label)
                                        .font(.body.weight(.semibold))
                                        .multilineTextAlignment(.leading)
                                    Spacer(minLength: 8)
                                    if isSending {
                                        ProgressView()
                                            .tint(isRec ? AppTheme.primaryButtonForeground : .primary)
                                    } else if isRec {
                                        Text("おすすめ")
                                            .font(.caption2.weight(.bold))
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 4)
                                            .background(AppTheme.alert, in: Capsule())
                                            .foregroundStyle(AppTheme.alertInk)
                                    } else {
                                        Image(systemName: "arrow.up.right")
                                            .font(.footnote.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 14)
                                .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                                .foregroundStyle(isRec ? AppTheme.primaryButtonForeground : .primary)
                                .background(
                                    isRec ? AppTheme.primaryButtonBackground : AppTheme.surfaceBackground,
                                    in: RoundedRectangle(cornerRadius: 14, style: .continuous)
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(isRec ? Color.clear : AppTheme.hairline, lineWidth: 1)
                                )
                            }
                            .buttonStyle(.plain)
                            .disabled(isSending || !store.runner.connected)
                        }
                    }

                    // Secondary actions row
                    if actionKind != .deviceAction {
                        Button {
                            Task {
                                isSending = true
                                await store.autoSelectOrcaSession(sessionId: target.sessionId, sendNow: true)
                                isSending = false
                                dismiss()
                            }
                        } label: {
                            Label("Mem0 の記憶で自動選択して送信", systemImage: "sparkles")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .tint(AppTheme.live)
                        .disabled(isSending || !store.runner.connected)
                    }

                    HStack(spacing: 10) {
                        Button {
                            let sid = target.sessionId
                            let rid = target.repoId
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                                onOpenFullChat(sid, rid)
                            }
                        } label: {
                            Label("会話全文を見る", systemImage: "bubble.left.and.bubble.right")
                                .font(.subheadline.weight(.medium))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)

                        Button(role: .destructive) {
                            Task { await dismissQuestion() }
                        } label: {
                            Label("無視", systemImage: "eye.slash")
                                .font(.subheadline.weight(.medium))
                                .frame(minWidth: 88, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .disabled(isSending)
                    }

                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.danger)
                    }

                    if isLoadingTranscript {
                        HStack(spacing: 8) {
                            ProgressView()
                                .controlSize(.small)
                            Text("最新の会話履歴を確認中…")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(16)
            }
            .background(AppTheme.groupedBackground)
            .safeAreaInset(edge: .bottom) {
                // Keyboard-docked custom reply bar
                HStack(alignment: .bottom, spacing: 10) {
                    TextField("別の言葉で返信…", text: $customReply, axis: .vertical)
                        .lineLimit(1 ... 4)
                        .font(.body)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 20, style: .continuous)
                                .stroke(AppTheme.hairline.opacity(0.6), lineWidth: 1)
                        )
                        .disabled(isSending || !store.runner.connected)

                    Button {
                        Task { await sendAnswer(customReply) }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 36))
                            .foregroundStyle(canSendCustom ? AppTheme.alert : Color.secondary.opacity(0.35))
                            .background(
                                Circle()
                                    .fill(canSendCustom ? AppTheme.alertInk : Color.clear)
                                    .padding(4)
                            )
                    }
                    .frame(width: 44, height: 44)
                    .disabled(!canSendCustom)
                    .accessibilityLabel("回答を送信")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(.regularMaterial)
                .overlay(alignment: .top) {
                    Divider()
                }
            }
            .navigationTitle("要対応")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { dismiss() }
                }
            }
            .task {
                await fetchLatestTranscript()
            }
        }
    }

    private var canSendCustom: Bool {
        !customReply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending && store.runner.connected
    }

    @ViewBuilder
    private var autoTestCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if let at = autoTest {
                    let badge = StatusMeta.autoTestBadge(at)
                    Image(systemName: at.status == .passed ? "checkmark.seal.fill" : (at.status == .bugFound || at.status == .error ? "exclamationmark.triangle.fill" : "flask.fill"))
                        .foregroundStyle(at.status == .passed ? AppTheme.done : (at.status == .bugFound || at.status == .error ? AppTheme.danger : AppTheme.live))
                    Text(badge?.label ?? "自動テスト")
                        .font(.subheadline.weight(.semibold))
                    if !at.updatedAt.isEmpty {
                        Text(DateFormatting.shortTime(fromISO: at.updatedAt))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                } else {
                    Image(systemName: "flask")
                        .foregroundStyle(.secondary)
                    Text("自動テスト未実行")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Button {
                    Task { await runAutoTestNow() }
                } label: {
                    if isTesting {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Label("再テスト", systemImage: "play.fill")
                            .font(.caption.weight(.semibold))
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(isTesting || !store.runner.connected)
            }

            if let at = autoTest {
                if !at.summary.isEmpty {
                    Text(at.summary)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !at.bugs.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(at.bugs) { bug in
                            HStack(alignment: .top, spacing: 6) {
                                Text("•")
                                    .foregroundStyle(AppTheme.danger)
                                Text("\(bug.title): \(bug.detail)")
                                    .font(.caption)
                                    .foregroundStyle(.primary)
                            }
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }
        .padding(14)
        .background(autoTestBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private var autoTestBackground: Color {
        guard let st = autoTest?.status else { return AppTheme.surfaceBackground }
        switch st {
        case .passed: return AppTheme.doneSurface
        case .bugFound, .error: return AppTheme.dangerSurface
        default: return AppTheme.surfaceBackground
        }
    }

    private func fetchLatestTranscript() async {
        guard store.runner.connected else { return }
        isLoadingTranscript = true
        defer { isLoadingTranscript = false }
        if let res = try? await store.api.readOrcaSession(sessionId: target.sessionId, limit: 12) {
            transcript = res
        }
    }

    private func analyzeNow() async {
        guard !isAnalyzing else { return }
        isAnalyzing = true
        defer { isAnalyzing = false }
        do {
            if let plan = try await store.api.analyzeOrcaSession(sessionId: target.sessionId) {
                manualAction = plan
                Haptics.light()
                store.showToast("ローカル LLM でアクションを整理しました", kind: .info)
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func runAutoTestNow() async {
        guard !isTesting else { return }
        isTesting = true
        defer { isTesting = false }
        if let result = await store.runAutoTest(sessionId: target.sessionId, projectName: target.projectName) {
            manualAutoTest = result
        }
    }

    private func sendAnswer(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending else { return }
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        let replyTarget = transcript?.replyTarget ?? target.replyTarget ?? "orca_session_id:\(target.sessionId)"
        do {
            try await store.replyOrcaSession(
                sessionId: target.sessionId,
                message: trimmed,
                target: replyTarget,
                projectName: target.projectName
            )
            customReply = ""
            dismiss()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }

    private func dismissQuestion() async {
        if let taskId = target.taskId {
            await store.dismissTaskQuestion(id: taskId)
        } else {
            await store.dismissOrcaSession(sessionId: target.sessionId)
        }
        dismiss()
    }
}
