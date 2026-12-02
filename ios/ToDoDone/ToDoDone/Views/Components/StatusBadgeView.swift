import SwiftUI

/// Pulsing live indicator dot that honors Reduce Motion.
struct LivePulseDot: View {
    let color: Color
    var size: CGFloat = 8
    var animate: Bool = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isDimmed = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .opacity(animate && !reduceMotion && isDimmed ? 0.35 : 1.0)
            .onAppear {
                guard animate, !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) {
                    isDimmed = true
                }
            }
    }
}

/// Compact pill badge aligned to `todoo` Live Gate status semantics.
struct StatusPill: View {
    let text: String
    let tone: StatusTone
    var monospaced: Bool = false
    var showPulse: Bool = false

    var body: some View {
        HStack(spacing: 5) {
            if showPulse {
                LivePulseDot(color: foregroundColor, size: 6, animate: true)
            }
            Text(text)
                .font(monospaced ? .caption2.weight(.semibold).monospaced() : .caption2.weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(foregroundColor)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(backgroundColor, in: Capsule())
    }

    private var foregroundColor: Color {
        switch tone {
        case .alert: return AppTheme.alertInk
        case .live: return AppTheme.live
        case .done: return AppTheme.done
        case .danger: return AppTheme.danger
        case .neutral: return .secondary
        }
    }

    private var backgroundColor: Color {
        switch tone {
        case .alert: return AppTheme.alert
        case .live: return AppTheme.liveSurface
        case .done: return AppTheme.doneSurface
        case .danger: return AppTheme.dangerSurface
        case .neutral: return AppTheme.subtleFill
        }
    }
}

/// Project identifier tag rendered cleanly with SF Symbol.
struct ProjectTag: View {
    let name: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "folder")
                .font(.caption2)
            Text(name)
                .font(.caption.monospaced())
                .lineLimit(1)
        }
        .foregroundStyle(.secondary)
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

/// Leading square status emblem for Home & List rows (`36x36 pt`).
struct RowStatusGlyph: View {
    enum Kind {
        case question(isDeviceAction: Bool)
        case live
        case done
        case danger
        case memo
    }

    let kind: Kind

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(backgroundColor)
                .frame(width: 36, height: 36)

            switch kind {
            case .question(let isDeviceAction):
                if isDeviceAction {
                    Image(systemName: "laptopcomputer.and.iphone")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(AppTheme.alertInk)
                } else {
                    Text("?")
                        .font(.headline.weight(.bold).monospaced())
                        .foregroundStyle(AppTheme.alertInk)
                }
            case .live:
                LivePulseDot(color: AppTheme.live, size: 10, animate: true)
            case .done:
                Image(systemName: "checkmark")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(AppTheme.done)
            case .danger:
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AppTheme.danger)
            case .memo:
                Image(systemName: "note.text")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityHidden(true)
    }

    private var backgroundColor: Color {
        switch kind {
        case .question: return AppTheme.alert
        case .live: return AppTheme.liveSurface
        case .done: return AppTheme.doneSurface
        case .danger: return AppTheme.dangerSurface
        case .memo: return AppTheme.subtleFill
        }
    }
}
