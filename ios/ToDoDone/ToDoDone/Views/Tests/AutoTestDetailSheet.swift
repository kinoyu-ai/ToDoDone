import SwiftUI

/// Clean Apple Native sheet for auto-test details with Liquid Glass bottom bar.
struct AutoTestDetailSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let row: BoardRowItem
    let onOpenChat: (String, String?) -> Void

    @State private var latestResult: AutoTestResult?
    @State private var isTesting = false

    private var autoTest: AutoTestResult? {
        latestResult ?? row.agent?.autoTest
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 8) {
                        ProjectTag(name: row.projectLabel ?? "Orca")
                        if let badge = StatusMeta.autoTestBadge(autoTest, agentState: row.agent?.state) {
                            StatusPill(text: badge.label, tone: badge.tone)
                        }
                        if autoTest?.reportedToOrca == true {
                            Text("報告済")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                    }

                    if let at = autoTest {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("判定・サマリー")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Text(at.summary.isEmpty ? at.judgmentReason : at.summary)
                                .font(.body)
                                .fixedSize(horizontal: false, vertical: true)
                            if !at.judgmentReason.isEmpty && at.judgmentReason != at.summary {
                                Text(at.judgmentReason)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            if !at.updatedAt.isEmpty {
                                Text("実行時刻: \(DateFormatting.shortMonthDayTime(fromISO: at.updatedAt))")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.tertiary)
                            }
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .appleContentCard(cornerRadius: 20)

                        if !at.commandSummary.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("実行チェック")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                ForEach(at.commandSummary, id: \.self) { cmd in
                                    HStack {
                                        Image(systemName: cmd.contains("FAIL") ? "xmark.circle.fill" : "checkmark.circle.fill")
                                            .foregroundStyle(cmd.contains("FAIL") ? AppTheme.danger : AppTheme.done)
                                        Text(cmd)
                                            .font(.subheadline.monospaced())
                                        Spacer()
                                    }
                                }
                            }
                            .padding(16)
                            .appleContentCard(cornerRadius: 20)
                        }

                        if !at.bugs.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("検出された不具合 (\(at.bugs.count)件)")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(AppTheme.danger)
                                ForEach(at.bugs) { bug in
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(bug.title)
                                            .font(.subheadline.weight(.semibold))
                                        Text(bug.detail)
                                            .font(.footnote)
                                            .foregroundStyle(.secondary)
                                    }
                                    .padding(14)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(AppTheme.dangerSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                }
                            }
                        }
                    } else {
                        ContentUnavailableView(
                            "自動テスト未実行",
                            systemImage: "flask",
                            description: Text("下の「再テストを実行」から今すぐ検証できます。")
                        )
                        .padding(.vertical, 20)
                    }
                }
                .padding(16)
            }
            .background(AppTheme.groupedBackground)
            .safeAreaInset(edge: .bottom) {
                if let sid = row.questionSessionId {
                    HStack(spacing: 10) {
                        Button {
                            Task { await runRetest(sessionId: sid) }
                        } label: {
                            if isTesting {
                                ProgressView()
                                    .frame(maxWidth: .infinity, minHeight: 42)
                            } else {
                                Label("再テストを実行", systemImage: "play.fill")
                                    .font(.subheadline.weight(.semibold))
                                    .frame(maxWidth: .infinity, minHeight: 42)
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(AppTheme.accent)
                        .disabled(isTesting || !store.runner.connected)

                        Button {
                            let rid = row.project?.repoId
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                                onOpenChat(sid, rid)
                            }
                        } label: {
                            Label("会話", systemImage: "bubble.left.and.bubble.right")
                                .font(.subheadline.weight(.medium))
                                .frame(minWidth: 88, minHeight: 42)
                        }
                        .buttonStyle(.bordered)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .liquidGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous), prominent: true)
                    .padding(.horizontal, 14)
                    .padding(.bottom, 8)
                }
            }
            .navigationTitle("テスト詳細")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { dismiss() }
                }
            }
        }
    }

    private func runRetest(sessionId: String) async {
        guard !isTesting else { return }
        isTesting = true
        defer { isTesting = false }
        if let result = await store.runAutoTest(sessionId: sessionId, projectName: row.projectLabel ?? "Orca") {
            latestResult = result
        }
    }
}
