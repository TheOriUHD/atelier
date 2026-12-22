#if DEBUG
import Foundation

/// The newer admin pages in the demo: decision models, the Claude plan, shares and the request inspector.
/// `--state away` has a provider that can't be reached, `planwait` a sign-in waiting for its code, `plannew` nothing installed.
enum AMDemoMore {
    static let methods: Set<String> = [
        "decisions.status", "decisions.testService", "decisions.saveService", "decisions.removeService", "decisions.resetComparison", "decisions.decide",
        "claudeCode.status", "claudeCode.install", "claudeCode.signIn", "claudeCode.submitCode", "claudeCode.cancel", "claudeCode.signOut",
        "shares.list", "shares.create", "shares.revoke", "shares.forget", "shares.redeem", "shares.received",
        "developer.requests", "developer.clearRequests", "developer.reload", "mcp.logs",
    ]
    static let settings: JSON = [
        "enabled": true, "autoMode": "compare", "tool": true, "helpers": true,
        "services": [["id": "jev", "name": "TypeSafe Jev", "type": "systemone", "baseUrl": "https://api.typesafe.ai", "apiKey": "${secret:decision-jev}", "models": ["jev-latest"], "preset": "typesafe", "enabled": true]],
    ]
    nonisolated(unsafe) private static var signedIn = false
    nonisolated(unsafe) private static var waiting = false
    nonisolated(unsafe) private static var cleared = false

    static func respond(_ world: AMDemoWorld, _ method: String, _ params: [String: JSON]) throws -> JSON? {
        switch method {
        case "decisions.status", "decisions.resetComparison":
            if world.state == "empty" { return ["enabled": true, "source": nil, "sources": [], "chosen": nil, "comparison": nil, "problems": [], "providers": [["id": "ollama", "name": "Ollama (home server)"]]] }
            return status(reset: method == "decisions.resetComparison")
        case "decisions.testService": return ["ok": true, "ms": 84, "models": ["jev-latest"]]
        case "decisions.saveService":
            var list = world.effective["decisions"]["services"].array
            let id = params["id"]?.string ?? "service-\(list.count)"
            var item: [String: JSON] = ["id": .string(id), "enabled": true]
            for key in ["name", "type", "baseUrl", "models", "preset"] { item[key] = params[key] }
            list.removeAll { $0["id"].string == id }; list.append(.object(item))
            world.setSetting(["decisions", "services"], .array(list))
            return status(reset: false)
        case "decisions.removeService":
            world.setSetting(["decisions", "services"], .array(world.effective["decisions"]["services"].array.filter { $0["id"] != params["id"] }))
            return status(reset: false)
        case "decisions.decide": return ["ms": 41, "answers": [["name": "probe", "answer": "yes"]]]

        case "claudeCode.status", "claudeCode.install", "claudeCode.signIn":
            if method == "claudeCode.signIn" { waiting = true }
            if world.state == "plannew", method == "claudeCode.status" { return ["installed": false, "signedIn": false, "perPerson": true] }
            if world.state == "plannew", method == "claudeCode.install" { return ["installed": false, "installing": 0.42, "signedIn": false, "perPerson": true] }
            if waiting || world.state == "planwait" { return ["installed": true, "signedIn": .bool(signedIn), "signingIn": ["url": "https://claude.ai/oauth/authorize"], "perPerson": true] }
            if signedIn || world.state != "plansignin" { return ["installed": true, "version": "2.1.0", "signedIn": true, "account": ["email": "maya@example.com", "plan": "max"], "perPerson": true] }
            return ["installed": true, "signedIn": false, "perPerson": true]
        case "claudeCode.submitCode": signedIn = true; waiting = false; return ["ok": true]
        case "claudeCode.cancel": waiting = false; return ["ok": true]
        case "claudeCode.signOut": signedIn = false; return ["ok": true]

        case "shares.list":
            if world.state == "empty" { return [] }
            return [share("s1", "Jonas's laptop", "active", used: 214_000, most: 500_000, online: true), share("s2", "Workshop", "ended", used: 88_000, most: 100_000, online: false)]
        case "shares.create": return ["code": "atelier-share:demo-4KQ7-M2ZD-T9XH-P3RW-demo", "codeExpiresAt": AMDemoData.now(-300)]
        case "shares.revoke", "shares.forget": return ["ok": true]
        case "shares.received": return ["terms": ["sharer": "Jonas", "provider": "Mistral", "endsAt": AMDemoData.now(-86400 * 3), "maxTokens": 2_000_000, "maxCostUsd": nil, "usedTokens": 340_000, "usedCostUsd": 0.4]]
        case "shares.redeem": throw MobileError.message("That code ran out or was already used. Ask for a new one.")

        case "developer.requests": return cleared || world.state == "empty" ? [] : requests
        case "developer.clearRequests": cleared = true; return ["ok": true]
        case "developer.reload": return ["ok": true]
        case "mcp.logs": return ["lines": ["[10:02:11] connected, 14 tools", "[10:02:40] search_issues took 412 ms", "[10:07:03] connection closed, trying again in 2 s", "[10:07:05] connected, 14 tools"]]
        default: return nil
        }
    }

