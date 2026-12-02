import SwiftUI

/// Scannable iPhone row cell for both `todoo` memos and live Orca sessions.
/// Glanceable in < 1 second: status glyph on left, memo/headline, 2-line preview, compact metadata pills.
struct BoardRowView: View {
    let row: BoardRowItem
    let isTesting: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            RowStatusGlyph(kind: glyphKind)
                .padding(.top, 2)

            VStack(alignment: .leading, spacing: 5) {
                // Title & relative time
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(row.displayTitle)
                        .font(.body.weight(row.hasQuestion ? .semibold : .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(2)

                    Spacer(minLength: 4)

                    if !relativeTime.isEmpty {
                        Text(relativeTime)
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.tertiary)
                    }
                }

                // Short preview line (question summary, test result, or memo detail)
                if let preview = row.previewSubtitle, !preview.isEmpty {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }

                // Metadata pills row
                HStack(spacing: 6) {
                    if let projectLabel = row.projectLabel, !projectLabel.isEmpty {
                        ProjectTag(name: projectLabel)
                    }

                    if let primaryBadge {
                        StatusPill(
                            text: primaryBadge.label,
                            tone: primaryBadge.tone,
                            monospaced: primaryBadge.mono,
                            showPulse: primaryBadge.pulse
                        )
                    }

                    if let testBadge {
                        StatusPill(
                            text: testBadge.label,
                            tone: testBadge.tone,
                            showPulse: isTesting || row.agent?.autoTest?.status == .running || row.agent?.autoTest?.status == .judging
                        )
                    }
                }
                .padding(.top, 1)
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }

    private var glyphKind: RowStatusGlyph.Kind {
        if row.hasQuestion {
            let isDevice = row.agent?.humanAction?.kind == .deviceAction
            return .question(isDeviceAction: isDevice)
        }
        if row.isActive || isTesting { return .live }
        if row.task?.status == .failed || row.agent?.autoTest?.status == .bugFound { return .danger }
        if row.isDone { return .done }
        return .memo
    }

    private var relativeTime: String {
        if let iso = row.task?.updatedAt {
            return DateFormatting.relativeString(fromISO: iso)
        }
        if row.updatedAtMs > 0 {
            return DateFormatting.relativeString(fromEpochMs: row.updatedAtMs)
        }
        return ""
    }

    private var primaryBadge: (label: String, tone: StatusTone, mono: Bool, pulse: Bool)? {
        if row.hasQuestion {
            if let kind = row.agent?.humanAction?.kind, kind != .none {
                return (kind.label, .alert, false, false)
            }
            if row.task?.status == .needsReview {
                return ("確認待ち", .alert, false, false)
            }
            return ("要回答", .alert, false, false)
        }
        if let task = row.task {
            let meta = StatusMeta.display(for: task.status)
            if task.status == .done {
                return ("完了", .done, false, false)
            }
            if task.status == .draft || task.status == .memoOnly {
                if task.detectAfter != nil && task.autoWatch {
                    return ("まもなく開始", .live, false, true)
                }
                return nil
            }
            return (meta.label, meta.tone, false, meta.active)
        }
        if let agent = row.agent, agent.state == "working" {
            return ("稼働中", .live, false, true)
        }
        return nil
    }

    private var testBadge: (label: String, tone: StatusTone)? {
        if isTesting {
            return ("テスト中…", .live)
        }
        guard let at = row.agent?.autoTest else { return nil }
        // Only show meaningful test badges on Home rows to keep visual noise minimal
        switch at.status {
        case .passed, .bugFound, .running, .judging, .error:
            return StatusMeta.autoTestBadge(at, agentState: row.agent?.state)
        default:
            return nil
        }
    }
}
