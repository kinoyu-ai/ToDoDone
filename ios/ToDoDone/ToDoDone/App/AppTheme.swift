import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Pure Apple Native + Liquid Glass design tokens for `todoo`.
/// Strictly follows Apple HIG:
/// - Content Layer uses calm Apple system grouped surfaces for effortless readability.
/// - Control Layer (floating buttons, toolbars, reply docks, toasts) uses Liquid Glass
///   with automatic native iOS 26 `.glassEffect` when built with the iOS 26 SDK and
///   an optical multi-layered specular material fallback on iOS 17–18.
enum AppTheme {
    // MARK: - Apple System Semantic Accents

    /// Primary interactive accent (Apple System Blue).
    static let accent = Color(uiColor: .systemBlue)

    static let accentSurface = adaptive(
        light: UIColor.systemBlue.withAlphaComponent(0.10),
        dark: UIColor.systemBlue.withAlphaComponent(0.18)
    )

    static let accentBorder = adaptive(
        light: UIColor.systemBlue.withAlphaComponent(0.28),
        dark: UIColor.systemBlue.withAlphaComponent(0.42)
    )

    /// Calm Apple System Orange for human-actionable `?` questions and approvals.
    static let alert = Color(uiColor: .systemOrange)
    static let alertInk = Color.white

    static let alertSurface = adaptive(
        light: UIColor.systemOrange.withAlphaComponent(0.10),
        dark: UIColor.systemOrange.withAlphaComponent(0.16)
    )

    static let alertBorder = adaptive(
        light: UIColor.systemOrange.withAlphaComponent(0.32),
        dark: UIColor.systemOrange.withAlphaComponent(0.42)
    )

    /// Live autonomous progress (Apple System Blue).
    static let live = Color(uiColor: .systemBlue)

    static let liveSurface = adaptive(
        light: UIColor.systemBlue.withAlphaComponent(0.10),
        dark: UIColor.systemBlue.withAlphaComponent(0.18)
    )

    /// Verified completion / passing tests (Apple System Green).
    static let done = Color(uiColor: .systemGreen)

    static let doneSurface = adaptive(
        light: UIColor.systemGreen.withAlphaComponent(0.12),
        dark: UIColor.systemGreen.withAlphaComponent(0.18)
    )

    /// Bugs / errors / destructive states (Apple System Red).
    static let danger = Color(uiColor: .systemRed)

    static let dangerSurface = adaptive(
        light: UIColor.systemRed.withAlphaComponent(0.10),
        dark: UIColor.systemRed.withAlphaComponent(0.18)
    )

    /// Primary CTA button colors (Apple System Blue).
    static let primaryButtonBackground = Color(uiColor: .systemBlue)
    static let primaryButtonForeground = Color.white

    // MARK: - Apple System Grouped Surfaces & Separators

    static let groupedBackground = Color(uiColor: .systemGroupedBackground)
    static let surfaceBackground = Color(uiColor: .secondarySystemGroupedBackground)
    static let secondarySurface = Color(uiColor: .tertiarySystemGroupedBackground)
    static let subtleFill = Color(uiColor: .tertiarySystemFill)
    static let hairline = Color(uiColor: .separator)

    private static func adaptive(light: UIColor, dark: UIColor) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark ? dark : light
        })
    }
}

// MARK: - Apple Liquid Glass Material Modifier

struct LiquidGlassModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    let interactive: Bool
    let prominent: Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        if reduceTransparency {
            content
                .background(AppTheme.surfaceBackground, in: shape)
                .overlay(
                    shape.strokeBorder(AppTheme.hairline.opacity(0.5), lineWidth: 0.75)
                )
        } else {
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                content
                    .glassEffect(
                        interactive ? .regular.interactive() : .regular,
                        in: shape
                    )
            } else {
                fallbackGlass(content)
            }
            #else
            fallbackGlass(content)
            #endif
        }
    }

    @ViewBuilder
    private func fallbackGlass(_ content: Content) -> some View {
        let isDark = colorScheme == .dark
        content
            .background {
                ZStack {
                    shape.fill(prominent ? .regularMaterial : .ultraThinMaterial)
                    shape.fill(
                        LinearGradient(
                            colors: isDark
                                ? [Color.white.opacity(0.11), Color.white.opacity(0.02)]
                                : [Color.white.opacity(0.55), Color.white.opacity(0.18)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                }
            }
            .overlay {
                shape.strokeBorder(
                    LinearGradient(
                        colors: isDark
                            ? [
                                Color.white.opacity(0.28),
                                Color.white.opacity(0.06),
                                Color.white.opacity(0.14),
                            ]
                            : [
                                Color.white.opacity(0.92),
                                Color.white.opacity(0.25),
                                Color.white.opacity(0.55),
                            ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.85
                )
            }
            .shadow(
                color: Color.black.opacity(isDark ? 0.42 : 0.10),
                radius: prominent ? 18 : 12,
                x: 0,
                y: prominent ? 8 : 5
            )
            .shadow(
                color: Color.black.opacity(isDark ? 0.22 : 0.04),
                radius: 2,
                x: 0,
                y: 1
            )
    }
}

extension View {
    /// Applies Apple Liquid Glass to floating navigation controls, capsules, and reply docks.
    /// Do not apply to scrolling content rows (per Apple HIG).
    func liquidGlass<S: InsettableShape>(
        in shape: S,
        interactive: Bool = false,
        prominent: Bool = false
    ) -> some View {
        modifier(LiquidGlassModifier(shape: shape, interactive: interactive, prominent: prominent))
    }

    /// Clean Apple elevated content card (solid grouped surface with subtle ambient lift).
    func appleContentCard(cornerRadius: CGFloat = 20) -> some View {
        self
            .background(
                AppTheme.surfaceBackground,
                in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            )
            .shadow(color: Color.black.opacity(0.04), radius: 10, x: 0, y: 3)
    }
}

// MARK: - Appearance Mode

enum AppAppearance: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "システム"
        case .light: return "ライト"
        case .dark: return "ダーク"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

// MARK: - Haptics

enum Haptics {
    @MainActor
    static func tap() {
        light()
    }

    @MainActor
    static func light() {
        #if canImport(UIKit)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        #endif
    }

    @MainActor
    static func medium() {
        #if canImport(UIKit)
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        #endif
    }

    @MainActor
    static func success() {
        #if canImport(UIKit)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        #endif
    }

    @MainActor
    static func warning() {
        #if canImport(UIKit)
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        #endif
    }

    @MainActor
    static func error() {
        #if canImport(UIKit)
        UINotificationFeedbackGenerator().notificationOccurred(.error)
        #endif
    }
}