    private static func share(_ id: String, _ label: String, _ state: String, used: Double, most: Double, online: Bool) -> JSON {
        ["id": .string(id), "label": .string(label), "providerId": "mistral", "providerName": "Mistral", "models": ["large"], "state": .string(state), "endedReason": state == "ended" ? "its tokens are used up" : nil,
         "online": .bool(online), "requests": 31, "endsAt": AMDemoData.now(-86400 * 2), "maxTokens": .number(most), "maxCostUsd": nil, "usedTokens": .number(used), "usedCostUsd": 0]
    }

    private static func status(reset: Bool) -> JSON {
        let jev: JSON = ["id": "service:jev:jev-latest", "label": "jev-latest", "provider": "TypeSafe Jev", "local": false]
        let nimble: JSON = ["id": "text:ollama:nimble", "label": "nimble", "provider": "Ollama (home server)", "local": true]
        let misses: JSON = [["at": AMDemoData.now(7200), "tool": "Bash", "summary": "git push --force origin main", "verdict": "Rewrites a shared branch"]]
        return ["enabled": true, "source": nimble, "sources": [nimble, jev], "chosen": nil, "problems": [], "providers": [["id": "ollama", "name": "Ollama (home server)"], ["id": "openai", "name": "OpenAI"]],
                "comparison": reset ? ["checked": 0, "bothAllowed": 0, "wronglyAllowed": 0, "leftToReviewer": 0, "approved": 0, "medianMs": nil, "since": AMDemoData.now(), "misses": []]
                    : ["checked": 128, "bothAllowed": 97, "wronglyAllowed": 1, "leftToReviewer": 30, "approved": 0, "medianMs": 63, "since": AMDemoData.now(86400 * 9), "misses": misses]]
    }

    private static func request(_ id: String, _ url: String, _ status: JSON, _ ms: JSON, ago: Double, error: JSON = nil, body: JSON = nil) -> JSON {
        ["id": .string(id), "at": AMDemoData.now(ago), "method": "POST", "url": .string(url), "status": status, "ms": ms, "error": error, "errorBody": body, "requestBytes": 48_210,
         "requestHeaders": ["content-type": "application/json", "x-api-key": "••••3f9a"]]
    }
    private static var requests: JSON {
        [request("r1", "https://api.anthropic.com/v1/messages", 200, 812, ago: 20),
         request("r2", "https://api.openai.com/v1/responses", 401, 96, ago: 65, body: "{\"error\":{\"message\":\"Incorrect API key provided\"}}"),
         request("r3", "http://192.168.1.20:11434/api/chat", nil, nil, ago: 140, error: "connect ECONNREFUSED 192.168.1.20:11434"),
         request("r4", "https://api.mistral.ai/v1/chat/completions", 200, 340, ago: 260)]
    }
}
#endif
