import SwiftUI
import UserNotifications

/// Notifications this phone makes itself, also without a network: a reminder's time and words are known beforehand, and so is
/// a timer's end. What only the server knows comes through `Push`.
@MainActor enum PhoneNotices {
    private static var center: UNUserNotificationCenter { .current() }
    static func allowed() async -> Bool { [.authorized, .provisional, .ephemeral].contains(await center.notificationSettings().authorizationStatus) }
    static func undecided() async -> Bool { await center.notificationSettings().authorizationStatus == .notDetermined }
    static func ask() async -> Bool { (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false }
    /// How many chats need the person, on the app's icon (iOS shows it once notifications are allowed).
    static func badge(_ count: Int) { Task { try? await center.setBadgeCount(count) } }

    static func ring(id: String, title: String, in seconds: TimeInterval) {
        guard seconds >= 1 else { return }
        Task {
            if await undecided() { _ = await ask() }
            let content = UNMutableNotificationContent()
            content.title = title; content.body = "Time’s up."; content.sound = .default; content.interruptionLevel = .timeSensitive
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)))
        }
    }
    static func cancel(_ id: String) { center.removePendingNotificationRequests(withIdentifiers: [id]) }

    /// The coming reminders, each at its next time. Everything of before is replaced, so one changed elsewhere doesn't ring.
    static func reminders(_ items: [JSON], now: Date = .now) async {
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("reminder:") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        guard await allowed() else { return }
        for item in upcoming(items, now: now) {
            let content = UNMutableNotificationContent()
            content.title = item["title"].string
            if item["prompt"].string != item["title"].string { content.body = item["prompt"].string }
            content.sound = .default
            if let session = item["sessionId"].stringOrNil { content.userInfo = ["sessionId": session]; content.threadIdentifier = session }
            let left = item["nextAt"].double / 1000 - now.timeIntervalSince1970
            try? await center.add(UNNotificationRequest(identifier: PhoneNotice.local(reminder: item["id"].string), content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: left, repeats: false)))
        }
    }
    /// iOS keeps 64 pending ones for an app; timers need some.
    static func upcoming(_ items: [JSON], now: Date) -> [JSON] {
        Array(items.filter { $0["kind"].string == "reminder" && $0["status"].string == "active" && $0["notify"].bool && $0["nextAt"].double / 1000 > now.timeIntervalSince1970 + 1 }
            .sorted { $0["nextAt"].double < $1["nextAt"].double }.prefix(50))
    }
}

/// The person's reminders, tasks and watches.
@MainActor @Observable final class ScheduledHub {
    static let shared = ScheduledHub()
    /// Nil until they were read, and for good on a server that has no scheduled work yet.
    private(set) var items: [JSON]?
    /// Why they could not be read, for the page.
    private(set) var failure: String?
    var coming: [JSON] { (items ?? []).filter { $0["status"].string != "done" } }
    var done: [JSON] { (items ?? []).filter { $0["status"].string == "done" } }

    func load(_ store: AppStore) async {
        guard store.connected else { return }
        do {
            let list = try await store.rpc.call("scheduled.list").array
            items = list
            failure = nil
            await PhoneNotices.reminders(list)
        } catch is CancellationError { return } catch { failure = ChatError.text(error) }
    }
    func preview(_ list: [JSON]) { items = list }
    func clear() { items = nil; failure = nil; Task { await PhoneNotices.reminders([]) } }

    static func id(in result: String) -> String? { result.firstMatch(of: /^Scheduled: (\S+) ·/).map { String($0.1) } }
    static func when(_ item: JSON) -> String { ScheduledText.when(item["when"]) }
}

