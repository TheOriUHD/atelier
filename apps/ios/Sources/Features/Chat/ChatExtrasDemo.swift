import SwiftUI

#if DEBUG
/// Sample answers for the pages around a conversation: scheduled work, practice, the decision model.
enum ChatExtrasDemo {
    private static func at(_ secondsFromNow: Double) -> JSON { .number(((Date.now.timeIntervalSince1970 + secondsFromNow) * 1000).rounded()) }
    private static var state: String { Launch.value("--state") ?? "" }

    private static func item(_ id: String, _ kind: String, _ title: String, _ when: JSON, status: String = "active", next: Double? = nil, last: Double? = nil, result: JSON = .null, error: JSON = .null, live: JSON = .null) -> JSON {
        .obj(["id": .string(id), "kind": .string(kind), "title": .string(title), "prompt": .string(kind == "reminder" ? title : "Search the web and sum it up in five sentences, with links."), "when": when, "timeZone": "Europe/Berlin", "status": .string(status), "sessionId": kind == "reminder" ? .null : "c1", "model": .null, "notify": true,
              "nextAt": next.map(at) ?? .null, "lastAt": last.map(at) ?? .null, "lastResult": result, "lastError": error, "runs": 3, "live": live, "createdAt": at(-90000)])
    }

    /// `--clean 1`: sample data without a failure or work in progress, for the App Store's pictures.
    static var clean: Bool { Launch.value("--clean") != nil }

    /// Seconds from now to the next time the clock says this (on that weekday, 1 is Sunday).
    private static func until(_ hour: Int, _ minute: Int = 0, weekday: Int? = nil) -> Double {
        let next = Calendar.current.nextDate(after: .now, matching: DateComponents(hour: hour, minute: minute, weekday: weekday), matchingPolicy: .nextTime)
        return next?.timeIntervalSinceNow ?? 3600
    }

    static var scheduled: [JSON] {
        [
            item("sc1", "reminder", "Call the dentist", ["type": "once", "date": "2026-12-24", "time": "18:00"], next: until(18)),
            item("sc2", "watch", "Headphones below 80 €", ["type": "interval", "minutes": 360], next: 9000, last: -3000, result: "quiet",
                 live: ["value": "€89", "note": "Down from €99 on Monday", "at": at(-3000), "history": [["at": at(-90000), "value": "€99"], ["at": at(-60000), "value": "€94.50"], ["at": at(-30000), "value": "€96"], ["at": at(-3000), "value": "€89"]]]),
            item("sc3", "task", "Morning briefing", ["type": "weekly", "days": [1, 2, 3, 4, 5, 6, 7], "time": "07:00"], next: until(7), last: -36000, result: "done"),
            item("sc4", "task", "Weekly review", ["type": "weekly", "days": [5], "time": "17:00"], next: until(17, weekday: 6), last: -400000, result: clean ? "done" : "failed", error: clean ? .null : "The model could not be reached. It is tried again next time."),
            item("sc5", "task", "Backup report", ["type": "monthly", "day": 31, "time": "09:00"], status: "paused"),
            item("sc6", "reminder", "Water the plants", ["type": "once", "date": "2026-12-20", "time": "10:00"], status: "done", last: -180000, result: "done"),
        ]
    }

    static func respond(_ method: String, _ params: [String: JSON]) throws -> JSON? {
        switch method {
        case "scheduled.list": return .array(state == "scheduled-empty" ? [] : state == "scheduled-end" ? Array(scheduled.dropFirst(3)) : scheduled)
        case "scheduled.create", "scheduled.update", "scheduled.run", "scheduled.remove", "practice.answer": return .null
        case "practice.list":
            if state.hasPrefix("scheduled-") { return ["due": [], "total": 0, "nextAt": .null] }
            return ["due": [
                ["id": "q1", "topic": "Spanish", "question": "What does “madrugar” mean?", "options": ["To stay up late", "To get up very early", "To take a nap"], "answer": 1, "why": "From “madrugada”, the hours before dawn.", "streak": 1, "dueAt": at(-600)],
                ["id": "q2", "topic": "Networking", "question": "Which port does HTTPS use by default?", "options": ["80", "8080", "443"], "answer": 2, "streak": 0, "dueAt": at(-600)],
            ], "total": 9, "nextAt": at(86400)]
        case "decisions.status":
            return ["enabled": true, "source": ["id": "s1", "label": "Decider small", "provider": "Ollama", "local": true], "sources": [["id": "s1", "label": "Decider small", "provider": "Ollama", "local": true], ["id": "s2", "label": "Decider large", "provider": "Mistral", "local": false]]]
        case "decisions.decide":
            return ["answers": [
                ["type": "yesno", "name": "q1", "probability": 0.92],
                ["type": "choice", "name": "q2", "choice": "Billing", "confidence": 0.71, "probabilities": [["value": "Billing", "probability": 0.78], ["value": "Bug report", "probability": 0.19], ["value": "Praise", "probability": 0.03]]],
                ["type": "score", "name": "q3", "level": 2, "score": 1.7, "confidence": 0.6, "probabilities": [["value": "Can wait", "probability": 0.08], ["value": "This week", "probability": 0.2], ["value": "Today", "probability": 0.72]]],
            ], "model": "decider-small", "source": ["id": "s1", "label": "Decider small", "provider": "Ollama", "local": true], "ms": 184, "usage": ["inputTokens": 412]]
        default: return nil
        }
    }

    /// `--state decided`: the Decide window filled in and answered.
    @MainActor static func fillDecide(_ store: AppStore) {
        guard state == "decided" else { return }
        let model = DecideModel.shared
        model.form = DecideForm(state: "Hi, I was charged twice for October. Can you look into it today? Thanks, Ben", questions: [
            DecideQuestion(instructions: "Does it ask for a reply?"),
            DecideQuestion(type: .choice, instructions: "What is it mostly about?", options: ["Billing", "Bug report", "Praise"].map { DecideOption(value: $0) }),
            DecideQuestion(type: .score, instructions: "How urgent is it?", options: ["Can wait", "This week", "Today"].map { DecideOption(value: $0) }),
        ])
        Task { await model.load(store); await model.decide(store) }
    }
}

/// `--demo extras`: the parts that sit inside other screens, on one page.
struct ChatExtrasDemoPage: View {
    let store: AppStore
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if store.sessions.count > 5 { ChatRecentArtifacts(store: store) }
                ForEach(ChatExtrasDemo.scheduled.prefix(2), id: \.self) { item in ScheduledRow(store: store, item: item, card: true) { _ in }.padding(12).card(radius: 16) }
                ChatReplyStatsCard(rows: ReplyStats([["role": "assistant", "createdAt": 1000, "usage": ["durationMs": 41000, "firstTokenMs": 1240, "input": 9000, "promptPerSecond": 2150, "output": 800, "tokensPerSecond": 38.4], "parts": [["type": "tool_call"], ["type": "tool_call"]]]]).rows).card(radius: 20)
                if let answers = try? ChatExtrasDemo.respond("decisions.decide", [:])?["answers"].array { ForEach(answers, id: \.self) { DecideAnswerView(answer: $0) } }
            }.padding(16)
        }.background(Theme.background).task { try? await store.refresh() }
    }
}
#endif
