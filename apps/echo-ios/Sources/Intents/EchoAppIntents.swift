import AppIntents
import Foundation

public struct AskEchoIntent: AppIntent {
    public static var title: LocalizedStringResource = "向 Echo 主机下达指令"
    public static var description = IntentDescription("通过 Siri 一句话向桌面 Echo AI 或 NAS Echo OS 派活。")

    @Parameter(title: "指令内容")
    public var prompt: String

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let data = UserDefaults.standard.data(forKey: "echo.ios.hostProfile"),
              let profile = try? JSONDecoder().decode(EchoHostProfile.self, from: data)
        else {
            return .result(dialog: "请先在 Echo App 中扫码或粘贴链接配对主机。")
        }
        let client = EchoHostClient()
        let dispatched = try await client.sendQuickCommand(profile: profile, prompt: prompt)
        let summary: String
        if dispatched.verified {
            summary = dispatched.reply
        } else if dispatched.status == "waiting_approval" {
            summary = "已创建任务 \(dispatched.taskId)，等待审批后执行。"
        } else {
            summary = "任务已受理（\(dispatched.status)）：\(dispatched.reply)"
        }
        return .result(dialog: IntentDialog(stringLiteral: summary))
    }
}

public struct CheckEchoStatusIntent: AppIntent {
    public static var title: LocalizedStringResource = "查询 Echo 待审批任务"

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let data = UserDefaults.standard.data(forKey: "echo.ios.hostProfile"),
              let profile = try? JSONDecoder().decode(EchoHostProfile.self, from: data)
        else {
            return .result(dialog: "当前尚未配对 Echo 主机。")
        }
        let client = EchoHostClient()
        let items = try await client.fetchApprovals(profile: profile)
        return .result(dialog: "主机 \(profile.hostName) 当前有 \(items.count) 条高风险待审批任务。")
    }
}

public struct EchoAppShortcuts: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskEchoIntent(),
            phrases: [
                "用 \(.applicationName) 派活",
                "Ask \(.applicationName)",
            ],
            shortTitle: "向 Echo 派活",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: CheckEchoStatusIntent(),
            phrases: [
                "查看 \(.applicationName) 待审批",
                "Check \(.applicationName) status",
            ],
            shortTitle: "查 Echo 状态",
            systemImageName: "shield.checkered"
        )
    }
}
