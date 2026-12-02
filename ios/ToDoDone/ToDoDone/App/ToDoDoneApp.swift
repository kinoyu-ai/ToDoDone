import SwiftUI

@main
struct ToDoDoneApp: App {
    @State private var store = AppStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .environment(store)
                .preferredColorScheme(store.appearance.colorScheme)
                .task {
                    await store.startLiveConnection()
                }
                .onChange(of: scenePhase) { _, nextPhase in
                    store.handleScenePhaseChange(nextPhase)
                }
        }
    }
}
