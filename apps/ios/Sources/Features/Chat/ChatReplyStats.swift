import SwiftUI

/// How a reply was made, in a few measured numbers (packages/ui/src/features/chat/reply-stats.tsx). Only what was measured
/// is there: prompt reading speed exists only where the model server reports it, and a reply that arrived in one piece has
/// no writing speed.
struct ReplyStats: Equatable {
    /// From the first step's start to the last step's end, in milliseconds.
    var worked: Double?
    /// Until the first output (thinking, text or a call) of the first step, in milliseconds.
    var firstOutput: Double?
    /// Prompt tokens read, and output tokens written, a second, across the steps where it was measured.
    var reading: Double?
    var writing: Double?
    /// Calls the reply made (searches, reads, edits).
    var toolCalls = 0

    struct Row: Equatable, Identifiable { let label: String, value: String; var id: String { label } }

    /// `messages`: the reply's own messages; the tool results between them don't count.
    init(_ messages: [JSON]) {
        let steps = messages.filter { $0["role"].string == "assistant" }
        if let first = steps.first {
            if let last = steps.last, let duration = last["usage"]["durationMs"].doubleOrNil { worked = max(0, last["createdAt"].double + duration - first["createdAt"].double) }
            firstOutput = first["usage"]["firstTokenMs"].doubleOrNil
        }
        // Rates over several steps are weighted by their tokens: total tokens over the total time spent on them.
        func rate(_ tokens: String, _ perSecond: String) -> Double? {
            var total = 0.0, seconds = 0.0
            for step in steps {
                let n = step["usage"][tokens].double, speed = step["usage"][perSecond].double
                guard speed > 0, n > 0 else { continue }
                total += n
                seconds += n / speed
            }
            return seconds > 0 ? total / seconds : nil
        }
        reading = rate("input", "promptPerSecond")
        writing = rate("output", "tokensPerSecond")
        toolCalls = steps.reduce(0) { $0 + $1["parts"].array.count { $0["type"].string == "tool_call" } }
    }

    var rows: [Row] {
        var rows: [Row] = []
        if let worked { rows.append(Row(label: "Worked", value: Self.duration(worked))) }
        if let firstOutput { rows.append(Row(label: "First output", value: Self.duration(firstOutput))) }
        if let reading { rows.append(Row(label: "Reading", value: Self.speed(reading))) }
        if let writing { rows.append(Row(label: "Writing", value: Self.speed(writing))) }
        if toolCalls > 0 { rows.append(Row(label: "Steps", value: ChatText.plural(toolCalls, "tool call"))) }
        return rows
    }

    static func duration(_ ms: Double) -> String {
        if ms < 1000 { return "\(Int(ms.rounded())) ms" }
        if ms < 10_000 { return String(format: "%.1f s", locale: Locale(identifier: "en_US_POSIX"), ms / 1000) }
        let total = Int((ms / 1000).rounded())
        if total < 60 { return "\(total) s" }
        return total % 60 > 0 ? "\(total / 60) min \(total % 60) s" : "\(total / 60) min"
    }
    private static func speed(_ n: Double) -> String { "\(n >= 100 ? ChatText.count(Int(n.rounded())) : String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), n)) tokens/s" }
}

/// The info button in a reply's row of actions: a small card with the numbers. Nothing where nothing was measured.
/// Use it as `ChatReplyStatsButton(messages: store.transcript.messages.filter { turn.messageIDs.contains($0["id"].string) })`.
struct ChatReplyStatsButton: View {
    let messages: [JSON]
    @State private var open = false

    var body: some View {
        let rows = ReplyStats(messages).rows
        if !rows.isEmpty {
            Button { open = true } label: { Image(systemName: "info.circle") }
                .accessibilityLabel("Reply details")
                .popover(isPresented: $open) { ChatReplyStatsCard(rows: rows).presentationCompactAdaptation(.popover) }
        }
    }
}

struct ChatReplyStatsCard: View {
    let rows: [ReplyStats.Row]
    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 28, verticalSpacing: 10) {
            ForEach(rows) { row in
                GridRow {
                    Text(row.label).foregroundStyle(Theme.inkSecondary)
                    Text(row.value).foregroundStyle(Theme.ink).monospacedDigit().gridColumnAlignment(.trailing)
                }.accessibilityElement(children: .combine)
            }
        }
        .font(.subheadline).padding(.horizontal, 18).padding(.vertical, 16)
    }
}
