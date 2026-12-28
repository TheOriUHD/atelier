import Foundation

/// What the model says a step is for ("Finding where prices are rounded"), written with the call itself. The rules are the
/// ones of packages/protocol/src/step-line.ts: change both together.
enum StepLine {
    static let field = "step_purpose"
    static let longest = 120
    /// Tools that had such a line of their own before: where they keep it.
    private static let own = ["Bash": "description", "Agent": "description", "Browser": "summary"]

    static func of(_ call: JSON) -> String? {
        let input = call["input"]
        return clean(input[field]) ?? own[call["name"].string].flatMap { clean(input[$0]) }
    }

    /// The call with only what it does. An Agent keeps its description, which names the task.
    static func bare(_ call: JSON) -> JSON {
        guard case .object(var input) = call["input"] else { return call }
        input[field] = nil
        if call["name"].string != "Agent", let key = own[call["name"].string] { input[key] = nil }
        return call.setting("input", .object(input))
    }

    /// The description each step's row shows, by the call's id: none where it only repeats the row above.
    static func rows(_ calls: [JSON]) -> [String: String] {
        var out: [String: String] = [:], last: String?
        for call in calls {
            let line = of(call)
            if let line, line != last { out[call["id"].string] = line }
            last = line
        }
        return out
    }

    /// One line: no line breaks, control or direction-changing characters, wrapping quotes or closing full stop.
    private static func clean(_ value: JSON) -> String? {
        guard case .string(let given) = value else { return nil }
        var line = String(given.prefix(2000)).replacingOccurrences(of: "[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[\\s\\p{Cc}]+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        if line.count > 1, let first = line.first, first == line.last, "\"'`".contains(first) { line = String(line.dropFirst().dropLast()) }
        line = line.replacingOccurrences(of: "(?<!\\.)\\.$|…$|\\.{3}$", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        guard line.contains(where: { $0.isLetter || $0.isNumber }) else { return nil }
        return line.count <= longest ? line : line.prefix(longest - 1).trimmingCharacters(in: .whitespaces) + "…"
    }
}
