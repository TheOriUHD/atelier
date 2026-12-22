import SwiftUI

/// What the assistant wants to do on the computer, in words (the web card's list), so nobody has to read JSON to say yes.
enum ComputerActionWords {
    private static let verbs = [
        "left_click": "Click", "right_click": "Right-click", "middle_click": "Middle-click", "double_click": "Double-click", "triple_click": "Triple-click",
        "mouse_move": "Move the pointer", "left_click_drag": "Drag", "scroll": "Scroll", "type": "Type", "key": "Press", "wait": "Wait",
        "screenshot": "Take a screenshot", "zoom": "Zoom in", "cursor_position": "Check the pointer",
    ]

    static func step(_ action: JSON) -> String {
        let kind = action["action"].string.isEmpty ? action["type"].string : action["action"].string
        let summary = action["summary"].string.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = action["text"].string
        var line = summary.isEmpty ? (verbs[kind] ?? "Another action on the screen") : summary
        if kind == "type", !text.isEmpty { line += summary.isEmpty ? " \u{201C}\(text)\u{201D}" : " (types \u{201C}\(text)\u{201D})" }
        if kind == "key", !text.isEmpty { line += summary.isEmpty ? " \(text)" : " (\(text))" }
        if kind == "type", action["replace"].bool { line += ", replacing what the field holds" }
        return line
    }

    static func steps(_ input: JSON) -> [String] { input["actions"].array.map(step) }
}

struct ComputerActionSteps: View {
    let input: JSON
    var body: some View {
        let steps = ComputerActionWords.steps(input)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    if steps.count > 1 { Text("\(index + 1)").font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.inkMuted).frame(minWidth: 16, alignment: .trailing) }
                    Text(step).font(.subheadline).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                }.accessibilityElement(children: .combine)
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
