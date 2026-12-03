import SwiftUI

/// Autonomous Improvement Proposals screen combining Quizlet Learn Mode's choice layout
/// (`QuizletProgressRail` + numbered `AppleChoiceTile`) with 100% native Apple visuals.
struct ImprovementsTabView: View {
    @Environment(AppStore.self) private var store

    private enum DisplayMode: String, CaseIterable, Identifiable {
        case deck = "集中モード"
        case list = "一覧"
        var id: String { rawValue }
    }

    @State private var displayMode: DisplayMode = .deck
    @State private var deckIndex = 0
    @State private var showDismissed = false
    @State private var expandedBasisIds: Set<String> = []
    @State private var busyProposalId: String?

    private var visibleProposals: [ImprovementProposal] {
        store.autonomy.proposals.filter { showDismissed || $0.status != "dismissed" }
    }

    private var dismissedCount: Int {
        store.autonomy.proposals.filter { $0.status == "dismissed" }.count
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    statusCard

                    // Proposals Header & Mode Toggle
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            Text("改善案（\(visibleProposals.count)件）")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Spacer()
                            if dismissedCount > 0 {
                                Button(showDismissed ? "見送り済を隠す" : "見送り済 (\(dismissedCount))") {
                                    withAnimation(.easeOut(duration: 0.18)) {
                                        showDismissed.toggle()
                                    }
                                }
                                .font(.caption.weight(.medium))
                                .foregroundStyle(AppTheme.accent)
                            }
                        }
                        .padding(.horizontal, 4)

                        if visibleProposals.count > 1 {
                            Picker("表示切替", selection: $displayMode) {
                                ForEach(DisplayMode.allCases) { mode in
                                    Text(mode.rawValue).tag(mode)
                                }
                            }
                            .pickerStyle(.segmented)
                        }

