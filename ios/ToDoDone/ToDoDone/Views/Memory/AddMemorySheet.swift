import SwiftUI

/// Focused sheet to teach Mem0 a new user preference, rule, or project note.
struct AddMemorySheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var text = ""
    @State private var selectedProject = ""
    @State private var useLlmExtract = false
    @State private var isSaving = false
    @State private var errorMessage: String?

    @FocusState private var isFocused: Bool

    private var canSave: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSaving
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(
                        "例: UIはシンプルで片手操作しやすく、日本語ラベルを優先してほしい",
                        text: $text,
                        axis: .vertical
                    )
                    .lineLimit(3 ... 8)
                    .focused($isFocused)
                } header: {
                    Text("覚えさせたい好み・前提・ルール")
                }

                Section {
                    Picker("対象プロジェクト", selection: $selectedProject) {
                        Text("全プロジェクト共通").tag("")
                        ForEach(store.selectableProjects) { proj in
                            Text(proj.name).tag(proj.name)
                        }
                    }

                    Toggle(isOn: $useLlmExtract) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("ローカル LLM で要点抽出")
                            Text("長文から構造化した事実を抽出して保存します")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                if let errorMessage {
                    Section {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.danger)
                    }
                }
            }
            .navigationTitle("記憶を追加")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await save() }
                    } label: {
                        if isSaving {
                            ProgressView()
                        } else {
                            Text("記憶する").fontWeight(.semibold)
                        }
                    }
                    .disabled(!canSave)
                }
            }
            .onAppear {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    isFocused = true
                }
            }
        }
    }

    private func save() async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSaving else { return }
        isSaving = true
        errorMessage = nil
        defer { isSaving = false }
        do {
            try await store.addMemory(
                text: trimmed,
                project: selectedProject.isEmpty ? nil : selectedProject,
                infer: useLlmExtract
            )
            dismiss()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }
}
