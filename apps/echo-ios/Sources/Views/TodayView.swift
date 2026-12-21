import SwiftUI

public struct TodayView: View {
    @EnvironmentObject private var store: EchoHostStore
    @State private var promptDraft: String = ""

    public init() {}

    public var body: some View {
        NavigationStack {
            List {
                Section("连接状态") {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(store.hostProfile?.hostName ?? "未配对桌面 / NAS 主机")
                            .font(.headline)
                        Text(store.statusBanner)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                }

                Section("快捷派活") {
                    HStack {
                        TextField("发一条指令给 Echo 主机…", text: $promptDraft)
                            .textFieldStyle(.roundedBorder)
                        Button("发送") {
                            let text = promptDraft
                            promptDraft = ""
                            Task { await store.sendCommand(text) }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(store.hostProfile == nil || store.isBusy)
                    }
                    if !store.lastReply.isEmpty {
                        Text(store.lastReply)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("高风险随身审批 (\(store.approvals.count))") {
                    if store.approvals.isEmpty {
                        Text("暂无待审批任务")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.approvals) { item in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(item.title).font(.subheadline.bold())
                                    Spacer()
                                    Text(item.riskLevel.uppercased())
                                        .font(.caption2.bold())
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(store.selectedTheme.surfaceTint)
                                        .clipShape(Capsule())
                                }
                                if !item.detail.isEmpty {
                                    Text(item.detail)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                HStack {
                                    Button("批准") {
                                        Task { await store.decideApproval(item, approved: true) }
                                    }
                                    .buttonStyle(.borderedProminent)
                                    Button("拒绝", role: .destructive) {
                                        Task { await store.decideApproval(item, approved: false) }
                                    }
                                    .buttonStyle(.bordered)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .navigationTitle("Echo 随身审批")
            .refreshable {
                await store.refreshAll()
            }
        }
    }
}
