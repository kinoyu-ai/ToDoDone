import SwiftUI

enum AppTab: Hashable {
    case home
    case improvements
    case tests
    case memory
    case settings
}

/// Top-level native 5-tab Apple shell (`ホーム` / `改善案` / `テスト` / `記憶` / `設定`).
/// Uses standard SwiftUI `TabView` so iOS 26 automatically adopts Apple's native Liquid Glass
/// floating tab bar, paired with a floating Liquid Glass top HUD toast.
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
                        Label("改善案", systemImage: "lightbulb")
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
            .tint(AppTheme.accent)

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
        HStack(spacing: 9) {
            Circle()
                .fill(toastTint(toast.kind))
                .frame(width: 8, height: 8)
            Text(toast.text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .lineLimit(2)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .liquidGlass(in: Capsule(), prominent: true)
        .onTapGesture {
            withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                store.toast = nil
            }
        }
    }

    private func toastTint(_ kind: ToastMessage.Kind) -> Color {
        switch kind {
        case .success: return AppTheme.done
        case .error: return AppTheme.danger
        case .info: return AppTheme.accent
        }
    }
}
