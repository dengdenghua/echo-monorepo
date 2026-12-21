import ActivityKit
import SwiftUI
import WidgetKit

@main
struct EchoLiveActivityBundle: WidgetBundle {
    var body: some Widget {
        EchoLiveActivityWidget()
    }
}

struct EchoLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: EchoLiveActivityAttributes.self) { context in
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label(context.attributes.hostName, systemImage: "sparkles")
                        .font(.caption.bold())
                    Spacer()
                    Text(context.state.statusText)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Text(context.attributes.taskTitle)
                    .font(.subheadline.semibold())
                ProgressView(value: context.state.progress)
                if context.state.pendingApprovals > 0 {
                    Text("待审批高风险项：\(context.state.pendingApprovals)")
                        .font(.caption2)
                        .foregroundStyle(.orange)
                }
            }
            .padding()
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label(context.attributes.hostName, systemImage: "cpu")
                        .font(.caption2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("\(Int(context.state.progress * 100))%")
                        .font(.caption.monospacedDigit())
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.attributes.taskTitle)
                            .font(.caption.bold())
                            .lineLimit(1)
                        ProgressView(value: context.state.progress)
                    }
                }
            } compactLeading: {
                Image(systemName: "sparkles")
            } compactTrailing: {
                Text("\(Int(context.state.progress * 100))%")
                    .font(.caption2.monospacedDigit())
            } minimal: {
                Image(systemName: "sparkles")
            }
        }
    }
}
