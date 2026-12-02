import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// `todoo` Live Gate color system adapted to iOS semantic Light/Dark appearance.
/// Signal Yellow (#FFD400) is strictly reserved for human-actionable `?` alerts;
/// Cobalt marks live autonomous AI work; Deep Teal marks verified completion.
enum AppTheme {
    // MARK: - Adaptive Brand & Semantic Accents

    /// Signature signal yellow for `?` questions and human-action alerts (13.8:1 contrast with alertInk).
    static let alert = Color(red: 1.0, green: 0.831, blue: 0.0) // #FFD400
    static let alertInk = Color(red: 0.043, green: 0.051, blue: 0.063) // #0B0D10

    static let alertSurface = adaptive(
        light: UIColor(red: 1.0, green: 0.984, blue: 0.922, alpha: 1), // #FFFBEB
        dark: UIColor(red: 0.145, green: 0.125, blue: 0.055, alpha: 1) // #25200E
    )

    static let alertBorder = adaptive(
        light: UIColor(red: 0.851, green: 0.655, blue: 0.0, alpha: 1), // #D9A700
        dark: UIColor(red: 0.761, green: 0.600, blue: 0.0, alpha: 1) // #C29900
    )

    /// Live autonomous execution (SPEC, BUILD, TEST, CHECK, working agent).
    static let live = adaptive(
        light: UIColor(red: 0.114, green: 0.306, blue: 0.847, alpha: 1), // #1D4ED8
        dark: UIColor(red: 0.376, green: 0.647, blue: 0.980, alpha: 1) // #60A5FA
    )

    static let liveSurface = adaptive(
        light: UIColor(red: 0.114, green: 0.306, blue: 0.847, alpha: 0.10),
        dark: UIColor(red: 0.376, green: 0.647, blue: 0.980, alpha: 0.16)
    )

    /// Verified completion / test pass.
    static let done = adaptive(
        light: UIColor(red: 0.051, green: 0.478, blue: 0.373, alpha: 1), // #0D7A5F
        dark: UIColor(red: 0.204, green: 0.827, blue: 0.600, alpha: 1) // #34D399
    )

    static let doneSurface = adaptive(
        light: UIColor(red: 0.051, green: 0.478, blue: 0.373, alpha: 0.10),
        dark: UIColor(red: 0.204, green: 0.827, blue: 0.600, alpha: 0.15)
    )

    /// Bugs / errors / stop states.
    static let danger = adaptive(
        light: UIColor(red: 0.725, green: 0.110, blue: 0.110, alpha: 1), // #B91C1C
        dark: UIColor(red: 0.973, green: 0.443, blue: 0.443, alpha: 1) // #F87171
    )

    static let dangerSurface = adaptive(
        light: UIColor(red: 0.725, green: 0.110, blue: 0.110, alpha: 0.10),
        dark: UIColor(red: 0.973, green: 0.443, blue: 0.443, alpha: 0.15)
    )

    /// Primary button ink (high-contrast monochrome CTA matching Live Gate).
    static let primaryButtonBackground = adaptive(
        light: UIColor(red: 0.043, green: 0.051, blue: 0.063, alpha: 1), // #0B0D10
        dark: UIColor(red: 0.957, green: 0.961, blue: 0.969, alpha: 1) // #F4F5F7
    )

    static let primaryButtonForeground = adaptive(
        light: UIColor.white,
        dark: UIColor(red: 0.043, green: 0.051, blue: 0.063, alpha: 1)
    )

    static let subtleFill = Color(uiColor: .tertiarySystemFill)
    static let groupedBackground = Color(uiColor: .systemGroupedBackground)
    static let surfaceBackground = Color(uiColor: .secondarySystemGroupedBackground)
    static let hairline = Color(uiColor: .separator)

    private static func adaptive(light: UIColor, dark: UIColor) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark ? dark : light
        })
    }
}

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

enum Haptics {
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
