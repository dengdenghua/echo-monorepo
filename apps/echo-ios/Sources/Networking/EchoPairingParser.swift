import Foundation

public enum EchoPairingParser {
    /// Parse an ``echo://join?ws=...&http=...&remote=...&token=...&name=...&role=...`` link.
    public static func parse(joinUri: String) -> EchoHostProfile? {
        let trimmed = joinUri.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "echo",
              components.host?.lowercased() == "join"
        else {
            return nil
        }

        var params: [String: String] = [:]
        for item in components.queryItems ?? [] {
            if let value = item.value {
                params[item.name] = value
            }
        }

        let httpUrl = normalizeUrl(params["http"] ?? deriveHttpFromWs(params["ws"]))
        let remoteUrl = normalizeSecureUrl(params["remote"])
        let wsUrl = (params["ws"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !httpUrl.isEmpty || !remoteUrl.isEmpty else {
            return nil
        }

        return EchoHostProfile(
            hostName: (params["name"] ?? "Echo Host").trimmingCharacters(in: .whitespacesAndNewlines),
            role: normalizeRole(params["role"]),
            lanHttpUrl: httpUrl,
            remoteHttpsUrl: remoteUrl,
            wsUrl: wsUrl,
            token: params["token"] ?? ""
        )
    }

    /// Order candidate base URLs so fast LAN HTTP runs first and HTTPS tunnel serves as failover.
    public static func orderedCandidateBaseURLs(for profile: EchoHostProfile) -> [URL] {
        let rawCandidates = [profile.lanHttpUrl, profile.remoteHttpsUrl]
        var seen = Set<String>()
        var urls: [URL] = []
        for raw in rawCandidates where !raw.isEmpty {
            let normalized = raw.hasSuffix("/") ? String(raw.dropLast()) : raw
            if seen.insert(normalized).inserted, let url = URL(string: normalized) {
                urls.append(url)
            }
        }
        return urls
    }

    public static func decodeVaultManifest(data: Data) throws -> EchoVaultManifest {
        try JSONDecoder().decode(EchoVaultManifest.self, from: data)
    }

    private static func deriveHttpFromWs(_ wsRaw: String?) -> String {
        guard let wsRaw, let comp = URLComponents(string: wsRaw), let host = comp.host else {
            return ""
        }
        let scheme = comp.scheme?.lowercased() == "wss" ? "https" : "http"
        return "\(scheme)://\(host):8000"
    }

    private static func normalizeUrl(_ raw: String?) -> String {
        let clean = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: clean),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              url.host != nil
        else {
            return ""
        }
        return clean.hasSuffix("/") ? String(clean.dropLast()) : clean
    }

    private static func normalizeSecureUrl(_ raw: String?) -> String {
        let clean = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: clean),
              url.scheme?.lowercased() == "https",
              url.host != nil,
              url.user == nil,
              url.password == nil
        else {
            return ""
        }
        return clean.hasSuffix("/") ? String(clean.dropLast()) : clean
    }

    private static func normalizeRole(_ raw: String?) -> String {
        let role = (raw ?? "echo-ai").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return role == "echo-os" ? "echo-os" : "echo-ai"
    }
}
