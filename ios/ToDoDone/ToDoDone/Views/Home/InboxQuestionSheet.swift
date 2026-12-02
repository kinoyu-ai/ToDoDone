import SwiftUI

/// Focused sheet for answering or dismissing an Orca orchestration inbox question.
struct InboxQuestionSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let question: OrcaInboxQuestion

    @State private var replyText = ""
    @State private var isSending = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 8) {
                        StatusPill(text: "Orca 質問", tone: .alert)
                        if let from = question.from, !from.isEmpty {
                            Text(from)
                                .font(.caption.monospaced())
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        Spacer()
                        Text(DateFormatting.relativeString(fromISO: question.createdAt))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.tertiary)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        if !question.subject.isEmpty {
                            Text(question.subject)
                                .font(.title3.weight(.bold))
                        }
                        MarkdownTextView(source: question.body)
                    }
                    .padding(16)
                    .background(AppTheme.alertSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(AppTheme.alertBorder.opacity(0.65), lineWidth: 1)
                    )

                    Button(role: .destructive) {
                        Task {
                            await store.dismissOrcaInbox(messageId: question.id)
                            dismiss()
                        }
                    } label: {
                        Label("この質問を無視する", systemImage: "eye.slash")
                            .font(.subheadline.weight(.medium))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)

                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.danger)
                    }
                }
                .padding(16)
            }
            .background(AppTheme.groupedBackground)
            .safeAreaInset(edge: .bottom) {
                HStack(alignment: .bottom, spacing: 10) {
                    TextField("返信を入力…", text: $replyText, axis: .vertical)
                        .lineLimit(1 ... 4)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 20, style: .continuous)
                                .stroke(AppTheme.hairline.opacity(0.6), lineWidth: 1)
                        )

                    Button {
                        Task { await send() }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 36))
                            .foregroundStyle(canSend ? AppTheme.alert : Color.secondary.opacity(0.35))
                            .background(Circle().fill(canSend ? AppTheme.alertInk : Color.clear).padding(4))
                    }
                    .frame(width: 44, height: 44)
                    .disabled(!canSend)
                    .accessibilityLabel("返信を送信")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(.regularMaterial)
                .overlay(alignment: .top) { Divider() }
            }
            .navigationTitle("Orca インボックス")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { dismiss() }
                }
            }
        }
    }

    private var canSend: Bool {
        !replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending && store.runner.connected
    }

    private func send() async {
        let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSending else { return }
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        do {
            try await store.replyOrcaInbox(messageId: question.id, message: trimmed)
            dismiss()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }
}
