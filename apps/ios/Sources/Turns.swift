import Foundation

/// A transcript as a person reads it: their messages, and the assistant's turns, each one run of text, thinking and the
/// tools it used. The server's messages are finer than that (a tool's result is a message of its own, one reply may span
/// several messages), so this folds them together.
struct ToolStep: Identifiable, Equatable {
    let call: JSON
    let result: JSON?
    var id: String { call["id"].string }
    var name: String { call["name"].string }
    /// An error, or a command that ended with another code than 0.
    var failed: Bool { result?["isError"].bool == true || (name == "Bash" && result != nil && ![nil, 0].contains(ToolWords.ending(resultText).code)) }
    /// The call as its row and the run's line word it: an image looked at, a folder listed, else as it was made.
    var shownCall: JSON {
        guard name == "Read", let result, !result["isError"].bool else { return call }
        if !resultImages.isEmpty { return call.setting("name", "ViewedImage") }
        let first = resultText.prefix { $0 != "\n" }
        return first.contains(" is a directory:") || first.contains(" is an empty directory.") ? call.setting("name", "ListedFolder") : call
    }
    var resultText: String { (result?["content"].array ?? []).map { $0["text"].string }.filter { !$0.isEmpty }.joined(separator: "\n") }
    /// Pictures a tool returned (a screenshot, a viewed image).
    var resultImages: [JSON] { (result?["content"].array ?? []).filter { $0["type"].string == "image" } }
    /// What GenerateImage, GenerateVideo and GenerateAudio made, with its model, prompt and cost.
    var generated: [JSON] { result?["generated"].array ?? [] }
    var finished: Bool { result != nil }
}

/// One step of a run of work: a tool it used, a thought, or what reached it meanwhile.
enum WorkStep: Identifiable, Equatable {
    case tool(String, ToolStep)
    case thinking(String, String)
    /// Another agent's word, a background agent or a terminal's command that ended, or a check that sent the model back to
    /// work (then with the reply that had ended the turn).
    case notice(String, JSON, report: String = "")
    /// An error the conversation went on from.
    case error(String, JSON)
    var id: String {
        switch self { case .tool(let id, _), .thinking(let id, _), .notice(let id, _, _), .error(let id, _): id }
    }
    var tool: ToolStep? { if case .tool(_, let step) = self { step } else { nil } }
    var notice: JSON? { if case .notice(_, let notice, _) = self { notice } else { nil } }
}

enum TurnBlock: Identifiable, Equatable {
    case text(String, String)
    /// A run of tools, the thinking between them and what other agents said: one line that opens into its steps.
    case work(String, [WorkStep])
    case file(String, JSON)
    case failure(String, JSON)
    /// The model provider ended the reply itself.
    case refusal(String)
    /// The `artifact` tool: a card that opens the document.
    case artifact(String, ToolStep)
    /// The `inline_visual` tool: a diagram or small interactive picture inside the reply.
    case visual(String, ToolStep)
    /// The `Show` tool: a card such as a map, a recipe or the weather.
    case shown(String, ToolStep)
    /// What `Schedule` just set up.
    case scheduled(String, ToolStep)
    /// GenerateImage, GenerateVideo and GenerateAudio.
    case media(String, ToolStep)
    /// Inside a reply, above the steps that came since the person last looked.
    case new(String)
    var id: String {
        switch self {
        case .text(let id, _), .work(let id, _), .file(let id, _), .failure(let id, _), .refusal(let id), .new(let id), .artifact(let id, _), .visual(let id, _), .shown(let id, _), .scheduled(let id, _), .media(let id, _): id
        }
    }
}

struct Turn: Identifiable, Equatable {
    enum Role { case user, assistant, note }
    let id: String
    let role: Role
    var blocks: [TurnBlock]
    /// The first message, for editing a person's message and for the branch menu.
    let source: JSON
    var lastMessageID: String
    /// A person's message: a passage of an earlier message it replies to, and a picture they brushed over.
    var quotes: [String] = []
    var areas: [JSON] = []
    /// What the message stands for besides its text: a loop's send, a command the person ran, a move.
    var notice: JSON?
    /// Co-op: who wrote it (user messages) or whom the reply answered (assistant turns).
    var author = ""
    var answerWith = ""
    var model = ""
    var createdAt: Double = 0
    var finalCreatedAt: Double = 0
    var messageIDs: [String] = []
    /// The "New" line stands above it.
    var isNew = false

