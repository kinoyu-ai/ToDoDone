import SwiftUI

/// Autonomous Mem0 distillation, auto-generated improvement proposals,
/// and auto-selected option results displayed natively for iPhone.
struct ImprovementsTabView: View {
    @Environment(AppStore.self) private var store
    @State private var showDismissed = false
    @State private var busyProposalId: String?

    private var visibleProposals: [ImprovementProposal] {
        store.autonomy.proposals.filter { showDismissed || $0.status != "dismissed" }
    }

    private var dismissedCount: Int {
        store.autonomy.proposals.filter { $0.status == "dismissed" }.count
    }

    var body: some View {
        NavigationStack {
            List {
                // 1. Control & Distillation Status
                Section {
                    statusCard
                }

                // 2. Autonomous Improvement Proposals with Auto-Selected Options
                Section {
                    if visibleProposals.isEmpty {
                        ContentUnavailableView {
                            Label(
                                store.settings.proposeOnlyMajorIssues
                                    ? "重大なバグ・不整合はありません"
                                    : "改善案はまだありません",
                                systemImage: store.settings.proposeOnlyMajorIssues ? "checkmark.shield" : "sparkles"
                            )
                        } description: {
                            Text(
                                store.autonomy.lastProposalNote
                                    ?? (store.settings.proposeOnlyMajorIssues
                                        ? "大きなバグや不整合が確認されない場合は改善案を作成しません。"
                                        : "「対話を蒸留」または「改善案を生成」をタップすると、Mem0 に蒸留された過去対話から改善案を作り、最適な選択肢を自動で選んで表示します。")
                            )
                        }
                        .padding(.vertical, 12)
                        .listRowBackground(Color.clear)
                    } else {
                        ForEach(visibleProposals) { proposal in
                            proposalCard(proposal)
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    if proposal.status != "dismissed" && proposal.status != "applied" {
                                        Button {
                                            Task { await store.dismissProposal(proposalId: proposal.id) }
                                        } label: {
                                            Label("見送る", systemImage: "eye.slash")
                                        }
                                        .tint(.secondary)
                                    }
                                    Button(role: .destructive) {
                                        Task { await store.deleteProposal(proposalId: proposal.id) }
                                    } label: {
                                        Label("削除", systemImage: "trash")
                                    }
                                }
                        }
                    }
                } header: {
                    HStack {
                        Text("改善案・優先度順 (\(visibleProposals.count))")
                        Spacer()
                        if dismissedCount > 0 {
                            Button(showDismissed ? "見送り済を隠す" : "見送り済 (\(dismissedCount))") {
                                withAnimation(.easeOut(duration: 0.18)) {
                                    showDismissed.toggle()
                                }
                            }
                            .font(.caption.weight(.medium))
                            .textCase(nil)
                        }
                    }
                }

                // 3. Orca Question Auto-Selection Log
                Section("Orca 質問の選択肢 自動選択ログ (\(store.autonomy.autoDecisions.count))") {
                    if store.autonomy.autoDecisions.isEmpty {
                        Text("Orca エージェントから質問が届くと、Mem0 の記憶に基づいて自動で選択肢を選び、結果がここに記録されます。")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 4)
                    } else {
                        ForEach(store.autonomy.autoDecisions) { dec in
                            autoDecisionRow(dec)
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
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
                        Image(systemName: "sparkles")
                            .fontWeight(.semibold)
                    }
                    .disabled(store.autonomy.generatingProposals || store.autonomy.distillation.running)
                    .accessibilityLabel("改善案を生成")
                }
            }
            .task {
                await store.refreshAutonomy()
            }
        }
    }

    private var statusCard: some View {
        let dist = store.autonomy.distillation
        let memCount = store.mem0Health?.totalMemories ?? 0

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                if dist.running || store.autonomy.generatingProposals {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "sparkles")
                        .foregroundStyle(AppTheme.live)
                }
                Text(
                    dist.running
                        ? "対話を Mem0 へ蒸留中…"
                        : (store.autonomy.generatingProposals ? "改善案と自動選択を生成中…" : "Mem0 自律改善エンジン")
                )
                .font(.subheadline.weight(.semibold))
                Spacer()
                StatusPill(text: "Mem0 \(memCount)件", tone: .done, monospaced: true)
            }

            Text(
                dist.running
                    ? "処理中: \(dist.processedCount)件 · 新規記憶 +\(dist.memoriesAdded)件"
                    : (dist.lastRunAt != nil
                        ? "最終蒸留: スキャン \(dist.totalScanned)件 · 新規記憶 \(dist.memoriesAdded)件"
                        : "過去の Orca / Antigravity 対話を Mem0 に蒸留し、改善案と最適選択肢を自動生成します。")
            )
            .font(.caption)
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
                    Label(dist.running ? "蒸留中…" : "対話を蒸留", systemImage: "brain")
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(dist.running || !store.runner.connected)

                Button {
                    Task { await store.generateProposals(count: 3) }
                } label: {
                    Label(
                        store.autonomy.generatingProposals
                            ? "確認中…"
                            : (store.settings.proposeOnlyMajorIssues ? "バグ・不整合を確認" : "改善案を生成"),
                        systemImage: "sparkles"
                    )
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(AppTheme.primaryButtonBackground)
                .foregroundStyle(AppTheme.primaryButtonForeground)
                .disabled(store.autonomy.generatingProposals || dist.running)
            }
        }
        .padding(.vertical, 4)
    }

    private func proposalCard(_ proposal: ImprovementProposal) -> some View {
        let isBusy = busyProposalId == proposal.id
        let eff = proposal.effectiveness
        let effTone: StatusTone = {
            switch eff?.grade {
            case "high": return .done
            case "medium": return .live
            case "low": return .danger
            default: return .neutral
            }
        }()
        let statusTone: StatusTone = {
            switch proposal.status {
            case "applied", "selected": return .done
            case "executing": return .live
            case "failed": return .danger
            default: return .neutral
            }
        }()

        return VStack(alignment: .leading, spacing: 10) {
            // Badges
            HStack(spacing: 6) {
                ProjectTag(name: proposal.projectName)
                StatusPill(text: eff?.badgeLabel ?? "低優先 · 未評価", tone: effTone)
                if let sev = proposal.severityLabel {
                    StatusPill(text: sev, tone: .danger)
                }
                StatusPill(text: proposal.statusLabel, tone: statusTone)
                Spacer()
                if let conf = proposal.selectionConfidence {
                    Text("\(conf)%")
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }

            // Title & Problem
            Text(proposal.title)
                .font(.headline)
                .fixedSize(horizontal: false, vertical: true)

            Text(proposal.problem)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)

            if let ev = proposal.issueEvidence, !ev.isEmpty {
                Text("検出根拠: \(ev)")
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }

            // Effectiveness evaluation evidence basis
            if let eff, !eff.basis.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text("効果評価の根拠")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.primary)
                        if let rate = eff.executionSuccessRate {
                            Text("実行成功率 \(rate)%")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        if let obs = eff.observedPassRate {
                            Text("画面観測 \(obs)%")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    ForEach(eff.basis, id: \.self) { line in
                        Text("・\(line)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            // Mem0 Basis
            if !proposal.memoryBasis.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Mem0 根拠")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                    ForEach(proposal.memoryBasis, id: \.self) { basis in
                        Text("・\(basis)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            // Options with auto-selected option highlighted
            VStack(alignment: .leading, spacing: 6) {
                Text("選択肢（タップで切替）")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.tertiary)

                ForEach(proposal.options) { opt in
                    let isSelected = opt.id == proposal.selectedOptionId
                    Button {
                        guard !isBusy, proposal.status != "executing" else { return }
                        Task {
                            busyProposalId = proposal.id
                            await store.selectProposalOption(proposalId: proposal.id, optionId: opt.id)
                            busyProposalId = nil
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(alignment: .top, spacing: 6) {
                                Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(isSelected ? AppTheme.done : .secondary)
                                Text(opt.label)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.primary)
                                    .multilineTextAlignment(.leading)
                                Spacer()
                                if isSelected {
                                    Text(proposal.selectedBy == "user" ? "選択中" : "自動選択")
                                        .font(.caption2.weight(.bold))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(AppTheme.done, in: Capsule())
                                        .foregroundStyle(.white)
                                }
                            }
                            Text(opt.summary)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.leading)
                            Text("+ \(opt.pros) / - \(opt.cons)")
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                                .multilineTextAlignment(.leading)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            isSelected ? AppTheme.doneSurface : AppTheme.subtleFill,
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(isSelected ? AppTheme.done : Color.clear, lineWidth: 1.5)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }

            // Selection Reason Box
            if let opt = proposal.selectedOption, let reason = proposal.selectionReason, !reason.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Label(
                        proposal.selectedBy == "user" ? "選択中: \(opt.label)" : "自動選択結果: \(opt.label)",
                        systemImage: "checkmark.seal.fill"
                    )
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.live)

                    Text(reason)
                        .font(.caption)
                        .foregroundStyle(.primary)
                        .fixedSize(horizontal: false, vertical: true)

                    if let summary = proposal.executionSummary, !summary.isEmpty {
                        Text("実行状況: \(summary)")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.top, 2)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.liveSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            // Execute CTA
            if proposal.status != "executing" && proposal.status != "applied" {
                Button {
                    Task {
                        busyProposalId = proposal.id
                        await store.executeProposal(proposalId: proposal.id)
                        busyProposalId = nil
                    }
                } label: {
                    HStack {
                        if isBusy {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "play.fill")
                        }
                        Text("選択案を Orca で実行")
                            .font(.subheadline.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 4)
                }
                .buttonStyle(.borderedProminent)
                .tint(AppTheme.primaryButtonBackground)
                .foregroundStyle(AppTheme.primaryButtonForeground)
                .disabled(isBusy || proposal.selectedOption == nil)
            }
        }
        .padding(.vertical, 6)
        .opacity(eff?.demoted == true ? 0.72 : 1.0)
    }

    private func autoDecisionRow(_ dec: AutoDecisionRecord) -> some View {
        let tone: StatusTone = {
            switch dec.status {
            case "auto_sent", "completed_no_action": return .done
            case "skipped_unsafe": return .alert
            case "failed": return .danger
            default: return .live
            }
        }()

        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                ProjectTag(name: dec.projectName)
                StatusPill(text: dec.statusLabel, tone: tone)
                Spacer()
                Text("\(dec.confidence)%")
                    .font(.caption2.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            Text(dec.questionHeadline)
                .font(.subheadline.weight(.semibold))
            Text(dec.questionSummary)
                .font(.caption)
                .foregroundStyle(.secondary)

            if let label = dec.selectedLabel {
                VStack(alignment: .leading, spacing: 2) {
                    Text("選択案: \(label)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.primary)
                    Text(dec.reason)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if dec.status == "suggested" && store.runner.connected {
                Button {
                    Task { await store.autoSelectOrcaSession(sessionId: dec.sessionId, sendNow: true) }
                } label: {
                    Label("この選択で Orca へ送信", systemImage: "paperplane.fill")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(.vertical, 4)
    }
}
