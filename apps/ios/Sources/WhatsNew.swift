import SwiftUI

// What's new in the iPhone and iPad app: its highlights by version (edit `WhatsNew.versions`), and the rule for showing them.
// Only things of this app belong here; what is new on the server is in the full changelog.

struct WhatsNewItem: Identifiable, Equatable { let symbol: String; let title: String; let body: String; var id: String { title } }
struct WhatsNewVersion: Identifiable, Equatable {
    let version: String
    let intro: String
    let highlights: [WhatsNewItem]
    let also: [String]
    var id: String { version }
}

enum WhatsNew {
    /// Newest first. A version without an entry updates silently.
    static let versions: [WhatsNewVersion] = [
        WhatsNewVersion(version: "1.1", intro: "Atelier on iPhone and iPad now reaches you when it is closed, and does much more of what the desktop app does.", highlights: [
            WhatsNewItem(symbol: "bell.badge", title: "Notifications with the app closed", body: "When a reply is done, or Atelier needs you. Allow or deny a permission right from the notification. What it says is encrypted: only this device can read it."),
            WhatsNewItem(symbol: "square.grid.2x2", title: "Widgets you ask for", body: "Say what you want to see, and Atelier makes a widget for your Home Screen or lock screen. Its buttons work right there, and you can try and change it in the chat."),
            WhatsNewItem(symbol: "lock.iphone", title: "Progress on the lock screen", body: "Leave the app while a reply is running and watch it from the lock screen."),
            WhatsNewItem(symbol: "square.and.arrow.up", title: "Share from any app", body: "Send text, links, pictures and files to Atelier from the share menu."),
            WhatsNewItem(symbol: "rectangle.on.rectangle.angled", title: "Replies that show things", body: "Maps, weather, quizzes, timers, recipes and more are drawn as cards in the conversation."),
            WhatsNewItem(symbol: "calendar.badge.clock", title: "Scheduled", body: "Reminders and regular work you asked for, in one list. This device rings for reminders and timers by itself."),
            WhatsNewItem(symbol: "arrow.down.to.line", title: "Pick up where you left off", body: "A chat opens where you last read, with a New line above what came since. A message you started on another device is waiting in the box."),
        ], also: [
            "The app opens on a new chat, ready for a question.",
            "Tap a suggested reply to send it, or swipe it down to put it away.",
            "Scrolling stays smooth while a reply is being written.",
            "Find in this chat searches the open conversation.",
            "Put a chat away until later: it waits under Coming back.",
            "Saved prompts: keep a message and get it back with / in any message box.",
            "Dots on the Chat and Code tabs show what works, what waits for you and what is done.",
            "Replies use the chat font you chose, OpenDyslexic included.",
            "Search in Settings finds every setting.",
            "Show a QR code to sign in another phone or iPad.",
        ]),
    ]

    static let seenKey = "whatsNewSeen"
    static let changelog = URL(string: "https://github.com/TheOriUHD/atelier/blob/main/CHANGELOG.md")!

    /// The versions to show after an update, newest first: none on a first install, and none a second time.
    /// `seen` is the version whose news was last dealt with; the app wrote none before 1.1, so with a sign-in from before,
    /// a missing one means an update from 1.0.
    static func unseen(seen: String?, current: String, usedBefore: Bool, versions: [WhatsNewVersion] = versions) -> [WhatsNewVersion] {
        guard seen != nil || usedBefore else { return [] }
        let since = seen ?? "1.0"
        return versions.filter { AdminVersion.compare($0.version, since) > 0 && AdminVersion.compare($0.version, current) <= 0 }
    }
}

/// Decided once, as the app starts and before it writes anything of its own: later a fresh install looks like a used one.
@MainActor @Observable final class WhatsNewState {
    static let shared = WhatsNewState()
    private(set) var pending: [WhatsNewVersion] = []
    @ObservationIgnored private var looked = false

