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
    private(set) var items: [JSON]?
    func load(_ store: AppStore) async {
        guard store.connected, let list = try? await store.rpc.call("scheduled.list") else { return }
        items = list.array
        await PhoneNotices.reminders(list.array)
    }
    func preview(_ list: [JSON]) { items = list }
    func clear() { items = nil; Task { await PhoneNotices.reminders([]) } }

    static func id(in result: String) -> String? { result.firstMatch(of: /^Scheduled: (\S+) ·/).map { String($0.1) } }
    static func when(_ item: JSON) -> String {
        let when = item["when"], time = when["time"].string
        switch when["type"].string {
        case "once": return "Once"
        case "weekly":
            let days = when["days"].array.map(\.int).sorted(), names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
            return (days.count == 7 ? "Every day" : days == [1, 2, 3, 4, 5] ? "Weekdays" : days.compactMap { names.indices.contains($0 - 1) ? names[$0 - 1] : nil }.joined(separator: ", ")) + " at \(time)"
        case "monthly": return "Monthly on day \(when["day"].int) at \(time)"
        default:
            let minutes = when["minutes"].int
            return minutes % 60 == 0 ? (minutes == 60 ? "Every hour" : "Every \(minutes / 60) hours") : "Every \(minutes) minutes"
        }
    }
}

struct ScheduledCardView: View {
    let store: AppStore
    let step: ToolStep
    let running: Bool
    @State private var hub = ScheduledHub.shared
    @State private var offer = false
    private var item: JSON? { ScheduledHub.id(in: step.resultText).flatMap { id in hub.items?.first { $0["id"].string == id } } }

    var body: some View {
        Group {
            if let item { row(item) }
            else if step.finished, hub.items != nil { Text("“\(step.call["input"]["title"].string)” is no longer scheduled.").font(.footnote).foregroundStyle(Theme.inkMuted) }
            else if running || step.finished { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Scheduling").font(.footnote).foregroundStyle(Theme.inkMuted) } }
        }
        .task(id: step.finished) { if step.finished, item == nil { await hub.load(store) }; offer = await PhoneNotices.undecided() }
    }

    private func row(_ item: JSON) -> some View {
        let id = item["id"].string, paused = item["status"].string == "paused", live = item["live"]
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Image(systemName: item["kind"].string == "reminder" ? "bell" : item["kind"].string == "watch" ? "eye" : "clock.arrow.circlepath").foregroundStyle(Theme.clay).frame(width: 36, height: 36).background(Theme.fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous)).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item["title"].string).font(.subheadline.weight(.semibold)).lineLimit(2)
                    if !live["note"].string.isEmpty { Text(live["note"].string).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(2) }
                    Text(item["status"].string == "done" ? "Done" : paused ? "Paused" : next(item)).font(.footnote).foregroundStyle(Theme.inkMuted)
                }
                Spacer(minLength: 4)
                if live != .null { Text(live["value"].string).font(.title3.weight(.semibold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6) }
                Menu {
                    if item["kind"].string != "reminder" { Button("Run now", systemImage: "play") { act("scheduled.run", ["id": .string(id)]) } }
                    if item["status"].string != "done" { Button(paused ? "Resume" : "Pause", systemImage: paused ? "play.circle" : "pause.circle") { act("scheduled.update", ["id": .string(id), "patch": .object([:]), "paused": .bool(!paused)]) } }
                    Button("Delete", systemImage: "trash", role: .destructive) { act("scheduled.remove", ["id": .string(id)]) }
                } label: { Image(systemName: "ellipsis").foregroundStyle(Theme.inkMuted).frame(width: 36, height: 36) }.accessibilityLabel("Options for \(item["title"].string)")
            }
            if offer, item["kind"].string == "reminder", item["status"].string == "active" {
                Button("Remind me on this device too", systemImage: "bell.badge") { Task { _ = await PhoneNotices.ask(); offer = false; await hub.load(store) } }.font(.footnote.weight(.medium)).buttonStyle(QuietButtonStyle())
            }
        }
        .padding(12).card(radius: 16)
    }
    private func next(_ item: JSON) -> String {
        let at = Date(timeIntervalSince1970: item["nextAt"].double / 1000)
        let when = item["when"]["type"].string == "once" ? "" : ScheduledHub.when(item) + " · "
        return item["nextAt"].double > 0 ? "\(when)Next \(at.formatted(Date.FormatStyle(locale: Locale(identifier: "en_US")).weekday(.abbreviated).month(.abbreviated).day().hour().minute()))" : when
    }
    private func act(_ method: String, _ input: [String: JSON]) {
        Task { if await store.attempt({ _ = try await store.rpc.call(method, input) }) { await hub.load(store) } }
    }
}
