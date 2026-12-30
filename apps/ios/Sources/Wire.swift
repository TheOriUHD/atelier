import Foundation

indirect enum JSON: Codable, Sendable, Equatable {
    case object([String: JSON]), array([JSON]), string(String), number(Double), bool(Bool), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
    subscript(_ key: String) -> JSON { if case .object(let o) = self { o[key] ?? .null } else { .null } }
    var string: String { if case .string(let s) = self { s } else { "" } }
    var stringOrNil: String? { if case .string(let s) = self { s } else { nil } }
    var array: [JSON] { if case .array(let a) = self { a } else { [] } }
    var int: Int { if case .number(let n) = self { Int(exactly: n.rounded(.towardZero)) ?? 0 } else { 0 } }
    var doubleOrNil: Double? { if case .number(let n) = self { n } else { nil } }
    var double: Double { if case .number(let n) = self { n } else { 0 } }
    var bool: Bool { self == .bool(true) }
    var pretty: String { (try? String(data: JSONEncoder.pretty.encode(self), encoding: .utf8)) ?? "" }
    func setting(_ key: String, _ value: JSON) -> JSON {
        guard case .object(var o) = self else { return self }
        o[key] = value
        return .object(o)
    }
    static func text(_ value: String) -> JSON { .object(["type": .string("text"), "text": .string(value)]) }
}
// Literals, so a canned answer or a request reads like the JSON it is: `["name": "Opus", "limit": 200000, "on": true]`.
extension JSON: ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral, ExpressibleByBooleanLiteral, ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral, ExpressibleByNilLiteral {
    init(stringLiteral value: String) { self = .string(value) }
    init(integerLiteral value: Int) { self = .number(Double(value)) }
    init(floatLiteral value: Double) { self = .number(value) }
    init(booleanLiteral value: Bool) { self = .bool(value) }
    init(arrayLiteral elements: JSON...) { self = .array(elements) }
    init(dictionaryLiteral elements: (String, JSON)...) { self = .object(Dictionary(elements, uniquingKeysWith: { _, last in last })) }
    init(nilLiteral: ()) { self = .null }
}
private extension JSONEncoder {
    static var pretty: JSONEncoder { let e = JSONEncoder(); e.outputFormatting = [.prettyPrinted, .sortedKeys]; return e }
}

struct MessageItem: Identifiable {
    let raw: JSON
    var id: String { raw["id"].string }
}

struct Conversation: Identifiable, Sendable, Equatable {
    let raw: JSON
    var id: String { raw["id"].string }
    var title: String { raw["title"].string.isEmpty ? "New conversation" : raw["title"].string }
    var status: String { raw["status"].string }
    var model: String { raw["model"].string }
    var pinned: Bool { raw["pinnedAt"] != .null }
    var mode: String { raw["mode"].string }
}

/// What most of the screen goes by. It changes when a run starts or ends or a message is added, not with every word, so what
/// reads this and not the transcript stands still while a reply is written.
struct TranscriptHead: Equatable, Sendable {
    var session: JSON = .null
    var lastMessage = ""
    /// Nothing was said yet, and nothing waits.
    var blank = true
    var id: String { session["id"].string }
    var status: String { session["status"].string }

    init() {}
    init(_ transcript: Transcript) {
        session = transcript.snapshot["session"]
        let messages = transcript.messages
        lastMessage = messages.last?["id"].string ?? ""
        blank = messages.isEmpty && transcript.pending == .null && transcript.snapshot["outbox"].array.isEmpty
    }
}

