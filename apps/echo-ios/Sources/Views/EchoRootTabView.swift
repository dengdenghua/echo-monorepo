import SwiftUI

public struct EchoRootTabView: View {
    @EnvironmentObject private var store: EchoHostStore

    public init() {}

    public var body: some View {
        TabView {
            TodayView()
                .tabItem {
                    Label("今日", systemImage: "sparkles.rectangle.stack")
                }
                .badge(store.approvals.count)

            VoiceView()
                .tabItem {
                    Label("语音", systemImage: "waveform.circle.fill")
                }

            DutiesView()
                .tabItem {
                    Label("值守", systemImage: "shield.checkered")
                }

            VaultSettingsView()
                .tabItem {
                    Label("密钥与主题", systemImage: "paintpalette")
                }
        }
    }
}
