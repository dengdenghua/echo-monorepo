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
