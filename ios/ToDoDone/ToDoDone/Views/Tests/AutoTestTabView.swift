import SwiftUI

/// Clean Apple Native Auto-Test monitor tab.
struct AutoTestTabView: View {
    @Environment(AppStore.self) private var store

    private enum Filter: String, CaseIterable, Identifiable {
        case all = "すべて"
        case issues = "不具合"
        case passed = "合格"
        case untested = "未実行"
        var id: String { rawValue }
    }

    @State private var filter: Filter = .all
    @State private var path = NavigationPath()
    @State private var selectedRow: BoardRowItem?

    private var summary: AutoTestSummary { store.board.testSummary }

    private var filteredRows: [BoardRowItem] {
        store.board.testRows.filter { row in
            let st = row.agent?.autoTest?.status
            switch filter {
            case .all:
                return true
            case .issues:
                return st == .bugFound || st == .error
            case .passed:
                return st == .passed
            case .untested:
                return st == nil || st == .idle || st == .skipped
            }
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    summaryRow
                }

                Section {
                    Picker("絞り込み", selection: $filter) {
                        ForEach(Filter.allCases) { f in
                            Text(f.rawValue).tag(f)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                }

                if filteredRows.isEmpty {
                    Section {
                        ContentUnavailableView(
                            "該当するテスト項目がありません",
                            systemImage: "checkmark.shield",
                            description: Text("Orca の回答が返ると、テスト可能なプロジェクトは自動的に検証されます。")
                        )
                        .padding(.vertical, 20)
                    }
                    .listRowBackground(Color.clear)
                } else {
                    Section("プロジェクト別テスト状況 (\(filteredRows.count))") {
                        ForEach(filteredRows) { row in
                            testRow(row)
                                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                                    if let sid = row.questionSessionId {
                                        Button {
                                            Task {
                                                _ = await store.runAutoTest(sessionId: sid, projectName: row.projectLabel ?? "Orca")
                                            }
                                        } label: {
                                            Label("再テスト", systemImage: "play.fill")
                                        }
                                        .tint(AppTheme.accent)
                                    }
                                }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .refreshable {
                await store.refreshAll()
            }
            .navigationTitle("自動テスト")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("更新")
                }
            }
            .navigationDestination(for: HomeRoute.self) { route in
                switch route {
                case .orcaSession(let sid, let rid):
                    OrcaSessionView(sessionId: sid, repoId: rid)
                case .orcaProject(let rid):
                    OrcaSessionView(sessionId: nil, repoId: rid)
                case .task(let tid):
                    TaskDetailView(taskId: tid)
                }
            }
            .sheet(item: $selectedRow) { row in
                AutoTestDetailSheet(row: row) { sid, rid in
                    path.append(HomeRoute.orcaSession(sessionId: sid, repoId: rid))
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
        }
    }

    private var summaryRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if summary.testing > 0 {
                    LivePulseDot(color: AppTheme.accent, size: 8)
                    Text("\(summary.runningProject) をテスト中…")
                        .font(.subheadline.weight(.semibold))
                } else if summary.bug > 0 {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.danger)
                    Text("不具合検出 \(summary.bug) 件")
                        .font(.subheadline.weight(.semibold))
                } else {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(AppTheme.done)
                    Text("自動テスト稼働中")
                        .font(.subheadline.weight(.semibold))
                }
                Spacer()
                if !summary.latestProject.isEmpty && !summary.latestTimeStr.isEmpty {
                    Text("\(summary.latestProject) · \(summary.latestTimeStr)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            HStack(spacing: 14) {
                Text("合格 \(summary.passed)")
                    .font(.caption.weight(.medium).monospacedDigit())
                    .foregroundStyle(AppTheme.done)
                if summary.bug + summary.error > 0 {
                    Text("問題 \(summary.bug + summary.error)")
                        .font(.caption.weight(.medium).monospacedDigit())
                        .foregroundStyle(AppTheme.danger)
                }
                if summary.testing > 0 {
                    Text("実行中 \(summary.testing)")
                        .font(.caption.weight(.medium).monospacedDigit())
                        .foregroundStyle(AppTheme.accent)
                }
                Text("待機・対象外 \(summary.skipped + summary.untested)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private func testRow(_ row: BoardRowItem) -> some View {
        let sid = row.questionSessionId
        let isRunning = sid.map { store.testingSessionIds.contains($0) } ?? false
        let at = row.agent?.autoTest
        let badge: (label: String, tone: StatusTone)? = isRunning
            ? (label: "テスト中…", tone: .live)
            : StatusMeta.autoTestBadge(at, agentState: row.agent?.state)

        return HStack(alignment: .center, spacing: 12) {
            Button {
                selectedRow = row
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(row.projectLabel ?? "Orca")
                            .font(.body.weight(.medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        if let badge {
                            StatusPill(
                                text: badge.label,
                                tone: badge.tone,
                                showPulse: isRunning || at?.status == .running || at?.status == .judging
                            )
                        }
                        Spacer(minLength: 4)
                        if let updated = at?.updatedAt, !updated.isEmpty {
                            Text(DateFormatting.shortTime(fromISO: updated))
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.tertiary)
                        }
                    }

                    if let sum = at?.summary, !sum.isEmpty {
                        Text(sum)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    } else if let reason = at?.judgmentReason, !reason.isEmpty {
                        Text(reason)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    } else {
                        Text(row.displayTitle)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if let sid {
                Button {
                    Task {
                        _ = await store.runAutoTest(sessionId: sid, projectName: row.projectLabel ?? "Orca")
                    }
                } label: {
                    if isRunning {
                        ProgressView()
                            .frame(width: 34, height: 34)
                    } else {
                        Image(systemName: "play.circle.fill")
                            .font(.title2)
                            .foregroundStyle(store.runner.connected ? AppTheme.accent : Color.secondary.opacity(0.32))
                    }
                }
                .buttonStyle(.plain)
                .frame(width: 44, height: 44)
                .disabled(isRunning || !store.runner.connected)
                .accessibilityLabel("再テストを実行")
            }
        }
        .padding(.vertical, 2)
    }
}
