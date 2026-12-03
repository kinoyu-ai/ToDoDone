import SwiftUI

/// Clean Apple Reminders / Mail-inspired list row for `todoo` memos and Orca sessions.
/// Quiet visual hierarchy: circular status glyph on left, crisp title + subtle metadata line,
/// zero pill spam.
struct BoardRowView: View {
    let row: BoardRowItem
    let isTesting: Bool

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            RowStatusGlyph(kind: glyphKind)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(row.displayTitle)
                        .font(.body.weight(row.hasQuestion ? .semibold : .regular))
                        .foregroundStyle(.primary)
                        .lineLimit(2)

                    Spacer(minLength: 4)

                    if !relativeTime.isEmpty {
                        Text(relativeTime)
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.tertiary)
                    }
                }

                if let preview = row.previewSubtitle, !preview.isEmpty {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                HStack(spacing: 6) {
                    if let projectLabel = row.projectLabel, !projectLabel.isEmpty {
                        Text(projectLabel)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }

                    if let statusText = primaryStatusText {
                        if row.projectLabel != nil {
                            Text("·")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                        }
                        Text(statusText.label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(statusText.color)
                            .lineLimit(1)
                    }

                    if let testText = testStatusText {
                        Text("·")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                        Text(testText.label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(testText.color)
                            .lineLimit(1)
                    }
                }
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

    private var primaryStatusText: (label: String, color: Color)? {
        if row.hasQuestion {
            if let kind = row.agent?.humanAction?.kind, kind != .none {
                return (kind.label, AppTheme.alert)
            }
            if row.task?.status == .needsReview {
                return ("確認待ち", AppTheme.alert)
            }
            return ("要回答", AppTheme.alert)
        }
        if let task = row.task {
            let meta = StatusMeta.display(for: task.status)
            if task.status == .done {
                return ("完了", AppTheme.done)
            }
            if task.status == .draft || task.status == .memoOnly {
                if task.detectAfter != nil && task.autoWatch {
                    return ("まもなく開始", AppTheme.live)
                }
                return nil
            }
            return (meta.label, toneColor(meta.tone))
        }
        if let agent = row.agent, agent.state == "working" {
            return ("稼働中", AppTheme.live)
        }
        return nil
    }

    private var testStatusText: (label: String, color: Color)? {
        if isTesting {
            return ("テスト中…", AppTheme.live)
        }
        guard let at = row.agent?.autoTest else { return nil }
        switch at.status {
        case .passed, .bugFound, .running, .judging, .error:
            if let badge = StatusMeta.autoTestBadge(at, agentState: row.agent?.state) {
                return (badge.label, toneColor(badge.tone))
            }
            return nil
        default:
            return nil
        }
    }

    private func toneColor(_ tone: StatusTone) -> Color {
        switch tone {
        case .alert: return AppTheme.alert
        case .live: return AppTheme.live
        case .done: return AppTheme.done
        case .danger: return AppTheme.danger
        case .neutral: return .secondary
        }
    }
}
