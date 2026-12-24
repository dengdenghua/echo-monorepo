import ActivityKit
import Foundation

public struct EchoHostProfile: Codable, Equatable, Identifiable {
    public var id: String {
        let base = hostName.isEmpty ? lanHttpUrl : hostName
        return "\(role):\(base)"
    }

    public let hostName: String
    public let role: String
    public let lanHttpUrl: String
    public let remoteHttpsUrl: String
    public let wsUrl: String
    public let token: String

    public init(
        hostName: String,
        role: String,
        lanHttpUrl: String,
        remoteHttpsUrl: String,
        wsUrl: String,
        token: String
    ) {
        self.hostName = hostName
        self.role = role
        self.lanHttpUrl = lanHttpUrl
        self.remoteHttpsUrl = remoteHttpsUrl
        self.wsUrl = wsUrl
        self.token = token
    }
}

public struct EchoApprovalItem: Codable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let detail: String
    public let riskLevel: String
    public let createdAt: String

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case detail
        case riskLevel = "risk_level"
        case createdAt = "created_at"
    }

    public init(
        id: String,
        title: String,
        detail: String = "",
        riskLevel: String = "high",
        createdAt: String = ""
    ) {
        self.id = id
        self.title = title
        self.detail = detail
        self.riskLevel = riskLevel
        self.createdAt = createdAt
    }
}

public struct EchoDutyItem: Codable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let schedule: String
    public let enabled: Bool
    public let lastStatus: String

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case schedule
        case enabled
        case lastStatus = "last_status"
    }

    public init(
        id: String,
        title: String,
        schedule: String = "Daily",
        enabled: Bool = true,
        lastStatus: String = "idle"
    ) {
        self.id = id
        self.title = title
        self.schedule = schedule
        self.enabled = enabled
        self.lastStatus = lastStatus
    }
}

public struct EchoTaskRun: Codable, Equatable, Identifiable {
    public var id: String { taskId }
    public let taskId: String
    public let status: String
    public let stage: String
    public let title: String
    public let progress: Double
    public let verified: Bool
    public let error: String
    public let recoveryAction: String
    public let updatedAt: String

    enum CodingKeys: String, CodingKey {
        case taskId = "task_id"
        case status
        case stage
        case title
        case progress
        case verified
        case error
        case recoveryAction = "recovery_action"
        case updatedAt = "updated_at"
    }

    public var isTerminal: Bool {
        ["completed", "failed", "cancelled", "disconnected"].contains(status)
    }

    public var isVerifiedComplete: Bool {
        status == "completed" && verified
    }

    public init(
        taskId: String,
        status: String,
        stage: String = "received",
        title: String = "",
        progress: Double = 0.0,
        verified: Bool = false,
        error: String = "",
        recoveryAction: String = "",
        updatedAt: String = ""
    ) {
        self.taskId = taskId
        self.status = status
        self.stage = stage
        self.title = title
        self.progress = progress
        self.verified = verified
        self.error = error
        self.recoveryAction = recoveryAction
        self.updatedAt = updatedAt
    }
}

public struct EchoDispatchResponse: Codable, Equatable {
    public let taskId: String
    public let status: String
    public let verified: Bool
    public let deduplicated: Bool
    public let reply: String
    public let task: EchoTaskRun?

    enum CodingKeys: String, CodingKey {
        case taskId = "task_id"
        case status
        case verified
        case deduplicated
        case reply
        case task
    }

    public init(
        taskId: String = "",
        status: String = "dispatched_unverified",
        verified: Bool = false,
        deduplicated: Bool = false,
        reply: String = "",
        task: EchoTaskRun? = nil
    ) {
        self.taskId = taskId
        self.status = status
        self.verified = verified
        self.deduplicated = deduplicated
        self.reply = reply
        self.task = task
    }
}

public struct EchoVaultManifest: Codable, Equatable {
    public let schema: String?
    public let hostName: String?
    public let httpUrl: String?
    public let remoteUrl: String?
    public let token: String?
    public let secretCount: Int?

    enum CodingKeys: String, CodingKey {
        case schema
        case hostName = "host_name"
        case httpUrl = "http_url"
        case remoteUrl = "remote_url"
        case token
        case secretCount = "secret_count"
    }
}

public struct EchoLiveActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var statusText: String
        public var progress: Double
        public var pendingApprovals: Int

        public init(statusText: String, progress: Double, pendingApprovals: Int) {
            self.statusText = statusText
            self.progress = progress
            self.pendingApprovals = pendingApprovals
        }
    }

    public var hostName: String
    public var taskTitle: String

    public init(hostName: String, taskTitle: String) {
        self.hostName = hostName
        self.taskTitle = taskTitle
    }
}
