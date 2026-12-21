import SwiftUI

public struct DutiesView: View {
    @EnvironmentObject private var store: EchoHostStore

    public init() {}

    public var body: some View {
        NavigationStack {
            List {
                if store.duties.isEmpty {
                    Text("连接主机并下拉刷新即可查看守护值守任务")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(store.duties) { duty in
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(duty.title).font(.subheadline.bold())
                                Text("\(duty.schedule) · \(duty.lastStatus)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: duty.enabled ? "checkmark.circle.fill" : "pause.circle")
                                .foregroundStyle(duty.enabled ? store.selectedTheme.accentColor : .secondary)
                        }
                    }
                }
            }
            .navigationTitle("值守任务")
            .refreshable {
                await store.refreshAll()
            }
        }
    }
}