/// How scheduled work reads (packages/ui/src/features/scheduled/scheduled.ts and scheduled-row.tsx).
enum ScheduledText {
    private static let english = Locale(identifier: "en_US")
    static let shortDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    static let longDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    /// "2026-12-24" and "07:30" on this device's clock.
    static func date(_ day: String?, _ time: String, calendar: Calendar = .current) -> Date? {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let clock = time.split(separator: ":").compactMap { Int($0) }
        guard clock.count == 2 else { return nil }
        let parts = (day ?? "2026-01-01").split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: clock[0], minute: clock[1]))
    }
    /// A time as the phone writes times: "7:00 AM" or "07:00".
    private static func clock(_ date: Date) -> String { date.formatted(date: .omitted, time: .shortened) }
    private static func clock(_ time: String) -> String { date(nil, time).map(clock) ?? time }

    static func when(_ when: JSON) -> String {
        let time = clock(when["time"].string)
        switch when["type"].string {
        case "once":
            guard let day = date(when["date"].string, "12:00") else { return "Once" }
            return "\(day.formatted(Date.FormatStyle(locale: english).weekday(.abbreviated).month(.abbreviated).day())) at \(time)"
        case "weekly":
            let days = when["days"].array.map(\.int).filter { (1...7).contains($0) }.sorted()
            let said = days.count == 7 ? "Every day" : days == [1, 2, 3, 4, 5] ? "Weekdays" : days.count == 1 ? "Every \(longDays[days[0] - 1])" : days.map { shortDays[$0 - 1] }.joined(separator: ", ")
            return "\(said) at \(time)"
        case "monthly": return "Monthly on day \(when["day"].int) at \(time)"
        case "interval":
            let minutes = when["minutes"].int
            return minutes % 60 != 0 ? "Every \(minutes) minutes" : minutes == 60 ? "Every hour" : "Every \(minutes / 60) hours"
        default: return ""
        }
    }

    /// "in 5 min", "today 7:00 AM", "tomorrow 7:00 AM", "Mon 7:00 AM", "Jan 4, 7:00 AM".
    static func moment(_ at: Double, now: Date = .now, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: at / 1000), left = date.timeIntervalSince(now), minutes = Int((abs(left) / 60).rounded())
        if minutes < 60 { return left > 0 ? (minutes > 0 ? "in \(minutes) min" : "in a moment") : minutes > 0 ? "\(minutes) min ago" : "just now" }
        let time = clock(date), days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        switch days {
        case 0: return "today \(time)"
        case 1: return "tomorrow \(time)"
        case -1: return "yesterday \(time)"
        case 2..<7: return "\(date.formatted(Date.FormatStyle(locale: english).weekday(.abbreviated))) \(time)"
        default: return "\(date.formatted(Date.FormatStyle(locale: english).month(.abbreviated).day())), \(time)"
        }
    }

    /// What is next for it, or how it ended.
    static func state(_ item: JSON, now: Date = .now) -> String {
        if item["lastResult"].string == "running" { return "Running now" }
        switch item["status"].string {
        case "paused": return "Paused"
        case "done":
            if item["lastResult"].string == "failed" { return "Failed" }
            let at = item["lastAt"].double
            return at > 0 ? "Done \(moment(min(at, now.timeIntervalSince1970 * 1000), now: now))" : "Done"
        default: return item["nextAt"].double > 0 ? "Next \(moment(item["nextAt"].double, now: now))" : ""
        }
    }

    static func failure(_ item: JSON) -> String? { item["lastResult"].string == "failed" ? item["lastError"].stringOrNil.flatMap { $0.isEmpty ? nil : $0 } : nil }

    /// How a value that is a number went, oldest to newest, in a box of 60 by 20; nil for words, or before there are three.
    static func trend(_ values: [String]) -> [CGPoint]? {
        let numbers = values.compactMap { value -> Double? in
            guard let match = value.trimmingCharacters(in: .whitespacesAndNewlines).wholeMatch(of: /\D{0,3}(\d[\d.,\s]*)\D{0,6}/) else { return nil }
            let digits = String(match.1).filter { !$0.isWhitespace }
            // "1.299,00" and "1,299.00": the last mark is the decimal one when one or two digits follow it.
            let cents = digits.firstMatch(of: /[.,](\d{1,2})$/).map { String($0.1) }
            let whole = (cents.map { digits.dropLast($0.count + 1) } ?? digits[...]).filter(\.isNumber)
            return Double(whole + (cents.map { ".\($0)" } ?? ""))
        }
        guard values.count >= 3, numbers.count == values.count, let low = numbers.min(), let high = numbers.max() else { return nil }
        return numbers.enumerated().map { index, n in
            CGPoint(x: Double(index) / Double(numbers.count - 1) * 60, y: high == low ? 10 : 18 - (n - low) / (high - low) * 16)
        }
    }
}

/// What the assistant just scheduled, where it says so: live, and changeable there.
struct ScheduledCardView: View {
    let store: AppStore
    let step: ToolStep
    let running: Bool
    @State private var hub = ScheduledHub.shared
    @State private var offer = false
    private var item: JSON? { ScheduledHub.id(in: step.resultText).flatMap { id in hub.items?.first { $0["id"].string == id } } }