                        if visibleProposals.isEmpty {
                            ContentUnavailableView {
                                Label(
                                    store.settings.proposeOnlyMajorIssues
                                        ? "対応が必要な不具合はありません"
                                        : "改善案はまだありません",
                                    systemImage: store.settings.proposeOnlyMajorIssues ? "checkmark.shield" : "lightbulb"
                                )
                            } description: {
                                Text(
                                    store.autonomy.lastProposalNote
                                        ?? (store.settings.proposeOnlyMajorIssues
                                            ? "大きな不具合や不整合がない場合は静かに待機します。"
                                            : "上のボタンから Mem0 の記憶をもとに改善案と選択肢を作成できます。")
                                )
                            }
                            .padding(.vertical, 24)
                            .frame(maxWidth: .infinity)
                            .appleContentCard(cornerRadius: 22)
                        } else if displayMode == .deck {
                            let safeIndex = min(deckIndex, visibleProposals.count - 1)
                            proposalCard(
                                visibleProposals[safeIndex],
                                deckPosition: (safeIndex, visibleProposals.count)
                            )
                        } else {
                            ForEach(visibleProposals) { proposal in
                                proposalCard(proposal, deckPosition: nil)
                            }
                        }
                    }

                    // Auto-Selection Log
                    VStack(alignment: .leading, spacing: 10) {
                        Text("自動選択の履歴（\(store.autonomy.autoDecisions.count)）")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 4)

                        if store.autonomy.autoDecisions.isEmpty {
                            Text("Orca からの質問に Mem0 の記憶で自動回答すると、ここに記録されます。")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .padding(16)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .appleContentCard(cornerRadius: 18)
                        } else {
                            VStack(spacing: 0) {
                                ForEach(Array(store.autonomy.autoDecisions.enumerated()), id: \.element.id) { idx, dec in
                                    autoDecisionRow(dec)
                                        .padding(14)
                                    if idx < store.autonomy.autoDecisions.count - 1 {
                                        Divider().padding(.leading, 14)
                                    }
                                }
                            }
                            .appleContentCard(cornerRadius: 20)
                        }
                    }
                }
                .padding(16)
            }
            .background(AppTheme.groupedBackground)
            .refreshable {
                await store.refreshAutonomy()
                await store.refreshMem0Health()
            }
            .navigationTitle("改善案")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        Task { await store.triggerDistillation(force: false) }
                    } label: {
                        Image(systemName: "brain")
                    }
                    .disabled(store.autonomy.distillation.running || !store.runner.connected)
                    .accessibilityLabel("対話を Mem0 に蒸留")

                    Button {
                        Task { await store.generateProposals(count: 3) }
                    } label: {
                        Image(systemName: "lightbulb")
                    }
                    .disabled(store.autonomy.generatingProposals || store.autonomy.distillation.running)
                    .accessibilityLabel("改善案を確認")
                }
            }
            .task {
                await store.refreshAutonomy()
            }
            .onChange(of: visibleProposals.count) { _, newCount in
                if newCount > 0 && deckIndex >= newCount {
                    deckIndex = newCount - 1
                }
            }
        }
    }

    private var statusCard: some View {
        let dist = store.autonomy.distillation
        let memCount = store.mem0Health?.totalMemories ?? 0

        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                if dist.running || store.autonomy.generatingProposals {
                    ProgressView().controlSize(.small)
                }
                Text(
                    dist.running
                        ? "対話を Mem0 へ蒸留中…"
                        : (store.autonomy.generatingProposals ? "改善案を確認中…" : "自律改善と自動選択")
                )
                .font(.headline)
                Spacer()
                Text("記憶 \(memCount)件")
                    .font(.caption.weight(.medium).monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            Text(
                dist.running
                    ? "処理中: \(dist.processedCount)件 · 新規記憶 +\(dist.memoriesAdded)件"
                    : (dist.lastRunAt != nil
                        ? "最終蒸留: スキャン \(dist.totalScanned)件 · 新規記憶 \(dist.memoriesAdded)件"
                        : "過去の対話から好みや課題を整理し、必要に応じて改善案を提案します。")
            )
            .font(.footnote)
            .foregroundStyle(.secondary)

            if let note = store.autonomy.lastProposalNote, !note.isEmpty, !store.autonomy.generatingProposals {
                Label(note, systemImage: "checkmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(AppTheme.done)
            }

            if let err = dist.lastError ?? store.autonomy.lastProposalError, !err.isEmpty {
                Label(err, systemImage: "exclamationmark.triangle.fill")
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
            }

            HStack(spacing: 10) {
                Button {
                    Task { await store.triggerDistillation(force: false) }
                } label: {
                    Text(dist.running ? "蒸留中…" : "対話を蒸留")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity, minHeight: 38)
                }
                .buttonStyle(.bordered)
                .disabled(dist.running || !store.runner.connected)

                Button {
                    Task { await store.generateProposals(count: 3) }
                } label: {
                    Text(
                        store.autonomy.generatingProposals
                            ? "確認中…"
                            : (store.settings.proposeOnlyMajorIssues ? "不具合を確認" : "改善案を生成")
                    )
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 38)
                }
                .buttonStyle(.borderedProminent)
                .tint(AppTheme.accent)
                .disabled(store.autonomy.generatingProposals || dist.running)
            }
        }
        .padding(16)
        .appleContentCard(cornerRadius: 22)
    }

    private func proposalCard(
        _ proposal: ImprovementProposal,
        deckPosition: (index: Int, total: Int)?
    ) -> some View {
        let isBusy = busyProposalId == proposal.id
        let eff = proposal.effectiveness
        let isBasisExpanded = expandedBasisIds.contains(proposal.id)
        let hasBasis = (eff?.basis.isEmpty == false) || !proposal.memoryBasis.isEmpty || (proposal.issueEvidence?.isEmpty == false)

        return VStack(alignment: .leading, spacing: 16) {
            // Quizlet Progress Rail in Deck Mode
            if let pos = deckPosition {
                QuizletProgressRail(
                    title: "改善案",
                    currentIndex: pos.index,
                    totalCount: pos.total,
                    accentColor: AppTheme.accent,
                    onPrev: pos.total > 1 ? {
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
                            deckIndex = (deckIndex - 1 + pos.total) % pos.total
                        }
                    } : nil,
                    onNext: pos.total > 1 ? {
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
                            deckIndex = (deckIndex + 1) % pos.total
                        }
                    } : nil
                )
                Divider()
            }

            // Upper Stage: Prompt Zone (Clean Apple Typography)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text(proposal.projectName)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.primary)
                    Text("·")
                        .foregroundStyle(.tertiary)
                    Text(eff?.badgeLabel ?? proposal.statusLabel)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(effColor(eff?.grade))
                    if let sev = proposal.severityLabel {
                        Text("·")
                            .foregroundStyle(.tertiary)
                        Text(sev)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(AppTheme.danger)
                    }
                    Spacer()
                    if let conf = proposal.selectionConfidence {
                        Text("\(conf)%")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.tertiary)
                    }
                }

                Text(proposal.title)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)

                Text(proposal.problem)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)

                if hasBasis {
                    Button {
                        withAnimation(.easeOut(duration: 0.18)) {
                            if isBasisExpanded {
                                expandedBasisIds.remove(proposal.id)
                            } else {
                                expandedBasisIds.insert(proposal.id)
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: isBasisExpanded ? "chevron.down" : "chevron.right")
                                .font(.caption2.weight(.semibold))
                            Text(isBasisExpanded ? "根拠を閉じる" : "評価と Mem0 根拠を見る")
                                .font(.footnote.weight(.medium))
                        }
                        .foregroundStyle(AppTheme.accent)
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 2)

                    if isBasisExpanded {
                        VStack(alignment: .leading, spacing: 6) {
                            if let ev = proposal.issueEvidence, !ev.isEmpty {
                                Text("検出根拠: \(ev)")
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.danger)
                            }
                            if let eff, !eff.basis.isEmpty {
                                ForEach(eff.basis, id: \.self) { line in
                                    Text("・\(line)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            if !proposal.memoryBasis.isEmpty {
                                Text("Mem0 根拠")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                                    .padding(.top, 2)
                                ForEach(proposal.memoryBasis, id: \.self) { basis in
                                    Text("・\(basis)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(AppTheme.groupedBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
            }

            Divider()

            // Lower Stage: Quizlet Numbered Choice Tiles (100% Apple Native)
            VStack(alignment: .leading, spacing: 10) {
                Text("アプローチを選択")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)

                ForEach(Array(proposal.options.enumerated()), id: \.element.id) { idx, opt in
                    let isSelected = opt.id == proposal.selectedOptionId
                    AppleChoiceTile(
                        number: idx + 1,
                        title: opt.label,
                        subtitle: opt.summary,
                        detailLine: "+ \(opt.pros) / − \(opt.cons)",
                        badgeLabel: isSelected ? (proposal.selectedBy == "user" ? "選択中" : "自動選択") : nil,
                        isSelected: isSelected,
                        disabled: isBusy || proposal.status == "executing"
                    ) {
                        Task {
                            busyProposalId = proposal.id
                            await store.selectProposalOption(proposalId: proposal.id, optionId: opt.id)
                            busyProposalId = nil
                        }
                    }
                }
            }

            if let reason = proposal.selectionReason, !reason.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(proposal.selectedBy == "user" ? "選択中の理由" : "自動選択の理由")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Text(reason)
                        .font(.footnote)
                        .foregroundStyle(.primary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let summary = proposal.executionSummary, !summary.isEmpty {
                        Text("実行状況: \(summary)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .padding(.top, 2)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.groupedBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }

            // Action Footer
            HStack(spacing: 10) {
                if proposal.status != "executing" && proposal.status != "applied" {
                    Button {
                        Task {
                            busyProposalId = proposal.id
                            await store.executeProposal(proposalId: proposal.id)
                            busyProposalId = nil
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if isBusy {
                                ProgressView().controlSize(.small)
                            } else {
                                Image(systemName: "play.fill")
                                    .font(.caption)
                            }
                            Text("選択案を Orca で実行")
                                .font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity, minHeight: 42)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.accent)
                    .disabled(isBusy || proposal.selectedOption == nil)
                }

                if proposal.status != "dismissed" && proposal.status != "applied" {
                    Button {
                        Task { await store.dismissProposal(proposalId: proposal.id) }
                    } label: {
                        Text("見送る")
                            .font(.subheadline.weight(.medium))
                            .frame(minWidth: 72, minHeight: 42)
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .padding(18)
        .appleContentCard(cornerRadius: 22)
        .opacity(eff?.demoted == true ? 0.78 : 1.0)
    }

    private func effColor(_ grade: String?) -> Color {
        switch grade {
        case "high": return AppTheme.done
        case "medium": return AppTheme.accent
        case "low": return AppTheme.danger
        default: return .secondary
        }
    }

    private func autoDecisionRow(_ dec: AutoDecisionRecord) -> some View {
        let color: Color = {
            switch dec.status {
            case "auto_sent", "completed_no_action": return AppTheme.done
            case "skipped_unsafe": return AppTheme.alert
            case "failed": return AppTheme.danger
            default: return AppTheme.accent
            }
        }()

        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(dec.projectName)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.primary)
                Text("·")
                    .foregroundStyle(.tertiary)
                Text(dec.statusLabel)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(color)
                Spacer()
                Text("\(dec.confidence)%")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.tertiary)
            }

            Text(dec.questionHeadline)
                .font(.subheadline.weight(.medium))

            if let label = dec.selectedLabel {
                Text("選択: \(label) — \(dec.reason)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if dec.status == "suggested" && store.runner.connected {
                Button {
                    Task { await store.autoSelectOrcaSession(sessionId: dec.sessionId, sendNow: true) }
                } label: {
                    Text("この選択で送信")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(AppTheme.accent)
                .controlSize(.small)
                .padding(.top, 2)
            }
        }
    }
}
