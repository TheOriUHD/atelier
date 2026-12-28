import SwiftUI

/// What follows a person between their devices: unsent messages, how far they read, and chats put away until later.
/// The rules are the ones of packages/protocol/src (session-state.ts, remind-times.ts) and packages/ui/src: change both together.
enum Following {
    /// Where "next chat that needs you" goes: the ones waiting for the person first, then the ones an error stopped, then the finished ones, the longest waiting
    /// first. What is on screen doesn't count.
    static func next(_ sessions: [Conversation], current: String?) -> Conversation? {
        let open = sessions.filter { $0.id != current && !$0.archived && !$0.isTemporary }
        for kind in [StatusDot.Kind.waiting, .failed, .finished] {
            if let first = open.filter({ $0.dot == kind }).min(by: { $0.updated < $1.updated }) { return first }
        }
        return nil
    }

    /// The number on the app's icon.
    static func needingYou(_ sessions: [Conversation]) -> Int { sessions.count { $0.dot == .waiting && !$0.archived } }

    /// The first message after the last one read, when there is a reply among those that follow; nil when all was read.
    static func firstUnread(_ messages: [JSON], readTo: String?) -> String? {
        guard let readTo, let at = messages.firstIndex(where: { $0["id"].string == readTo }) else { return nil }
        let rest = messages[(at + 1)...]
        return rest.contains { $0["role"].string == "assistant" } ? rest.first?["id"].string : nil
    }
}

// MARK: - Remind me

struct RemindTime: Identifiable, Equatable {
    let id: String
    let label: String
    let at: Date

    static func offered(now: Date = .now, calendar: Calendar = .current) -> [RemindTime] {
        let hour = calendar.component(.hour, from: now)
        func day(_ days: Int, _ hour: Int) -> Date {
            let day = calendar.date(byAdding: .day, value: days, to: calendar.startOfDay(for: now)) ?? now
            return calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
        }
        // Sunday is 1 here.
        let left = (9 - calendar.component(.weekday, from: now)) % 7, toMonday = left == 0 ? 7 : left
        var times = [RemindTime(id: "hours", label: "In 3 hours", at: Date(timeIntervalSince1970: ((now.timeIntervalSince1970 + 3 * 3600) / 300).rounded(.up) * 300))]
        if (5..<17).contains(hour) { times.append(RemindTime(id: "tonight", label: "Tonight", at: day(0, 19))) }
        // In the small hours "tomorrow" is after the night's sleep.
        times.append(RemindTime(id: "tomorrow", label: "Tomorrow morning", at: day(hour < 5 ? 0 : 1, 9)))
        // On a Sunday that is tomorrow.
        if toMonday > 1 { times.append(RemindTime(id: "week", label: "Next week", at: day(toMonday, 9))) }
        return times
    }

    /// "today 19:00", "tomorrow 09:00", "Mon, Dec 28, 09:00".
    static func back(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let clock = date.formatted(date: .omitted, time: .shortened)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        if days == 0 { return "today \(clock)" }
        if days == 1 { return "tomorrow \(clock)" }
        return "\(date.formatted(Date.FormatStyle(locale: Locale(identifier: "en_US")).weekday(.abbreviated).month(.abbreviated).day())), \(clock)"
    }
}

extension Conversation {
    /// When a chat that was put away comes back.
    var remindAt: Date? { raw["remindAt"] == .null ? nil : Date(timeIntervalSince1970: raw["remindAt"].double / 1000) }
}

extension ChatActions {
    /// Puts a chat away until `date`, when it comes back as one that needs the person; nil brings it back now.
    static func remind(_ store: AppStore, _ id: String, at date: Date?) async throws {
        let session = Conversation(raw: try await store.rpc.call("sessions.remind", ["id": .string(id), "at": date.map { .number(($0.timeIntervalSince1970 * 1000).rounded()) } ?? .null]))
        if let index = store.sessions.firstIndex(where: { $0.id == id }) { store.sessions[index] = session } else { store.sessions.insert(session, at: 0) }
        store.notify(date.map { "Put away until \(RemindTime.back($0))" } ?? "Brought back")
    }
}

struct RemindMenu: View {
    let store: AppStore
    let session: Conversation
    let prompt: ChatSessionPrompt

    var body: some View {
        Menu {
            if session.remindAt != nil { Button("Bring back now", systemImage: "arrow.uturn.backward") { remind(nil) }; Divider() }
            ForEach(RemindTime.offered()) { time in
                Button { remind(time.at) } label: { Text(time.label); Text(RemindTime.back(time.at)) }
            }
            Divider()
            Button("Pick a time…", systemImage: "calendar") { prompt.remind = session }
        } label: { Label("Remind me", systemImage: "alarm") }
    }
    private func remind(_ date: Date?) { Task { do { try await ChatActions.remind(store, session.id, at: date) } catch { store.error = ChatError.text(error) } } }
}

struct RemindSheet: View {
    let store: AppStore
    let session: Conversation
    @State private var date: Date
    @Environment(\.dismiss) private var dismiss

    init(store: AppStore, session: Conversation) {
        self.store = store; self.session = session
        _date = State(initialValue: session.remindAt ?? RemindTime.offered().first { $0.id == "tomorrow" }?.at ?? .now.addingTimeInterval(86_400))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section { DatePicker("Date and time", selection: $date, in: Date.now...).datePickerStyle(.graphical).labelsHidden() } footer: { Text("It leaves your list and comes back then, marked as waiting for you.") }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken)
            .navigationTitle("Remind me").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { let at = date; dismiss(); Task { do { try await ChatActions.remind(store, session.id, at: at) } catch { store.error = ChatError.text(error) } } }.disabled(date <= .now)
                }
            }
        }
        // As tall as the calendar and its line.
        .tint(Theme.clay).presentationDetents([.height(600), .large])
    }
}