    func launched(defaults: UserDefaults = .standard, current: String = PersonalApp.version) {
        guard !looked else { return }
        looked = true
        let usedBefore = ["server", "userID", "installID"].contains { !(defaults.string(forKey: $0) ?? "").isEmpty }
        pending = WhatsNew.unseen(seen: defaults.string(forKey: WhatsNew.seenKey), current: current, usedBefore: usedBefore)
        #if DEBUG
        if Launch.value("--demo") != nil { pending = Launch.value("--state") == "news" ? WhatsNew.versions : []; return }
        #endif
        if pending.isEmpty { defaults.set(current, forKey: WhatsNew.seenKey) }
    }
    func shown(defaults: UserDefaults = .standard, current: String = PersonalApp.version) {
        pending = []
        #if DEBUG
        if Launch.value("--demo") != nil { return }
        #endif
        defaults.set(current, forKey: WhatsNew.seenKey)
    }
}

/// The page itself: the newest version first, then the ones that were skipped.
struct WhatsNewPage: View {
    let versions: [WhatsNewVersion]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                ForEach(Array(versions.enumerated()), id: \.element.id) { index, version in
                    if index == 1 { Text("Also new since your last update").font(.footnote).foregroundStyle(Theme.inkMuted) }
                    notes(version, first: index == 0)
                }
                Link(destination: WhatsNew.changelog) { Label("Full changelog", systemImage: "arrow.up.right").font(.subheadline.weight(.medium)) }.foregroundStyle(Theme.clay)
            }
            .frame(maxWidth: 560, alignment: .leading).padding(.horizontal, 24).padding(.vertical, 20).frame(maxWidth: .infinity)
        }
        .background(Theme.sunken)
    }

    private func notes(_ version: WhatsNewVersion, first: Bool) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Text(first ? "What's new in Atelier" : "Atelier").font(.system(first ? .title2 : .headline, weight: .semibold)).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
                    StatusBadge(text: version.version)
                }
                Text(version.intro).font(.subheadline).foregroundStyle(Theme.inkSecondary)
            }
            ForEach(version.highlights) { item in
                HStack(alignment: .top, spacing: 14) {
                    IconTile(symbol: item.symbol, size: 36)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(item.title).font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
                        Text(item.body).font(.subheadline).foregroundStyle(Theme.inkSecondary)
                    }
                }.accessibilityElement(children: .combine)
            }
            if !version.also.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Also in this version").font(.footnote).foregroundStyle(Theme.inkMuted)
                    ForEach(version.also, id: \.self) { line in
                        HStack(alignment: .firstTextBaseline, spacing: 10) { Text("•").foregroundStyle(Theme.inkMuted).accessibilityHidden(true); Text(line).foregroundStyle(Theme.inkSecondary) }.font(.subheadline)
                    }
                }
            }
        }.fixedSize(horizontal: false, vertical: true)
    }
}

/// Shows the news once, the first time an updated app is signed in and in front. A launch into a chat from a notification
/// keeps it for the next one.
private struct WhatsNewOnUpdate: ViewModifier {
    let store: AppStore
    @State private var sheet: Shown?
    private struct Shown: Identifiable { let id = "news"; let versions: [WhatsNewVersion] }

    func body(content: Content) -> some View {
        content
            .task(id: store.signedIn) {
                guard store.signedIn, !WhatsNewState.shared.pending.isEmpty else { return }
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, store.wanted == nil, store.selected == nil || Launch.value("--demo") != nil else { return }
                sheet = Shown(versions: WhatsNewState.shared.pending)
                WhatsNewState.shared.shown()
            }
            .sheet(item: $sheet) { shown in
                WhatsNewPage(versions: shown.versions)
                    .safeAreaInset(edge: .bottom) {
                        Button("Got it") { sheet = nil }.buttonStyle(ClayButtonStyle()).frame(maxWidth: 560).padding(.horizontal, 24).padding(.vertical, 12).frame(maxWidth: .infinity).background(Theme.sunken)
                    }
                    .tint(Theme.clay)
            }
    }
}
extension View { func whatsNewOnUpdate(_ store: AppStore) -> some View { modifier(WhatsNewOnUpdate(store: store)) } }
