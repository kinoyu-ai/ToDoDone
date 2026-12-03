import SwiftUI

/// Clean Apple Native sheet for answering an Orca inbox question with a Liquid Glass reply dock.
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
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 8) {
                            Circle()
                                .fill(AppTheme.alert)
                                .frame(width: 8, height: 8)
                            Text(question.from?.isEmpty == false ? question.from! : "Orca 質問")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Spacer()
                            Text(DateFormatting.relativeString(fromISO: question.createdAt))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.tertiary)
                        }

                        if !question.subject.isEmpty {
                            Text(question.subject)
                                .font(.title3.weight(.semibold))
                        }

                        MarkdownTextView(source: question.body)
                    }
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .appleContentCard(cornerRadius: 22)

                    Button(role: .destructive) {
                        Task {
                            await store.dismissOrcaInbox(messageId: question.id)
                            dismiss()
                        }
                    } label: {
                        Text("この質問をスキップ")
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
                        .padding(.leading, 14)
                        .padding(.vertical, 10)

                    Button {
                        Task { await send() }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 34))
                            .foregroundStyle(canSend ? AppTheme.accent : Color.secondary.opacity(0.32))
                    }
                    .frame(width: 40, height: 40)
                    .padding(.trailing, 4)
                    .padding(.bottom, 2)
                    .disabled(!canSend)
                    .accessibilityLabel("返信を送信")
                }
                .liquidGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous), prominent: true)
                .padding(.horizontal, 14)
                .padding(.top, 6)
                .padding(.bottom, 10)
            }
            .navigationTitle("インボックス")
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