// MARK: - Drafts

/// Unsent messages, the same on all the person's devices: what is typed here is kept by the server too, and what was typed
/// elsewhere shows up here. The latest change counts. A server from before this keeps nothing, and drafts stay on this device.
@MainActor final class DraftSync {
    struct Content: Equatable { var text = ""; var attachments: [JSON] = []; var isEmpty: Bool { text.isEmpty && attachments.isEmpty } }
    struct Record { var content: Content; var dirty: Bool }

    static let typing = Duration.milliseconds(800)
    let origin = UUID().uuidString
    /// What the store does for it: its files, and the box on screen.
    var call: (String, [String: JSON]) async throws -> JSON = { _, _ in .null }
    var stored: () -> [String: Record] = { [:] }
    var show: (String, Content) -> Void = { _, _ in }
    var pushed: (String) -> Void = { _ in }
    private var timers: [String: Task<Void, Never>] = [:]
    /// A server from before all this.
    private(set) var unsupported = false
    /// The server's own description of each uploaded file: a draft on another device needs all of it.
    private var files: [String: JSON] = [:]

    func uploaded(_ file: JSON) { files[file["blob"].string] = file }
    func isWaiting(_ key: String) -> Bool { timers[key] != nil }

    /// The person changed a draft here.
    func changed(_ key: String, _ content: Content) {
        timers[key]?.cancel()
        guard !unsupported else { return }
        timers[key] = Task { [weak self] in
            // Sent or cleared: at once, so it doesn't come back on another device.
            if !content.isEmpty { try? await Task.sleep(for: Self.typing) }
            guard !Task.isCancelled else { return }
            await self?.push(key, content)
        }
    }

    private func push(_ key: String, _ content: Content) async {
        timers[key] = nil
        do {
            _ = try await call("drafts.save", ["key": .string(key), "text": .string(content.text), "attachments": .array(content.attachments.compactMap(wire)), "origin": .string(origin)])
            if timers[key] == nil { pushed(key) }
        } catch { if Self.isUnknown(error) { unsupported = true } }
    }

    /// Connected (again): what changed elsewhere meanwhile, and what never got there from here.
    func start() async {
        unsupported = false
        let list: [JSON]
        do { list = try await call("drafts.list", [:]).array } catch { if Self.isUnknown(error) { unsupported = true }; return }
        let there = Set(list.map { $0["key"].string })
        for (key, record) in stored() {
            if record.dirty { changed(key, record.content) }
            // It was sent or cleared on another device.
            else if !there.contains(key), !record.content.isEmpty { show(key, Content()) }
        }
        for draft in list { apply(draft) }
    }

    func received(_ draft: JSON) { if draft["origin"].string != origin { apply(draft) } }

    private func apply(_ draft: JSON) {
        let key = draft["key"].string
        // What is being typed here is the newer one, and is about to be sent there.
        guard timers[key] == nil else { return }
        show(key, Content(text: draft["text"].string, attachments: draft["attachments"].array.map { item in
            files[item["file"]["blob"].string] = item["file"]
            return .object(["type": .string(item["mime"].string.hasPrefix("image/") ? "image" : "document"), "blob": item["file"]["blob"], "mime": item["mime"], "name": item["name"]])
        }))
    }

    /// An attached file as the other apps keep it in a draft; a quoted passage stays on the device it was picked on.
    private func wire(_ part: JSON) -> JSON? {
        guard ["image", "document"].contains(part["type"].string) else { return nil }
        let blob = part["blob"].string, name = part["name"].string.isEmpty ? "File" : part["name"].string
        let file = files[blob] ?? .object(["id": .string(blob), "name": .string(name), "mime": part["mime"], "size": .number(0), "blob": .string(blob), "kind": .string("upload"), "tokens": .null, "createdAt": .number(0)])
        return .object(["key": .string(String(blob.prefix(100))), "name": .string(name), "mime": part["mime"], "size": file["size"], "file": file])
    }

    static func isUnknown(_ error: Error) -> Bool {
        guard case MobileError.rpc(let code, let app, _, _) = error else { return false }
        return code == -32601 || app == "unsupported"
    }
}

extension DraftSync.Content {
    /// As it is kept on this device; nil when nothing was.
    init?(record: JSON) {
        guard record != .null else { return nil }
        self.init(text: record["text"].string, attachments: record["attachments"].array)
    }
    var record: JSON { .object(["text": .string(text), "attachments": .array(attachments)]) }

    /// Nothing that could be sent.
    var isBlank: Bool { attachments.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    /// As a message carries it.
    var parts: [JSON] { attachments + (text.isEmpty ? [] : [.text(text)]) }

    /// What a message leaves in the box when it goes: everything that was added since. Words changed in the middle meanwhile
    /// are the person's again, and stay whole.
    func without(_ sent: Self) -> Self {
        var rest = self
        if !sent.text.isEmpty, text.hasPrefix(sent.text) { rest.text = String(text.dropFirst(sent.text.count).drop(while: \.isWhitespace)) }
        for file in sent.attachments { if let at = rest.attachments.firstIndex(of: file) { rest.attachments.remove(at: at) } }
        return rest
    }
    /// Both, the earlier one first.
    func joined(after earlier: Self) -> Self {
        Self(text: [earlier.text, text].filter { !$0.isEmpty }.joined(separator: "\n"), attachments: earlier.attachments + attachments)
    }
    /// A message back in the box: its words, its files and the passages it quotes.
    static func of(parts: [JSON]) -> Self {
        Self(text: parts.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n"),
             attachments: parts.filter { ["image", "document"].contains($0["type"].string) || ($0["type"].string == "context" && $0["notice"]["kind"].string == "quote") })
    }
}
