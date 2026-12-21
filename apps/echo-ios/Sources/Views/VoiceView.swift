import SwiftUI

public struct VoiceView: View {
    @EnvironmentObject private var store: EchoHostStore
    @State private var spokenDraft: String = ""
    @State private var isListening: Bool = false

    public init() {}

    public var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                Spacer()
                ZStack {
                    Circle()
                        .fill(store.selectedTheme.surfaceTint)
                        .frame(width: 168, height: 168)
                    Image(systemName: isListening ? "waveform" : "mic.fill")
                        .font(.system(size: 52))
                        .foregroundStyle(store.selectedTheme.accentColor)
                }

                Text(store.hostProfile != nil ? "直连 \(store.hostProfile!.hostName)" : "请先配对桌面 / NAS 主机")
                    .font(.headline)

                TextField("语音识别或直接输入口令…", text: $spokenDraft)
                    .textFieldStyle(.roundedBorder)
                    .padding(.horizontal, 24)

                HStack(spacing: 16) {
                    Button(isListening ? "结束聆听" : "按住 / 点击说话") {
                        isListening.toggle()
                    }
                    .buttonStyle(.bordered)

                    Button("发送指令") {
                        let cmd = spokenDraft
                        spokenDraft = ""
                        Task { await store.sendCommand(cmd) }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(store.hostProfile == nil || spokenDraft.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Spacer()
            }
            .navigationTitle("语音交互")
        }
    }
}
