import SwiftUI

/// Subtle live indicator dot honoring Reduce Motion.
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
                withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: true)) {
                    isDimmed = true
                }
            }
    }
}

/// Calm Apple-native status capsule (soft tinted fill, SF Pro text, zero hazard colors).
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
                .font(monospaced ? .caption2.weight(.medium).monospacedDigit() : .caption2.weight(.medium))
                .lineLimit(1)
        }
        .foregroundStyle(foregroundColor)
        .padding(.horizontal, 8)
        .padding(.vertical, 3.5)
        .background(backgroundColor, in: Capsule())
    }

    private var foregroundColor: Color {
        switch tone {
        case .alert: return AppTheme.alert
        case .live: return AppTheme.live
        case .done: return AppTheme.done
        case .danger: return AppTheme.danger
        case .neutral: return .secondary
        }
    }

    private var backgroundColor: Color {
        switch tone {
        case .alert: return AppTheme.alertSurface
        case .live: return AppTheme.liveSurface
        case .done: return AppTheme.doneSurface
        case .danger: return AppTheme.dangerSurface
        case .neutral: return AppTheme.subtleFill
        }
    }
}

/// Quiet Apple-native project metadata label.
struct ProjectTag: View {
    let name: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "folder.fill")
                .font(.caption2)
                .foregroundStyle(AppTheme.accent.opacity(0.8))
            Text(name)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }
}

/// Leading Apple-native circular status emblem (`34x34 pt`).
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
            Circle()
                .fill(backgroundColor)
                .frame(width: 34, height: 34)

            switch kind {
            case .question(let isDeviceAction):
                if isDeviceAction {
                    Image(systemName: "laptopcomputer.and.iphone")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(AppTheme.alert)
                } else {
                    Text("?")
                        .font(.headline.weight(.bold))
                        .foregroundStyle(AppTheme.alert)
                }
            case .live:
                LivePulseDot(color: AppTheme.live, size: 9, animate: true)
            case .done:
                Image(systemName: "checkmark")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(AppTheme.done)
            case .danger:
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(AppTheme.danger)
            case .memo:
                Circle()
                    .strokeBorder(Color.secondary.opacity(0.45), lineWidth: 1.75)
                    .frame(width: 12, height: 12)
            }
        }
        .accessibilityHidden(true)
    }

    private var backgroundColor: Color {
        switch kind {
        case .question: return AppTheme.alertSurface
        case .live: return AppTheme.liveSurface
        case .done: return AppTheme.doneSurface
        case .danger: return AppTheme.dangerSurface
        case .memo: return AppTheme.subtleFill
        }
    }
}

// MARK: - Quizlet-Layout Spatial Primitives (100% Apple Native Visuals)

/// Quizlet Learn Mode top progress rail styled 100% Apple Native:
/// Thin Apple Blue capsule track + tabular `1 / N` counter + circular step controls.
struct QuizletProgressRail: View {
    let title: String
    let currentIndex: Int
    let totalCount: Int
    var accentColor: Color = AppTheme.accent
    var onPrev: (() -> Void)? = nil
    var onNext: (() -> Void)? = nil

    private var progress: CGFloat {
        guard totalCount > 0 else { return 0 }
        return max(0.08, min(1.0, CGFloat(currentIndex + 1) / CGFloat(totalCount)))
    }

    var body: some View {
        HStack(spacing: 12) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(AppTheme.subtleFill)
                    Capsule()
                        .fill(accentColor)
                        .frame(width: geo.size.width * progress)
                        .animation(.spring(response: 0.34, dampingFraction: 0.84), value: progress)
                }
            }
            .frame(height: 5)

            Text("\(min(currentIndex + 1, max(1, totalCount))) / \(max(1, totalCount))")
                .font(.caption.weight(.medium).monospacedDigit())
                .foregroundStyle(.secondary)

            if totalCount > 1, let onPrev, let onNext {
                HStack(spacing: 6) {
                    Button {
                        Haptics.light()
                        onPrev()
                    } label: {
                        Image(systemName: "chevron.left")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.primary)
                            .frame(width: 30, height: 30)
                            .background(AppTheme.subtleFill, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("前へ")

                    Button {
                        Haptics.light()
                        onNext()
                    } label: {
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.primary)
                            .frame(width: 30, height: 30)
                            .background(AppTheme.subtleFill, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("次へ")
                }
            }
        }
    }
}

/// Quizlet Learn Mode numbered choice tile (`1`, `2`, `3`, `4`) dressed 100% in native Apple visuals.
struct AppleChoiceTile: View {
    let number: Int
    let title: String
    var subtitle: String? = nil
    var detailLine: String? = nil
    var badgeLabel: String? = nil
    var isSelected: Bool = false
    var isRecommended: Bool = false
    var isLoading: Bool = false
    var disabled: Bool = false
    let action: () -> Void

    var body: some View {
        Button {
            Haptics.light()
            action()
        } label: {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    Circle()
                        .fill(badgeBackground)
                        .frame(width: 28, height: 28)

                    if isLoading {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(isSelected ? .white : AppTheme.accent)
                    } else if isSelected {
                        Image(systemName: "checkmark")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.white)
                    } else {
                        Text("\(number)")
                            .font(.footnote.weight(.semibold).monospacedDigit())
                            .foregroundStyle(isRecommended ? AppTheme.accent : .secondary)
                    }
                }
                .padding(.top, 1)

                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(title)
                            .font(.body.weight(.medium))
                            .foregroundStyle(.primary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        if let badgeLabel, !badgeLabel.isEmpty {
                            Text(badgeLabel)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(AppTheme.accent)
                        }
                    }

                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    if let detailLine, !detailLine.isEmpty {
                        Text(detailLine)
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
            .background(
                tileBackground,
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(tileBorder, lineWidth: isSelected ? 1.5 : 0.75)
            )
        }
        .buttonStyle(AppleChoiceTileButtonStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.45 : 1.0)
    }

    private var badgeBackground: Color {
        if isSelected { return AppTheme.accent }
        if isRecommended { return AppTheme.accentSurface }
        return AppTheme.subtleFill
    }

    private var tileBackground: Color {
        if isSelected { return AppTheme.accentSurface }
        return AppTheme.surfaceBackground
    }

    private var tileBorder: Color {
        if isSelected { return AppTheme.accent }
        if isRecommended { return AppTheme.accentBorder }
        return AppTheme.hairline.opacity(0.45)
    }
}

private struct AppleChoiceTileButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.985 : 1.0)
            .animation(.spring(response: 0.22, dampingFraction: 0.8), value: configuration.isPressed)
    }
}