    /// The finished text of the turn, for Copy.
    var plainText: String {
        blocks.compactMap { if case .text(_, let text) = $0 { text } else { nil } }.joined(separator: "\n\n")
    }
    var hasReply: Bool {
        blocks.contains {
            switch $0 {
            case .text, .artifact, .visual, .shown, .scheduled, .media: true
            default: false
            }
        }
    }

    /// Whether a thought says anything: more than a lone heading, which some providers send as the whole summary.
    static func hasThought(_ text: String) -> Bool {
        let plain = text.replacingOccurrences(of: "[*_#`>]", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        if plain.isEmpty { return false }
        let lines = plain.split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return lines.count > 1 || plain.split(whereSeparator: \.isWhitespace).count > 8
    }

    /// A message of notes only: the model's hidden context, or an agent's word.
    private static func onlyContext(_ message: JSON) -> Bool {
        let parts = message["parts"].array
        return !parts.isEmpty && parts.allSatisfy { $0["type"].string == "context" }
    }
    private static func agentNotice(_ message: JSON) -> JSON? {
        guard message["role"].string == "user", onlyContext(message) else { return nil }
        for part in message["parts"].array where part["type"].string == "context" {
            let kind = part["notice"]["kind"].string
            if ["message", "agent", "terminal", "continued"].contains(kind) { return part["notice"] }
        }
        return nil
    }

    /// Adds a block to a turn; work after work reads as one run.
    private static func add(_ block: TurnBlock, to blocks: inout [TurnBlock]) {
        if case .work(_, let steps) = block, case .work(let first, let before)? = blocks.last { blocks[blocks.count - 1] = .work(first, before + steps) } else { blocks.append(block) }
    }

    /// What a card is about: the address (without its query) and the name of each thing on it.
    private static func cardThings(_ input: JSON) -> Set<String> {
        var things: Set<String> = []
        for item in input["items"].array {
            let url = item["url"].string.lowercased().prefix { $0 != "?" && $0 != "#" }
            if !url.isEmpty { things.insert(String(url)) }
            let name = item["name"].string.trimmingCharacters(in: .whitespaces).lowercased()
            if !name.isEmpty { things.insert(name) }
        }
        return things
    }
    /// The cards of one reply that a later card of the same kind shows again (the model looked further, or a check sent it
    /// back to work). Only the last stays in view, with the answer; the earlier ones are steps of the work.
    static func replacedCards(_ messages: [JSON], results: [String: JSON]) -> Set<String> {
        var replaced: Set<String> = []
        var cards: [(id: String, kind: String, things: Set<String>)] = []
        func close() {
            for (at, card) in cards.enumerated() where cards[(at + 1)...].contains(where: { $0.kind == card.kind && !$0.things.isDisjoint(with: card.things) }) { replaced.insert(card.id) }
            cards = []
        }
        for message in messages {
            // What the person says ends the reply; notes and tool results carry it on.
            if message["role"].string == "user", !onlyContext(message), message["parts"].array.contains(where: { $0["type"].string != "tool_result" }) { close() }
            guard message["role"].string == "assistant" else { continue }
            for part in message["parts"].array where part["type"].string == "tool_call" && part["name"].string == "Show" && !ToolStep(call: part, result: results[part["id"].string]).failed {
                cards.append((part["id"].string, part["input"]["kind"].string, cardThings(part["input"])))
            }
        }
        close()
        return replaced
    }
    /// Takes the report that ended the turn out of view, for the step of the check that sent the model on. A card in the
    /// middle of it that is shown again later is a step by now; the words before it belong to the report too.
    private mutating func foldReport() -> [String] {
        var report: [String] = []
        var cards: [WorkStep] = []
        while let end = blocks.last {
            if case .text(_, let text) = end { report.insert(text, at: 0); blocks.removeLast(); continue }
            guard case .work(_, let steps) = end, blocks.count > 1, case .text(let lead, _) = blocks[blocks.count - 2],
                  steps.allSatisfy({ if case .tool(let key, let step) = $0 { step.name == "Show" && Self.sameMessage(key, lead) } else { false } }) else { break }
            cards = steps + cards
            blocks.removeLast()
        }
        if let first = cards.first { Self.add(.work(first.id, cards), to: &blocks) }
        return report
    }
    /// Two parts of one message: their keys are its id and their place in it.
    private static func sameMessage(_ a: String, _ b: String) -> Bool { a.lastIndex(of: "-").map { a[..<$0] } == b.lastIndex(of: "-").map { b[..<$0] } }

    /// Once the conversation went on, an error is a step of the run it broke off, not a red block in the middle of it.
    private mutating func foldErrors() {
        guard blocks.contains(where: { if case .failure = $0 { true } else { false } }) else { return }
        var folded: [TurnBlock] = []
        for block in blocks { if case .failure(let id, let error) = block { Self.add(.work(id, [.error(id, error)]), to: &folded) } else { Self.add(block, to: &folded) } }
        blocks = folded
    }

    static func build(_ messages: [JSON], streamingMessageID: String? = nil, stopReasons: [String: String] = [:], newFrom: String? = nil) -> [Turn] {
        var results: [String: JSON] = [:]
        for message in messages { for part in message["parts"].array where part["type"].string == "tool_result" { results[part["callId"].string] = part } }
        var turns: [Turn] = []
        // An error nothing has come after yet.
        let replaced = replacedCards(messages, results: results)
        var broken = false
        // From the first new message on, until something of it shows.
        var startsNew = false, before = 0
        func markNew() { if startsNew, turns.count > before { turns[before].isNew = true; startsNew = false } }
        for message in messages {
            let id = message["id"].string
            markNew()
            if id == newFrom { startsNew = true; before = turns.count }
            let role = message["role"].string
            if message["kind"].string == "compaction_summary" {
                turns.append(Turn(id: id, role: .note, blocks: [], source: message, lastMessageID: id, notice: message["parts"].array.first { $0["notice"]["kind"].string == "compaction" }?["notice"], createdAt: message["createdAt"].double, messageIDs: [id]))
                continue
            }
            if message["kind"].string == "context" {
                // Hidden context is the model's, not the person's to read.
                if message["parts"].array.allSatisfy({ $0["notice"] == .null }) { continue }
            }
            switch role {
            case "user":
                // Another agent's word, or a check that sent the model back to work, carries on the assistant's turn as a step.
                if let notice = agentNotice(message) {
                    if var last = turns.last, last.role == .assistant {
                        var report: [String] = []
                        // The reply that had ended the turn is folded into the check's step: only the last report stays in view.
                        if notice["kind"].string == "continued" { report = last.foldReport() }
                        add(.work("\(id)-notice", [.notice("\(id)-notice", notice, report: report.joined(separator: "\n\n"))]), to: &last.blocks)
                        last.messageIDs.append(id)
                        turns[turns.count - 1] = last
                    } else if notice["kind"].string != "continued" {
                        turns.append(Turn(id: id, role: .note, blocks: [.work("\(id)-notice", [.notice("\(id)-notice", notice)])], source: message, lastMessageID: id, messageIDs: [id]))
                    }
                    continue
                }
                var blocks: [TurnBlock] = []
                var quotes: [String] = []
                var areas: [JSON] = []
                var notice: JSON?
                for (index, part) in message["parts"].array.enumerated() {
                    switch part["type"].string {
                    case "image", "document": blocks.append(.file("\(id)-\(index)", part))
                    case "text" where !part["text"].string.isEmpty: blocks.append(.text("\(id)-\(index)", part["text"].string))
                    case "context":
                        switch part["notice"]["kind"].string {
                        case "quote": quotes.append(part["notice"]["text"].string)
                        case "area": areas.append(part["notice"])
                        case "loop", "scheduled", "command", "moved", "resumed", "reminder": notice = part["notice"]
                        // Any other note is for the model (a hook's feedback, what an artifact's page reported).
                        default: break
                        }
                    default: break
                    }
                }
                if let notice, ["moved", "resumed", "reminder"].contains(notice["kind"].string) {
                    turns.append(Turn(id: id, role: .note, blocks: [], source: message, lastMessageID: id, notice: notice, messageIDs: [id]))
                    continue
                }
                if let notice, notice["kind"].string == "command" {
                    turns.append(Turn(id: id, role: .user, blocks: [.text("\(id)-command", notice["command"].string)], source: message, lastMessageID: id, notice: notice, author: message["author"].string, createdAt: message["createdAt"].double, messageIDs: [id]))
                    continue
                }
                // A message of tool results or hidden notes only is not something the person said.
                if blocks.isEmpty && quotes.isEmpty && areas.isEmpty { continue }
                if broken { for at in turns.indices { turns[at].foldErrors() }; broken = false }
                turns.append(Turn(id: id, role: .user, blocks: blocks, source: message, lastMessageID: id, quotes: quotes, areas: areas, notice: notice, author: message["author"].string, answerWith: message["answerWith"].string, createdAt: message["createdAt"].double, messageIDs: [id]))
            case "assistant":
                if broken { for at in turns.indices { turns[at].foldErrors() }; broken = false }
                var blocks: [TurnBlock] = []
                for (index, part) in message["parts"].array.enumerated() {
                    let key = "\(id)-\(index)"
                    switch part["type"].string {
                    case "text":
                        if !part["text"].string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { blocks.append(.text(key, part["text"].string)) }
                    case "thinking":
                        let newest = message["id"].string == streamingMessageID && index == message["parts"].array.count - 1
                        if part["redacted"].bool == false, hasThought(part["text"].string) || newest, !part["text"].string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { add(.work(key, [.thinking(key, part["text"].string)]), to: &blocks) }
                    case "tool_call":
                        let step = ToolStep(call: part, result: results[part["id"].string])
                        switch part["name"].string {
                        case "artifact" where !step.failed: blocks.append(.artifact(key, step))
                        // Asking whether an offer would be welcome is no step of the work.
                        case "Widget" where part["input"]["action"].string == "offer": break
                        case "inline_visual": blocks.append(.visual(key, step))
                        // A card that didn't work out, and looking at the list, are steps like any other.
                        case "Show" where !step.failed && !replaced.contains(part["id"].string): blocks.append(.shown(key, step))
                        case "Schedule" where !step.failed && part["input"]["action"].string == "create": blocks.append(.scheduled(key, step))
                        case "GenerateImage", "GenerateVideo", "GenerateAudio": blocks.append(.media(key, step))
                        default: add(.work(key, [.tool(key, step)]), to: &blocks)
                        }
                    case "image", "document": blocks.append(.file(key, part))
                    default: break
                    }
                }
                let refused = (message["stopReason"].string.isEmpty ? stopReasons[id] ?? "" : message["stopReason"].string) == "refusal"
                if message["error"] != .null { blocks.append(.failure("\(id)-error", message["error"])); broken = true }
                else if refused { blocks.append(.refusal("\(id)-refusal")) }
                if var last = turns.last, last.role == .assistant {
                    // One reply, several messages: carry on in the same turn, and join a run of tools across the seam.
                    if startsNew, !blocks.isEmpty { last.blocks.append(.new("\(id)-new")); startsNew = false }
                    for block in blocks { add(block, to: &last.blocks) }
                    last.lastMessageID = id
                    last.messageIDs.append(id)
                    if !message["model"].string.isEmpty { last.model = message["model"].string }
                    last.finalCreatedAt = message["createdAt"].double
                    turns[turns.count - 1] = last
                } else {
                    turns.append(Turn(id: id, role: .assistant, blocks: blocks, source: message, lastMessageID: id, author: message["author"].string, model: message["model"].string, createdAt: message["createdAt"].double, finalCreatedAt: message["createdAt"].double, messageIDs: [id]))
                }
            default: continue
            }
        }
        markNew()
        return turns
    }
}

extension JSON {
}
