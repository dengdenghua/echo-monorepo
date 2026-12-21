import SwiftUI

@main
struct EchoIOSApp: App {
    @StateObject private var store = EchoHostStore()

    var body: some Scene {
        WindowGroup {
            EchoRootTabView()
                .environmentObject(store)
                .tint(store.selectedTheme.accentColor)
                .onOpenURL { url in
                    store.pair(withJoinUri: url.absoluteString)
                }
        }
    }
}
