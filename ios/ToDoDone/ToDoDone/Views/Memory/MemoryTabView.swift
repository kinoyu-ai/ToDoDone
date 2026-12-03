import SwiftUI

/// Clean Apple Native Mem0 memory browser.
struct MemoryTabView: View {
    @Environment(AppStore.self) private var store

    @State private var searchQuery = ""
    @State private var activeQuery = ""
    @State private var showAddSheet = false
    @State private var showClearConfirm = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    statusRow
                }

                if store.isLoadingMemories && store.memories.isEmpty {
                    Section {
                        HStack {
                            Spacer()
                            ProgressView("記憶を読み込み中…")
                            Spacer()
                        }
                        .padding(.vertical, 20)
                    }
                    .listRowBackground(Color.clear)
                } else if store.memories.isEmpty {
                    Section {
                        ContentUnavailableView {
                            Label(
                                activeQuery.isEmpty ? "保存された記憶はまだありません" : "関連する記憶が見つかりません",
                                systemImage: activeQuery.isEmpty ? "brain" : "magnifyingglass"
                            )
                        } description: {
                            Text(
                                activeQuery.isEmpty
                                    ? "日々の操作や対話から自動学習されます。右上の ＋ から手動登録もできます。"
                                    : "別のキーワードで意味検索してみてください。"
                            )
                        } actions: {
                            if activeQuery.isEmpty {
                                Button("記憶を追加") {
                                    showAddSheet = true
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(AppTheme.accent)
                            }
                        }
                        .padding(.vertical, 16)
                    }
                    .listRowBackground(Color.clear)
                } else {
                    Section(
                        activeQuery.isEmpty
                            ? "保存済みの記憶 (\(store.memories.count))"
                            : "「\(activeQuery)」の検索結果 (\(store.memories.count))"
                    ) {
                        ForEach(store.memories) { item in
                            memoryRow(item)
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    Button(role: .destructive) {
                                        Task { await store.deleteMemory(id: item.id) }
                                    } label: {
                                        Label("削除", systemImage: "trash")
                                    }
                                }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .searchable(text: $searchQuery, prompt: "意味検索（例: UI方針、テスト）")
            .onSubmit(of: .search) {
                activeQuery = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
                Task { await store.loadMemories(query: activeQuery) }
            }
            .onChange(of: searchQuery) { _, newValue in
                if newValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !activeQuery.isEmpty {
                    activeQuery = ""
                    Task { await store.loadMemories(query: "") }
                }
            }
            .refreshable {
                await store.loadMemories(query: activeQuery)
            }
            .navigationTitle("記憶")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if !store.memories.isEmpty {
                        Menu {
                            Button {
                                Task { await store.loadMemories(query: activeQuery) }
                            } label: {
                                Label("最新の記憶を取得", systemImage: "arrow.clockwise")
                            }
                            Divider()
                            Button(role: .destructive) {
                                showClearConfirm = true
                            } label: {
                                Label("すべての記憶を削除", systemImage: "trash")
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                    }

                    Button {
                        Haptics.light()
                        showAddSheet = true
                    } label: {
                        Image(systemName: "plus")
                            .fontWeight(.semibold)
                    }
                    .accessibilityLabel("記憶を追加")
                }
            }
            .sheet(isPresented: $showAddSheet) {
                AddMemorySheet()
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .confirmationDialog(
                "すべての記憶を削除しますか？",
                isPresented: $showClearConfirm,
                titleVisibility: .visible
            ) {
                Button("すべて削除", role: .destructive) {
                    Task { await store.clearAllMemories() }
                }
                Button("キャンセル", role: .cancel) {}
            } message: {
                Text("Mem0 に保存された学習済みの記憶がすべて消去されます。")
            }
            .task {
                await store.loadMemories(query: activeQuery)
            }
        }
    }

    private var statusRow: some View {
        let health = store.mem0Health
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: health?.ok == true ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                    .foregroundStyle(health?.ok == true ? AppTheme.done : AppTheme.danger)
                Text(
                    health?.ok == true
                        ? "Mem0 稼働中 (\(health?.provider ?? "mem0-oss"))"
                        : (health?.enabled == false ? "Mem0 はオフです" : "Mem0 に接続できません")
                )
                .font(.subheadline.weight(.semibold))
                Spacer()
                Text("\(health?.totalMemories ?? store.memories.count) 件")
                    .font(.caption.weight(.medium).monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            if let h = health, h.ok {
                Text("\(h.llmModel ?? "auto") · \(shortModelName(h.embedderModel))")
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                HStack {
                    if store.autonomy.distillation.running {
                        ProgressView().controlSize(.small)
                        Text("対話を蒸留中… (\(store.autonomy.distillation.processedCount)件)")
                            .font(.caption)
                            .foregroundStyle(AppTheme.accent)
                    } else {
                        Button {
                            Task { await store.triggerDistillation(force: false) }
                        } label: {
                            Label("過去対話を蒸留", systemImage: "brain")
                                .font(.caption.weight(.medium))
                        }
                        .buttonStyle(.bordered)
                        .tint(AppTheme.accent)
                        .disabled(!store.runner.connected)
                    }
                    Spacer()
                }
                .padding(.top, 2)
            } else if let err = health?.error, !err.isEmpty {
                Text(err)
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
            }
        }
        .padding(.vertical, 2)
    }

    private func memoryRow(_ item: Mem0MemoryItem) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(item.memory)
                .font(.body)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 6) {
                if let proj = item.projectName, !proj.isEmpty {
                    Text(proj)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                }
                if let cat = item.categoryLabel {
                    Text(cat)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(AppTheme.accent)
                }
                if let score = item.score {
                    Text("関連 \(Int(round(score * 100)))%")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(AppTheme.done)
                }
                Spacer()
                if let created = item.createdAt, !created.isEmpty {
                    Text(DateFormatting.shortMonthDayTime(fromISO: created))
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.tertiary)
                }
            }
        }
        .padding(.vertical, 3)
    }

    private func shortModelName(_ raw: String?) -> String {
        guard let raw, !raw.isEmpty else { return "default" }
        return raw.split(separator: "/").last.map(String.init) ?? raw
    }
}
