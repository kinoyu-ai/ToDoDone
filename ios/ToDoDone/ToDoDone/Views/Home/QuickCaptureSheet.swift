import SwiftUI

/// One-handed quick capture sheet: focuses the text field immediately on open,
/// lets you pick a project with a single thumb tap, and submits cleanly.
struct QuickCaptureSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var memo: String = ""
    @State private var selectedRepoId: String = "__new__"
    @State private var newProjectName: String = ""
    @State private var showOptions = false
    @State private var selectedAgent: String = ""
    @State private var maxIterations: Int = 3
    @State private var autoWatch: Bool = true
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    @FocusState private var isMemoFocused: Bool

    private var selectedProject: OrcaProjectSummary? {
        guard selectedRepoId != "__new__" else { return nil }
        return store.selectableProjects.first { $0.repoId == selectedRepoId }
    }

    private var isNewProject: Bool { selectedProject == nil }

    private var canSubmit: Bool {
        !memo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSubmitting
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // Project target selector pill (1-tap Menu)
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 10) {
                            Menu {
                                Button {
                                    selectedRepoId = "__new__"
                                    Haptics.light()
                                } label: {
                                    Label("新規プロジェクト作成", systemImage: "folder.badge.plus")
                                }

                                if !store.selectableProjects.isEmpty {
                                    Section("既存の Orca プロジェクト") {
                                        ForEach(store.selectableProjects) { proj in
                                            Button {
                                                selectedRepoId = proj.repoId
                                                Haptics.light()
                                            } label: {
                                                if proj.repoId == selectedRepoId {
                                                    Label(proj.name, systemImage: "checkmark")
                                                } else {
                                                    Text(proj.name)
                                                }
                                            }
                                        }
                                    }
                                }
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: isNewProject ? "folder.badge.plus" : "folder.fill")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(isNewProject ? AppTheme.live : .primary)
                                    Text(selectedProject?.name ?? "新規プロジェクト作成")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 10)
                                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(AppTheme.hairline.opacity(0.6), lineWidth: 1)
                                )
                            }

                            Spacer(minLength: 0)
                        }

                        if isNewProject {
                            TextField("フォルダ名（任意・空で自動命名）", text: $newProjectName)
                                .font(.subheadline)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(.horizontal, 12)
                                .padding(.vertical, 10)
                                .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }

                    // Main idea memo field
                    VStack(alignment: .leading, spacing: 6) {
                        TextField(
                            isNewProject
                                ? "作りたいものをそのままメモ書き…"
                                : "「\(selectedProject?.name ?? "")」への要望や修正メモ…",
                            text: $memo,
                            axis: .vertical
                        )
                        .font(.body)
                        .lineLimit(4 ... 10)
                        .focused($isMemoFocused)
                        .padding(14)
                        .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

                        Text(
                            isNewProject
                                ? "\(store.settings.projectsRootDir) にフォルダ・Git・Orca を自動作成します"
                                : "ローカル LLM が仕様にまとめて Orca へ引き継ぎます"
                        )
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 4)
                    }

                    // Collapsible execution options
                    DisclosureGroup("実行オプション", isExpanded: $showOptions) {
                        VStack(spacing: 12) {
                            HStack {
                                Text("エージェント")
                                    .font(.subheadline)
                                Spacer()
                                Picker("エージェント", selection: $selectedAgent) {
                                    ForEach(store.installedAgentOptions) { ag in
                                        Text(ag.label).tag(ag.id)
                                    }
                                }
                                .labelsHidden()
                            }

                            Divider()

                            Stepper(value: $maxIterations, in: 1 ... 6) {
                                HStack {
                                    Text("最大改善ループ")
                                        .font(.subheadline)
                                    Spacer()
                                    Text("\(maxIterations) 回")
                                        .font(.subheadline.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }

                            Divider()

                            Toggle("追加後に自動で開始する", isOn: $autoWatch)
                                .font(.subheadline)
                        }
                        .padding(.top, 10)
                    }
                    .font(.subheadline.weight(.medium))
                    .padding(14)
                    .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(AppTheme.danger)
                            .padding(.horizontal, 4)
                    }
                }
                .padding(16)
            }
            .background(AppTheme.groupedBackground)
            .navigationTitle("新しいメモ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") {
                        dismiss()
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await submit() }
                    } label: {
                        if isSubmitting {
                            ProgressView()
                        } else {
                            Text("追加")
                                .fontWeight(.semibold)
                        }
                    }
                    .disabled(!canSubmit)
                }
            }
            .onAppear {
                selectedAgent = store.settings.defaultAgent.isEmpty ? "antigravity" : store.settings.defaultAgent
                maxIterations = max(1, min(6, store.settings.defaultMaxIterations))
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    isMemoFocused = true
                }
            }
        }
    }

    private func submit() async {
        let trimmed = memo.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isSubmitting else { return }
        isSubmitting = true
        errorMessage = nil
        defer { isSubmitting = false }

        let payload: CreateTaskPayload
        if let project = selectedProject {
            let mainWt = project.worktrees.first(where: \.isMainWorktree) ?? project.worktrees.first
            payload = CreateTaskPayload(
                title: nil,
                memo: trimmed,
                agent: selectedAgent,
                maxIterations: maxIterations,
                autoStart: false,
                autoWatch: autoWatch,
                specOnly: false,
                projectMode: "existing",
                newProjectName: nil,
                targetOrcaRepoId: project.repoId,
                targetOrcaWorktreeId: mainWt?.worktreeId,
                targetOrcaRepoName: project.name,
                targetLocalPath: mainWt?.path ?? project.path
            )
        } else {
            let trimmedFolder = newProjectName.trimmingCharacters(in: .whitespacesAndNewlines)
            payload = CreateTaskPayload(
                title: nil,
                memo: trimmed,
                agent: selectedAgent,
                maxIterations: maxIterations,
                autoStart: false,
                autoWatch: autoWatch,
                specOnly: false,
                projectMode: "new",
                newProjectName: trimmedFolder.isEmpty ? nil : trimmedFolder,
                targetOrcaRepoId: nil,
                targetOrcaWorktreeId: nil,
                targetOrcaRepoName: nil,
                targetLocalPath: nil
            )
        }

        do {
            try await store.createMemo(payload)
            dismiss()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }
}
