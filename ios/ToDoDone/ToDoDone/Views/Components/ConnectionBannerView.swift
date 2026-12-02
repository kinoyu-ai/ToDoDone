import SwiftUI

/// Quiet status banner shown ONLY when server or Runner is degraded.
/// Keeps the canvas spotless when everything is healthy.
struct ConnectionBannerView: View {
    let connectionError: String?
    let wsConnected: Bool
    let runner: RunnerStatus
    let activeURL: String
    let onRetry: () -> Void
    let onOpenSettings: () -> Void

    var body: some View {
        if let connectionError {
            banner(
                icon: "wifi.exclamationmark",
                tint: AppTheme.danger,
                bg: AppTheme.dangerSurface,
                title: "サーバーに接続できません",
                detail: "\(activeURL)\n\(connectionError)",
                actionTitle: "接続設定",
                action: onOpenSettings,
                secondaryTitle: "再試行",
                secondaryAction: onRetry
            )
        } else if !runner.connected {
            banner(
                icon: "desktopcomputer.trianglebadge.exclamationmark",
                tint: AppTheme.alertBorder,
                bg: AppTheme.alertSurface,
                title: "Windows Runner (TUF01) がオフラインです",
                detail: "メモの登録は可能ですが、Orca 実行・自動テストは Runner 接続後に再開します。",
                actionTitle: "更新",
                action: onRetry,
                secondaryTitle: nil,
                secondaryAction: nil
            )
        }
    }

    private func banner(
        icon: String,
        tint: Color,
        bg: Color,
        title: String,
        detail: String,
        actionTitle: String,
        action: @escaping () -> Void,
        secondaryTitle: String?,
        secondaryAction: (() -> Void)?
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: icon)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            HStack(spacing: 10) {
                Button(actionTitle, action: action)
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.borderedProminent)
                    .tint(AppTheme.primaryButtonBackground)
                    .foregroundStyle(AppTheme.primaryButtonForeground)
                if let secondaryTitle, let secondaryAction {
                    Button(secondaryTitle, action: secondaryAction)
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.bordered)
                }
            }
        }
        .padding(.vertical, 6)
        .listRowBackground(bg)
    }
}
