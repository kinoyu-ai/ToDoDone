import Foundation

enum ServerPreset: String, CaseIterable, Identifiable, Sendable {
    case tailscale
    case lan
    case custom

    var id: String { rawValue }

    var label: String {
        switch self {
        case .tailscale: return "Tailscale（外出先・自宅共通）"
        case .lan: return "自宅 LAN Wi-Fi"
        case .custom: return "カスタム URL"
        }
    }

    var shortLabel: String {
        switch self {
        case .tailscale: return "Tailscale"
        case .lan: return "自宅 LAN"
        case .custom: return "カスタム"
        }
    }

    var defaultURLString: String {
        switch self {
        case .tailscale: return "http://100.111.213.86:3770"
        case .lan: return "http://192.168.1.109:3770"
        case .custom: return ""
        }
    }

    var alternate: ServerPreset? {
        switch self {
        case .tailscale: return .lan
        case .lan: return .tailscale
        case .custom: return nil
        }
    }
}

struct ServerConfiguration: Equatable, Sendable {
    var preset: ServerPreset
    var customURLString: String
    var autoFallback: Bool

    static let defaultConfig = ServerConfiguration(
        preset: .tailscale,
        customURLString: "http://100.111.213.86:3770",
        autoFallback: true
    )

    var activeURLString: String {
        switch preset {
        case .tailscale, .lan:
            return preset.defaultURLString
        case .custom:
            return Self.normalizeURLString(customURLString)
        }
    }

    var fallbackURLString: String? {
        guard autoFallback, let alt = preset.alternate else { return nil }
        return alt.defaultURLString
    }

    var activeURL: URL? {
        URL(string: activeURLString)
    }

    var activeWebSocketURL: URL? {
        guard let base = activeURL, var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            return nil
        }
        comps.scheme = (comps.scheme?.lowercased() == "https") ? "wss" : "ws"
        let trimmedPath = comps.path.hasSuffix("/") ? String(comps.path.dropLast()) : comps.path
        comps.path = trimmedPath + "/ws/ui"
        return comps.url
    }

    static func normalizeURLString(_ raw: String) -> String {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { return ServerPreset.tailscale.defaultURLString }
        if !value.contains("://") {
            value = "http://\(value)"
        }
        while value.hasSuffix("/") {
            value.removeLast()
        }
        return value
    }

    // MARK: - Persistence

    private enum Keys {
        static let preset = "todoo.server.preset"
        static let customURL = "todoo.server.customURL"
        static let autoFallback = "todoo.server.autoFallback"
        static let appearance = "todoo.ui.appearance"
    }

    static func load(defaults: UserDefaults = .standard) -> ServerConfiguration {
        let preset = defaults.string(forKey: Keys.preset).flatMap(ServerPreset.init(rawValue:)) ?? .tailscale
        let custom = defaults.string(forKey: Keys.customURL) ?? ServerPreset.tailscale.defaultURLString
        let autoFallback = defaults.object(forKey: Keys.autoFallback) as? Bool ?? true
        return ServerConfiguration(preset: preset, customURLString: custom, autoFallback: autoFallback)
    }

    func save(defaults: UserDefaults = .standard) {
        defaults.set(preset.rawValue, forKey: Keys.preset)
        defaults.set(customURLString, forKey: Keys.customURL)
        defaults.set(autoFallback, forKey: Keys.autoFallback)
    }

    static func loadAppearance(defaults: UserDefaults = .standard) -> AppAppearance {
        defaults.string(forKey: Keys.appearance).flatMap(AppAppearance.init(rawValue:)) ?? .system
    }

    static func saveAppearance(_ appearance: AppAppearance, defaults: UserDefaults = .standard) {
        defaults.set(appearance.rawValue, forKey: Keys.appearance)
    }
}
