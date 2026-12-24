import ActivityKit
import Foundation
import SwiftUI

@MainActor
public final class EchoHostStore: ObservableObject {
    @Published public var hostProfile: EchoHostProfile?
    @Published public var selectedTheme: EchoFamilyTheme = .aurora
    @Published public var approvals: [EchoApprovalItem] = []
    @Published public var duties: [EchoDutyItem] = []
    @Published public var activeTask: EchoTaskRun?
    @Published public var recentTasks: [EchoTaskRun] = []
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
            if let tasks = try? await client.fetchTasks(profile: profile, limit: 20) {
                recentTasks = tasks
            }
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
        let idempotencyKey = UUID().uuidString
        await updateLiveActivity(taskTitle: trimmed, status: "受理与执行中…", progress: 0.25)
        do {
            let dispatched = try await client.sendQuickCommand(
                profile: profile,
                prompt: trimmed,
                idempotencyKey: idempotencyKey
            )
            lastReply = dispatched.reply
            var currentTask = dispatched.task ?? EchoTaskRun(
                taskId: dispatched.taskId,
                status: dispatched.status,
                stage: dispatched.verified ? "delivered" : "received",
                title: trimmed,
                progress: dispatched.verified ? 1.0 : 0.25,
                verified: dispatched.verified
            )
            activeTask = currentTask

            if currentTask.status == "waiting_approval" {
                statusBanner = "等待审批：\(trimmed)"
                await updateLiveActivity(taskTitle: trimmed, status: "等待审批", progress: 0.35)
                if let latestApprovals = try? await client.fetchApprovals(profile: profile) {
                    approvals = latestApprovals
                }
                return
            }

            if !currentTask.taskId.isEmpty && !currentTask.isTerminal && currentTask.status != "dispatched_unverified" {
                for _ in 0..<10 {
                    try? await Task.sleep(nanoseconds: 800_000_000)
                    if let polled = try? await client.fetchTaskRun(profile: profile, taskId: currentTask.taskId) {
                        currentTask = polled
                        activeTask = polled
                        await updateLiveActivity(
                            taskTitle: trimmed,
                            status: polled.isVerifiedComplete ? "已验证完成" : "执行中（\(polled.stage)）",
                            progress: polled.progress
                        )
                        if polled.isTerminal {
                            break
                        }
                    }
                }
            }

            if currentTask.isVerifiedComplete {
                statusBanner = "已验证完成：\(trimmed)"
                await updateLiveActivity(taskTitle: trimmed, status: "已验证完成", progress: 1.0)
            } else if currentTask.isTerminal || currentTask.status == "failed" || currentTask.status == "cancelled" {
                let reason = currentTask.error.isEmpty ? currentTask.status : currentTask.error
                statusBanner = "执行未通过验证：\(reason)"
                await updateLiveActivity(taskTitle: trimmed, status: "需恢复/重试", progress: 0.9)
            } else if currentTask.status == "dispatched_unverified" {
                statusBanner = "指令已送达（主机暂未返回核验状态）"
                await updateLiveActivity(taskTitle: trimmed, status: "待核验", progress: 0.6)
            } else {
                statusBanner = "后台持续执行中：\(trimmed)"
                await updateLiveActivity(taskTitle: trimmed, status: "后台执行中", progress: max(currentTask.progress, 0.5))
            }
        } catch {
            statusBanner = "发送失败：\(error.localizedDescription)"
            await updateLiveActivity(taskTitle: trimmed, status: "发送失败", progress: 0.1)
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
