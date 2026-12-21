import SwiftUI
import UniformTypeIdentifiers

public struct VaultSettingsView: View {
    @EnvironmentObject private var store: EchoHostStore
    @State private var joinLinkInput: String = ""
    @State private var showVaultImporter: Bool = false

    public init() {}

    public var body: some View {
        NavigationStack {
            Form {
                Section("主机配对 (echo://join)") {
                    TextField("粘贴 echo://join?... 连接口令", text: $joinLinkInput)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("绑定主机") {
                        store.pair(withJoinUri: joinLinkInput)
                        joinLinkInput = ""
                    }
                    .disabled(joinLinkInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                    if let profile = store.hostProfile {
                        LabeledContent("主机名称", value: profile.hostName)
                        LabeledContent("LAN 入口", value: profile.lanHttpUrl.isEmpty ? "-" : profile.lanHttpUrl)
                        LabeledContent("HTTPS 外网", value: profile.remoteHttpsUrl.isEmpty ? "未配置" : profile.remoteHttpsUrl)
                    }
                }

                Section(".echovault 随身密钥库") {
                    Button("导入 .echovault 清单") {
                        showVaultImporter = true
                    }
                }

                Section("Echo 家族主题 (6 套对齐)") {
                    ForEach(EchoFamilyTheme.allCases) { theme in
                        Button {
                            store.setTheme(theme)
                        } label: {
                            HStack {
                                Circle()
                                    .fill(theme.accentColor)
                                    .frame(width: 14, height: 14)
                                Text(theme.displayName)
                                    .foregroundStyle(.primary)
                                Spacer()
                                if store.selectedTheme == theme {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(theme.accentColor)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("密钥与主题")
            .fileImporter(
                isPresented: $showVaultImporter,
                allowedContentTypes: [UTType.json, UTType.item]
            ) { result in
                if case .success(let url) = result {
                    let accessed = url.startAccessingSecurityScopedResource()
                    defer {
                        if accessed { url.stopAccessingSecurityScopedResource() }
                    }
                    if let data = try? Data(contentsOf: url) {
                        store.importVault(data: data)
                    }
                }
            }
        }
    }
}
