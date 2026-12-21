import ActivityKit
import Foundation
import SwiftUI

@MainActor
public final class EchoHostStore: ObservableObject {
    @Published public var hostProfile: EchoHostProfile?
    @Published public var selectedTheme: EchoFamilyTheme = .aurora
    @Published public var approvals: [EchoApprovalItem] = []
    @Published public var duties: [EchoDutyItem] = []
    @Published public var lastReply: String = ""
    @Published public var statusBanner: String = "尚未配对主机"
    @Published public var isBusy: Bool = false

    private let client = EchoHostClient()
    private let profileKey = "echo.ios.hostProfile"
    private let themeKey = "echo.ios.theme"
    private var liveActivity: Activity<EchoLiveActivityAttributes>?

    public init() {
        restore()
    }

    public func pair(withJoinUri uri: String) {
        guard let parsed = EchoPairingParser.parse(joinUri: uri) else {
            statusBanner = "无效的 echo://join 配对链接"
            return
        }
        hostProfile = parsed
        saveProfile(parsed)
        statusBanner = "已连接 \(parsed.hostName)"
        Task { await refreshAll() }
    }

    public func importVault(data: Data) {
        do {
            let manifest = try EchoPairingParser.decodeVaultManifest(data: data)
            let merged = EchoHostProfile(
                hostName: manifest.hostName ?? hostProfile?.hostName ?? "Echo Vault Host",
                role: hostProfile?.role ?? "echo-ai",
                lanHttpUrl: manifest.httpUrl ?? hostProfile?.lanHttpUrl ?? "",
                remoteHttpsUrl: manifest.remoteUrl ?? hostProfile?.remoteHttpsUrl ?? "",
                wsUrl: hostProfile?.wsUrl ?? "",
                token: manifest.token ?? hostProfile?.token ?? ""
            )
            hostProfile = merged
            saveProfile(merged)
            let count = manifest.secretCount ?? 0
            statusBanner = "已导入 .echovault（\(count) 项凭据）"
            Task { await refreshAll() }
        } catch {
            statusBanner = "导入 .echovault 失败：\(error.localizedDescription)"
        }
    }

    public func setTheme(_ theme: EchoFamilyTheme) {
        selectedTheme = theme
        UserDefaults.standard.set(theme.rawValue, forKey: themeKey)
    }

    public func refreshAll() async {
        guard let profile = hostProfile else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            async let a = client.fetchApprovals(profile: profile)
            async let d = client.fetchDuties(profile: profile)
            approvals = try await a
            duties = try await d
            statusBanner = "已同步 \(profile.hostName)"
            await updateLiveActivity(taskTitle: "Echo 待命与值守", status: "在线", progress: 1.0)
        } catch {
            statusBanner = "主机暂不可达：\(error.localizedDescription)"
        }
    }

    public func decideApproval(_ item: EchoApprovalItem, approved: Bool) async {
        guard let profile = hostProfile else { return }
        do {
            try await client.decideApproval(profile: profile, id: item.id, approved: approved)
            approvals.removeAll { $0.id == item.id }
            statusBanner = approved ? "已批准：\(item.title)" : "已拒绝：\(item.title)"
            await updateLiveActivity(
                taskTitle: item.title,
                status: approved ? "已授权执行" : "已拦截",
                progress: 1.0
            )
        } catch {
            statusBanner = "审批提交失败：\(error.localizedDescription)"
        }
    }

    public func sendCommand(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let profile = hostProfile else { return }
        isBusy = true
        defer { isBusy = false }
        await updateLiveActivity(taskTitle: trimmed, status: "执行中…", progress: 0.45)
        do {
            lastReply = try await client.sendQuickCommand(profile: profile, prompt: trimmed)
            statusBanner = "指令已送达 \(profile.hostName)"
            await updateLiveActivity(taskTitle: trimmed, status: "已完成", progress: 1.0)
        } catch {
            statusBanner = "发送失败：\(error.localizedDescription)"
        }
    }

    private func updateLiveActivity(taskTitle: String, status: String, progress: Double) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled, let profile = hostProfile else {
            return
        }
        let state = EchoLiveActivityAttributes.ContentState(
            statusText: status,
            progress: progress,
            pendingApprovals: approvals.count
        )
        if let current = liveActivity {
            await current.update(ActivityContent(state: state, staleDate: nil))
            return
        }
        let attrs = EchoLiveActivityAttributes(hostName: profile.hostName, taskTitle: taskTitle)
        liveActivity = try? Activity.request(
            attributes: attrs,
            content: ActivityContent(state: state, staleDate: nil)
        )
    }

    private func saveProfile(_ profile: EchoHostProfile) {
        if let encoded = try? JSONEncoder().encode(profile) {
            UserDefaults.standard.set(encoded, forKey: profileKey)
        }
    }

    private func restore() {
        if let themeRaw = UserDefaults.standard.string(forKey: themeKey),
           let theme = EchoFamilyTheme(rawValue: themeRaw)
        {
            selectedTheme = theme
        }
        if let data = UserDefaults.standard.data(forKey: profileKey),
           let saved = try? JSONDecoder().decode(EchoHostProfile.self, from: data)
        {
            hostProfile = saved
            statusBanner = "已加载主机 \(saved.hostName)"
        }
    }
}
