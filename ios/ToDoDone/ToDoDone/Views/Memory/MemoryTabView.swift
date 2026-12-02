import SwiftUI

/// Mem0 semantic memory browser with native `.searchable` query, swipe-to-delete, and add sheet.
struct MemoryTabView: View {
    @Environment(AppStore.self) private var store

    @State private var searchQuery = ""
    @State private var activeQuery = ""
    @State private var showAddSheet = false
    @State private var showClearConfirm = false

    var body: some View {
        NavigationStack {
            List {
                // Mem0 Engine Status Row
                Section {
                    statusRow
                }

                // Memory List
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
                                    ? "メモ登録・質問への回答・自動テスト知見が裏で自動学習されます。右上の ＋ から好みや前提を手動登録することもできます。"
                                    : "別のキーワードで意味検索してみてください。"
                            )
                        } actions: {
                            if activeQuery.isEmpty {
                                Button("記憶を追加") {
                                    showAddSheet = true
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(AppTheme.primaryButtonBackground)
                                .foregroundStyle(AppTheme.primaryButtonForeground)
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
            .searchable(text: $searchQuery, prompt: "意味検索（例: iPadのUI方針、テスト方法）")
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
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            if let h = health, h.ok {
                Text("LLM: \(h.llmModel ?? "auto") · Embed: \(shortModelName(h.embedderModel))")
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                HStack {
                    if store.autonomy.distillation.running {
                        ProgressView().controlSize(.small)
                        Text("過去対話を蒸留中… (\(store.autonomy.distillation.processedCount)件)")
                            .font(.caption)
                            .foregroundStyle(AppTheme.live)
                    } else {
                        Button {
                            Task { await store.triggerDistillation(force: false) }
                        } label: {
                            Label("Orca / Antigravity 対話を蒸留", systemImage: "sparkles")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.bordered)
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
        VStack(alignment: .leading, spacing: 6) {
            Text(item.memory)
                .font(.body)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 6) {
                if let proj = item.projectName, !proj.isEmpty {
                    ProjectTag(name: proj)
                }
                if let cat = item.categoryLabel {
                    StatusPill(text: cat, tone: .live)
                }
                if let src = item.sourceLabel {
                    StatusPill(text: src, tone: .neutral)
                }
                if let score = item.score {
                    StatusPill(text: "関連 \(Int(round(score * 100)))%", tone: .live, monospaced: true)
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