    var body: some View {
        // Not a Group: with nothing in it yet, its task would never run.
        VStack(alignment: .leading, spacing: 0) {
            if let item {
                VStack(alignment: .leading, spacing: 10) {
                    ScheduledRow(store: store, item: item, card: true) { id in Task { await ChatNav.open(store, id) } }
                    if offer, item["kind"].string == "reminder", item["status"].string == "active" {
                        Button("Remind me on this device too", systemImage: "bell.badge") { Task { _ = await PhoneNotices.ask(); offer = false; await hub.load(store) } }.font(.footnote.weight(.medium)).buttonStyle(QuietButtonStyle())
                    }
                }
                .padding(12).card(radius: 16)
            }
            else if step.finished, hub.items != nil { Text("“\(step.call["input"]["title"].string.isEmpty ? "This" : step.call["input"]["title"].string)” is no longer scheduled.").font(.footnote).foregroundStyle(Theme.inkMuted) }
            else if running, !step.finished { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Scheduling").font(.footnote).foregroundStyle(Theme.inkMuted) } }
        }
        .task(id: step.finished) { if step.finished, item == nil { await hub.load(store) }; offer = await PhoneNotices.undecided() }
    }
}

/// One scheduled item with what can be done to it: a row of the Scheduled page, and the card in the chat that made it.
struct ScheduledRow: View {
    let store: AppStore
    let item: JSON
    var card = false
    let open: (String) -> Void
    @State private var editing = false
    private var title: String { item["title"].string }
    private var kind: String { item["kind"].string }
    /// The chat its results go to; a reminder's card already stands in it.
    private var session: String? { card && (kind == "reminder" || item["sessionId"].string == store.selected) ? nil : item["sessionId"].stringOrNil }

    var body: some View {
        let live = item["live"]
        // "in 5 min" moves on by itself.
        TimelineView(.periodic(from: .now, by: 30)) { context in
            HStack(alignment: .center, spacing: 12) {
                IconTile(symbol: Self.symbol(kind), size: 36)
                content(live, now: context.date).opacity(item["status"].string == "active" ? 1 : 0.7)
                if live != .null { value(live) }
                Menu { ScheduledActions(store: store, item: item, session: session, edit: { editing = true }, open: open) } label: {
                    Image(systemName: "ellipsis").foregroundStyle(Theme.inkMuted).frame(width: 36, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).pointer(.rect(cornerRadius: 10)).called("Options for \(title)")
            }
        }
        // In a chat its card leaves the menu to the reply around it.
        .contextMenu { if !card { ScheduledActions(store: store, item: item, session: session, edit: { editing = true }, open: open) } }
        .sheet(isPresented: $editing) { ScheduledEditor(store: store, item: item) }
    }

    static func symbol(_ kind: String) -> String { kind == "reminder" ? "bell" : kind == "watch" ? "eye" : "calendar.badge.clock" }

    @ViewBuilder private func content(_ live: JSON, now: Date) -> some View {
        let words = VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(2)
            if !live["note"].string.isEmpty { Text(live["note"].string).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(2) }
            Text([ScheduledHub.when(item), ScheduledText.state(item, now: now)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.inkMuted)
            if let failure = ScheduledText.failure(item) { Text(failure).font(.footnote).foregroundStyle(Theme.danger).lineLimit(3) }
        }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
        if let session { Button { open(session) } label: { words.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityHint("Opens its chat") } else { words.accessibilityElement(children: .combine) }
    }

    private func value(_ live: JSON) -> some View {
        let long = live["value"].string.count > 9
        return VStack(alignment: .trailing, spacing: 4) {
            Text(live["value"].string).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.ink).lineLimit(long ? 2 : 1).multilineTextAlignment(.trailing).minimumScaleFactor(0.6)
            if let points = ScheduledText.trend(live["history"].array.map { $0["value"].string }) {
                Path { $0.addLines(points) }.stroke(Theme.inkMuted, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)).frame(width: 60, height: 20).accessibilityHidden(true)
            }
        }.frame(width: long ? 110 : nil, alignment: .trailing).fixedSize(horizontal: true, vertical: false)
    }
}

struct ScheduledActions: View {
    let store: AppStore
    let item: JSON
    let session: String?
    let edit: () -> Void
    let open: (String) -> Void

    var body: some View {
        let id = item["id"].string, paused = item["status"].string == "paused"
        if let session { Button("Open chat", systemImage: "bubble.left") { open(session) } }
        if item["kind"].string != "reminder" { Button("Run now", systemImage: "bolt") { Self.act(store, "scheduled.run", ["id": .string(id)]) }.disabled(item["lastResult"].string == "running") }
        Button("Edit", systemImage: "pencil", action: edit)
        if item["status"].string != "done" { Button(paused ? "Resume" : "Pause", systemImage: paused ? "play" : "pause") { Self.act(store, "scheduled.update", ["id": .string(id), "patch": .object([:]), "paused": .bool(!paused)]) } }
        Divider()
        Button("Delete", systemImage: "trash", role: .destructive) { Self.remove(store, item) }
    }

    static func remove(_ store: AppStore, _ item: JSON) {
        Notices.ask("Delete “\(item["title"].string)”?", "It doesn't run any more. The chats it made stay.", action: "Delete") { act(store, "scheduled.remove", ["id": item["id"]]) }
    }

    static func act(_ store: AppStore, _ method: String, _ input: [String: JSON]) {
        Task { do { _ = try await store.rpc.call(method, input); await ScheduledHub.shared.load(store) } catch { store.error = ChatError.text(error) } }
    }
}
