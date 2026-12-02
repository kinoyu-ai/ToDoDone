import SwiftUI

enum AppTab: Hashable {
    case home
    case improvements
    case tests
    case memory
    case settings
}

/// Top-level native 5-tab iPhone shell (`ホーム` / `改善案` / `テスト` / `記憶` / `設定`)
/// with live tab badges and a quiet top toast banner.
struct RootTabView: View {
    @Environment(AppStore.self) private var store
    @State private var selectedTab: AppTab = .home

    var body: some View {
        ZStack(alignment: .top) {
            TabView(selection: $selectedTab) {
                HomeView(selectedTab: $selectedTab)
                    .tabItem {
                        Label("ホーム", systemImage: "checklist")
                    }
                    .tag(AppTab.home)
                    .badge(store.pendingAttentionCount)

                ImprovementsTabView()
                    .tabItem {
                        Label("改善案", systemImage: "sparkles")
                    }
                    .tag(AppTab.improvements)
                    .badge(store.activeProposalCount)

                AutoTestTabView()
                    .tabItem {
                        Label("テスト", systemImage: "checkmark.shield")
                    }
                    .tag(AppTab.tests)
                    .badge(store.board.testSummary.bug)

                MemoryTabView()
                    .tabItem {
                        Label("記憶", systemImage: "brain")
                    }
                    .tag(AppTab.memory)

                SettingsTabView()
                    .tabItem {
                        Label("設定", systemImage: "gearshape")
                    }
                    .tag(AppTab.settings)
            }
            .tint(AppTheme.live)

            // Non-intrusive toast pill
            if let toast = store.toast {
                toastBanner(toast)
                    .padding(.top, 8)
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(10)
            }
        }
    }

    private func toastBanner(_ toast: ToastMessage) -> some View {
        HStack(spacing: 8) {
            Image(systemName: toastIcon(toast.kind))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(toastTint(toast.kind))
            Text(toast.text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .lineLimit(2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.regularMaterial, in: Capsule())
        .overlay(
            Capsule()
                .stroke(toastTint(toast.kind).opacity(0.35), lineWidth: 1)
        )
        .shadow(color: Color.black.opacity(0.12), radius: 8, x: 0, y: 4)
        .onTapGesture {
            withAnimation(.easeOut(duration: 0.16)) {
                store.toast = nil
            }
        }
    }

    private func toastIcon(_ kind: ToastMessage.Kind) -> String {
        switch kind {
        case .success: return "checkmark.circle.fill"
        case .error: return "exclamationmark.triangle.fill"
        case .info: return "info.circle.fill"
        }
    }

    private func toastTint(_ kind: ToastMessage.Kind) -> Color {
        switch kind {
        case .success: return AppTheme.done
        case .error: return AppTheme.danger
        case .info: return AppTheme.live
        }
    }
}