struct Transcript: Sendable {
    var snapshot: JSON = .null
    var messages: [JSON] { snapshot["messages"].array }
    var seq: Int { snapshot["seq"].int }
    var pending: JSON { snapshot["pending"] }
    var status: String { snapshot["session"]["status"].string }
    mutating func apply(_ envelope: JSON) -> Bool {
        let next = envelope["seq"].int
        guard next > seq else { return true }
        guard next == seq + 1 else { return false }
        let event = envelope["event"]
        var messages = messages
        switch event["type"].string {
        case "message":
            let message = event["message"]
            if let i = messages.firstIndex(where: { $0["id"] == message["id"] }) { messages[i] = message }
            else { messages.append(message) }
        case "delta", "part":
            guard let i = messages.firstIndex(where: { $0["id"] == event["messageId"] }) else { return false }
            var parts = messages[i]["parts"].array
            let index = event["index"].int
            guard index >= 0, index <= parts.count else { return false }
            if event["type"].string == "part" {
                if index == parts.count { parts.append(event["part"]) } else { parts[index] = event["part"] }
            } else {
                let kind = event["kind"].string
                guard kind == "text" || kind == "thinking" else { return false }
                if index == parts.count { parts.append(.object(["type": .string(kind), "text": .string("")])) }
                parts[index] = parts[index].setting("text", .string(parts[index]["text"].string + event["text"].string))
            }
            messages[i] = messages[i].setting("parts", .array(parts))
        case "done":
            guard let i = messages.firstIndex(where: { $0["id"] == event["messageId"] }) else { return false }
            messages[i] = messages[i].setting("error", event["error"]).setting("usage", event["usage"])
        case "status":
            let atWork = ["running", "waiting"].contains(event["status"].string)
            // A server from before 0.11.0 doesn't say when it began: one that begins now began now.
            if !atWork { snapshot = snapshot.setting("runStartedAt", .null) }
            else if event["runStartedAt"] != .null { snapshot = snapshot.setting("runStartedAt", event["runStartedAt"]) }
            else if !["running", "waiting"].contains(status) { snapshot = snapshot.setting("runStartedAt", .number(Date.now.timeIntervalSince1970 * 1000)) }
            snapshot = snapshot.setting("session", snapshot["session"].setting("status", event["status"]))
        case "title": snapshot = snapshot.setting("session", snapshot["session"].setting("title", event["title"]))
        case "pending": snapshot = snapshot.setting("pending", event["pending"])
        case "todos": snapshot = snapshot.setting("todos", event["todos"])
        case "tasks": snapshot = snapshot.setting("tasks", event["tasks"])
        case "context": snapshot = snapshot.setting("context", event["context"])
        case "outbox": snapshot = snapshot.setting("outbox", event["items"])
        case "compacting": snapshot = snapshot.setting("compacting", event["active"])
        case "phase": snapshot = snapshot.setting("phase", event["phase"])
        case "queued": snapshot = snapshot.setting("queued", event["ahead"])
        case "tool_output":
            let key = event["callId"].string
            snapshot = snapshot.setting("toolOutput", snapshot["toolOutput"].setting(key, .string(snapshot["toolOutput"][key].string + event["text"].string)))
        case "tool_progress": break
        case "artifact", "compacted", "branch", "resync": return false
        case "suggestion", "limit_warning", "presence", "typing", "reaction": break
        default: return false
        }
        snapshot = snapshot.setting("messages", .array(messages)).setting("seq", .number(Double(next)))
        return true
    }
}

enum MobileError: LocalizedError {
    case message(String)
    /// An answer from the server: the JSON-RPC code, the stable application code the server puts in `data.code`
    /// (for example "forbidden"), the message, and a Settings link that fixes the problem (`data.fix`).
    case rpc(code: Int, appCode: String, message: String, fix: String?)
    var errorDescription: String? {
        switch self {
        case .message(let text): text
        case .rpc(_, _, let text, _): text
        }
    }
    var appCode: String? { if case .rpc(_, let code, _, _) = self, !code.isEmpty { code } else { nil } }
    var rpcCode: Int? { if case .rpc(let code, _, _, _) = self { code } else { nil } }
    var fix: String? { if case .rpc(_, _, _, let fix) = self { fix } else { nil } }
    /// The server doesn't know the procedure (an older server).
    var isUnsupported: Bool { rpcCode == -32601 }
}

/// A number as a person types it: with the comma many keyboards have instead of a dot, and in the digits of their language.
enum TypedNumber {
    static func plain(_ text: String) -> String {
        String(text.trimmingCharacters(in: .whitespaces).map { c in
            if c == "\u{066B}" || c == "," { return "." }
            guard !c.isASCII, let digit = c.wholeNumberValue, (0...9).contains(digit) else { return c }
            return Character(String(digit))
        })
    }
    static func parse(_ text: String) -> Double? { Double(plain(text)).flatMap { $0.isFinite ? $0 : nil } }
}

/// Which addresses are "your own network": the only places the app talks to without HTTPS, because a desktop that shares
/// itself on the network serves plain HTTP there (`http://192.168.1.20:7340`). Anything on the internet needs HTTPS.
enum LocalAddress {
    static func isPrivateIPv4(_ octets: [UInt8]) -> Bool {
        guard octets.count == 4 else { return false }
        return octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1])) || (octets[0] == 192 && octets[1] == 168)
    }

    /// A private or loopback IPv4 address (Tailscale's range is one's own network, too), `localhost`, a `.local` name, or a name
    /// without a dot (`nas`), which only a network at home knows. The desktop app has the same rule (packages/core/src/device/connection.ts).
    static func isPrivateHost(_ host: String) -> Bool {
        let name = host.lowercased()
        if name == "localhost" || name.hasSuffix(".local") { return true }
        if !name.isEmpty, !name.contains("."), !name.contains(":"), name.contains(where: \.isLetter) { return true }
        let parts = name.split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
        guard parts.count == 4, !parts.contains(nil) else { return false }
        let octets = parts.compactMap { $0 }
        return octets[0] == 127 || isPrivateIPv4(octets) || (octets[0] == 100 && (64...127).contains(octets[1]))
    }

    /// Whether the app may talk to this server address: HTTPS anywhere, HTTP only on the person's own network.
    static func allows(_ url: URL) -> Bool {
        guard let host = url.host else { return false }
        return url.scheme == "https" || (url.scheme == "http" && isPrivateHost(host))
    }
}

func serverURL(_ input: String) throws -> URL {
    guard let url = URL(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
          LocalAddress.allows(url), url.user == nil, url.password == nil,
          url.query == nil, url.fragment == nil, url.path.isEmpty || url.path == "/" else {
        throw MobileError.message("Enter an HTTPS server address without a path, password, or query.")
    }
    return url
}
