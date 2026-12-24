import Foundation

public enum EchoClientError: LocalizedError {
    case noHostConfigured
    case allRoutesFailed(String)

    public var errorDescription: String? {
        switch self {
        case .noHostConfigured:
            return "No Echo host is currently paired."
        case .allRoutesFailed(let message):
            return message
        }
    }
}

public actor EchoHostClient {
    private let session: URLSession

    public init(session: URLSession? = nil) {
        if let session {
            self.session = session
        } else {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = 4.0
            cfg.timeoutIntervalForResource = 12.0
            self.session = URLSession(configuration: cfg)
        }
    }

    public func fetchApprovals(profile: EchoHostProfile) async throws -> [EchoApprovalItem] {
        let data = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/approvals",
            method: "GET",
            body: nil
        )
        struct Wrapper: Decodable {
            let items: [EchoApprovalItem]?
            let approvals: [EchoApprovalItem]?
        }
        if let wrapped = try? JSONDecoder().decode(Wrapper.self, from: data) {
            return wrapped.items ?? wrapped.approvals ?? []
        }
        return (try? JSONDecoder().decode([EchoApprovalItem].self, from: data)) ?? []
    }

    public func decideApproval(profile: EchoHostProfile, id: String, approved: Bool) async throws {
        let action = approved ? "approve" : "reject"
        let payload = try JSONSerialization.data(withJSONObject: ["decision": action])
        _ = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/approvals/\(id)/\(action)",
            method: "POST",
            body: payload
        )
    }

    public func fetchDuties(profile: EchoHostProfile) async throws -> [EchoDutyItem] {
        let data = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/duties",
            method: "GET",
            body: nil
        )
        struct Wrapper: Decodable {
            let items: [EchoDutyItem]?
            let duties: [EchoDutyItem]?
        }
        if let wrapped = try? JSONDecoder().decode(Wrapper.self, from: data) {
            return wrapped.items ?? wrapped.duties ?? []
        }
        return (try? JSONDecoder().decode([EchoDutyItem].self, from: data)) ?? []
    }

    public func sendQuickCommand(
        profile: EchoHostProfile,
        prompt: String,
        idempotencyKey: String = UUID().uuidString,
        approvalPolicy: String = "auto_readonly"
    ) async throws -> EchoDispatchResponse {
        let payload = try JSONSerialization.data(
            withJSONObject: [
                "message": prompt,
                "idempotency_key": idempotencyKey,
                "source_device": "ios",
                "approval_policy": approvalPolicy,
            ]
        )
        let data = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/dispatch",
            method: "POST",
            body: payload
        )
        if let decoded = try? JSONDecoder().decode(EchoDispatchResponse.self, from: data) {
            return decoded
        }
        // Older host fallback: never report unverified ACK as completed.
        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let reply = json["reply"] as? String ?? json["status"] as? String
        {
            return EchoDispatchResponse(
                status: "dispatched_unverified",
                verified: false,
                reply: reply
            )
        }
        return EchoDispatchResponse(
            status: "dispatched_unverified",
            verified: false,
            reply: "Dispatched to \(profile.hostName)"
        )
    }

    public func fetchTaskRun(profile: EchoHostProfile, taskId: String) async throws -> EchoTaskRun {
        let data = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/tasks/\(taskId)",
            method: "GET",
            body: nil
        )
        struct Wrapper: Decodable {
            let task: EchoTaskRun
        }
        if let wrapped = try? JSONDecoder().decode(Wrapper.self, from: data) {
            return wrapped.task
        }
        return try JSONDecoder().decode(EchoTaskRun.self, from: data)
    }

    public func fetchTasks(profile: EchoHostProfile, limit: Int = 20) async throws -> [EchoTaskRun] {
        let data = try await requestWithFailover(
            profile: profile,
            path: "/api/assistant/tasks?limit=\(limit)",
            method: "GET",
            body: nil
        )
        struct Wrapper: Decodable {
            let items: [EchoTaskRun]?
        }
        if let wrapped = try? JSONDecoder().decode(Wrapper.self, from: data) {
            return wrapped.items ?? []
        }
        return (try? JSONDecoder().decode([EchoTaskRun].self, from: data)) ?? []
    }

    private func requestWithFailover(
        profile: EchoHostProfile,
        path: String,
        method: String,
        body: Data?
    ) async throws -> Data {
        let bases = EchoPairingParser.orderedCandidateBaseURLs(for: profile)
        guard !bases.isEmpty else {
            throw EchoClientError.noHostConfigured
        }

        var lastErrorDescription = "Request failed"
        for base in bases {
            guard let url = URL(string: path, relativeTo: base)?.absoluteURL else { continue }
            var req = URLRequest(url: url)
            req.httpMethod = method
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !profile.token.isEmpty {
                req.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
            }
            req.httpBody = body

            do {
                let (data, response) = try await session.data(for: req)
                if let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
                    return data
                }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                lastErrorDescription = "HTTP \(code) from \(base.host ?? base.absoluteString)"
            } catch {
                lastErrorDescription = error.localizedDescription
            }
        }
        throw EchoClientError.allRoutesFailed(lastErrorDescription)
    }
}
