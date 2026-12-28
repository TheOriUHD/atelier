import ActivityKit
import CryptoKit
import SwiftUI
import UserNotifications

/// Notifications from the server with the app closed: this phone tells the server where Apple reaches it and what to seal
/// them with, answers a permission from the notification, and opens the chat one is about.
@MainActor final class Push: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Push()
    weak var store: AppStore? { didSet { if let early { store?.wanted = early; self.early = nil } } }
    /// The conversation in front of the person: it needs no banner about itself.
    var watching: String?
    private var token: String?
    private var toldServer = ""

    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories([
            UNNotificationCategory(identifier: PhoneNotice.permissionCategory, actions: [
                // Whoever holds a locked phone decides nothing.
                UNNotificationAction(identifier: "allow", title: "Allow", options: [.authenticationRequired]),
                UNNotificationAction(identifier: "deny", title: "Deny", options: [.authenticationRequired, .destructive]),
            ], intentIdentifiers: []),
        ])
    }

    /// Connected, or just allowed: Apple says where this phone is, and the server is told.
    func refresh() async {
        guard let store, store.connected, await PhoneNotices.allowed() else { return }
        if token != nil { await tellServer() }
        UIApplication.shared.registerForRemoteNotifications()
    }

    func registered(_ data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
        Task { await tellServer() }
    }

    private func tellServer() async {
        guard let token, let store, store.connected, let key = PhoneKey.make() else { return }
        let now = "\(store.address) \(store.authStatus["user"]["id"].string) \(token) \(key.hashValue)"
        guard now != toldServer else { return }
        // An older server doesn't know the call, and nothing is said about it.
        if (try? await store.rpc.call("phones.register", ["token": .string(token), "key": .string(key.base64EncodedString()), "sandbox": .bool(Self.sandbox)])) != nil { toldServer = now }
    }

    /// The server forgets the phone together with the sign-in: the next one tells it again.
    func signInEnded() { toldServer = "" }

    /// Signed out here: the server that was left stops sending, and what still comes can't be opened.
    func leave(server: String, credential: String?) {
        PhoneKey.forget()
        toldServer = ""
        guard let token, let credential, let url = try? serverURL(server) else { return }
        Task {
            let rpc = Connection()
            rpc.connect(url, token: credential)
            _ = try? await rpc.call("phones.unregister", ["token": .string(token)], timeout: 10)
            rpc.close()
        }
    }

    /// Copies signed for development are reached through Apple's other service. The App Store's have no profile inside.
    static let sandbox: Bool = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"), let data = try? Data(contentsOf: url) else { return false }
        return isSandbox(profile: data)
    }()
    nonisolated static func isSandbox(profile: Data) -> Bool {
        String(decoding: profile, as: UTF8.self).firstMatch(of: /<key>aps-environment<\/key>\s*<string>development<\/string>/) != nil
    }

    // MARK: what comes

    /// It was seen on another device: its notifications go, and the number on the icon is right again.
    func cleared(_ info: [AnyHashable: Any]) async {
        guard let thread = info["clear"] as? String else { return }
        let center = UNUserNotificationCenter.current()
        let old = await center.deliveredNotifications().filter { $0.request.content.threadIdentifier == thread }.map(\.request.identifier)
        center.removeDeliveredNotifications(withIdentifiers: old)
        if let badge = info["badge"] as? Int { try? await center.setBadgeCount(badge) }
    }

    // iOS wants these answered on the main thread, and hands over things that may not cross to it.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let request = notification.request, id = request.identifier, pushed = request.trigger is UNPushNotificationTrigger, session = request.content.userInfo["sessionId"] as? String
        nonisolated(unsafe) let done = completionHandler
        Task { @MainActor in done(Self.shown(id: id, pushed: pushed, session: session, watching: watching)) }
    }
    /// With the app open: not about the chat in front of the person, nor for a timer, whose card says it itself.
    nonisolated static func shown(id: String, pushed: Bool, session: String?, watching: String?) -> UNNotificationPresentationOptions {
        if let session, session == watching { return [] }
        return pushed || id.hasPrefix(PhoneNotice.local(reminder: "")) ? [.banner, .list, .sound] : []
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo, action = response.actionIdentifier
        // One that couldn't be opened (`NotificationService`) still says which chat it belongs to.
        let session = Self.chat(info, thread: response.notification.request.content.threadIdentifier), permission = info["permission"] as? String
        nonisolated(unsafe) let done = completionHandler
        Task { @MainActor in
            if let session { await chosen(action, session: session, permission: permission) }
            done()
        }
    }
    nonisolated static func chat(_ info: [AnyHashable: Any], thread: String) -> String? { [info["sessionId"] as? String ?? "", info["aps"] == nil ? "" : thread].first { !$0.isEmpty } }
    private func chosen(_ action: String, session: String, permission: String?) async {
        if action == UNNotificationDefaultActionIdentifier {
            // Tapped before the app was there: it opens once connected.
            if let store { store.wanted = session } else { early = session }
        } else if ["allow", "deny"].contains(action), let permission { await answer(session: session, permission: permission, allow: action == "allow") }
    }
    private var early: String?

    /// Its own connection: the app may have been started for this alone, and has a few seconds.
    private func answer(session: String, permission: String, allow: Bool) async {
        let rpc = Connection()
        defer { rpc.close() }
        do {
            guard let sign = CredentialStore.current() else { throw MobileError.message("Sign in again.") }
            rpc.connect(try serverURL(sign.server), token: sign.token)
            _ = try await rpc.call("chat.respond", Self.answer(session: session, permission: permission, allow: allow), timeout: 20)
        } catch {
            let content = UNMutableNotificationContent()
            content.title = (error as? MobileError)?.appCode == "not_waiting" ? "It was answered already" : "Your answer didn't arrive"
            content.body = "Open the chat to see how it stands."
            content.userInfo = ["sessionId": session]
            content.threadIdentifier = session
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }
    nonisolated static func answer(session: String, permission: String, allow: Bool) -> [String: JSON] {
        ["sessionId": .string(session), "interactionId": .string(permission), "answer": .object(["behavior": .string(allow ? "allow" : "deny")])]
    }
}

/// A chat that still works when the person leaves the app shows its progress on the lock screen until they are back.
@MainActor enum LiveTasks {
    static var wanted: Bool {
        get { UserDefaults.standard.object(forKey: "liveTasks") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "liveTasks") }
    }

    /// How the open conversation stands, when it is at work long enough to be worth it.
    static func state(_ transcript: Transcript, now: Date = .now) -> (task: LiveTask, state: LiveTask.ContentState)? {
        let snapshot = transcript.snapshot, session = snapshot["session"], started = snapshot["runStartedAt"].double / 1000
        guard ["running", "waiting"].contains(transcript.status), session["temporary"] == .null, started > 0, now.timeIntervalSince1970 - started >= 3 else { return nil }
        let todos = snapshot["todos"].array
        // A chat that was just started has no title yet, and what the card is called can't change: what was asked says it.
        let asked = transcript.messages.first { $0["role"].string == "user" }?["parts"].array.first { $0["type"].string == "text" }?["text"].string ?? ""
        let title = [session["title"].string, String(asked.prefix(80)).replacingOccurrences(of: "\n", with: " ")].first { !$0.isEmpty } ?? "New chat"
        return (LiveTask(session: session["id"].string, title: title, started: Date(timeIntervalSince1970: started)),
                .init(phase: transcript.status == "waiting" ? "waiting" : "working", done: todos.count { $0["status"].string == "completed" }, total: todos.count, doing: nil))
    }

    static func leaving(_ store: AppStore) {
        guard wanted, store.connected, ActivityAuthorizationInfo().areActivitiesEnabled, Activity<LiveTask>.activities.isEmpty, let (task, state) = state(store.transcript) else { return }
        // Until the server says it goes on, this holds for a minute only.
        guard let activity = try? Activity.request(attributes: task, content: .init(state: state, staleDate: .now.addingTimeInterval(60)), pushType: .token).id else { return }
        // The app stops a moment after it is left; the server has to hear of this first.
        var pause = UIBackgroundTaskIdentifier.invalid
        let end = { if pause != .invalid { UIApplication.shared.endBackgroundTask(pause); pause = .invalid } }
        let telling = Task {
            var following = false
            if let token = await token(of: activity) {
                let shown: JSON = .object(["phase": .string(state.phase), "done": .number(Double(state.done)), "total": .number(Double(state.total)), "doing": .null])
                following = (try? await store.rpc.call("phones.follow", follow(task.session, token: token, key: PhoneKey.make(), state: shown), timeout: 15))?["following"].bool ?? false
            }
            // Nobody would tell it how things go on: better none than one that stands still.
            if !following { await remove(activity) }
            end()
        }
        pause = UIApplication.shared.beginBackgroundTask { telling.cancel(); end() }
    }

    /// With the key, the server also says in words what it is doing. An older one passes over it.
    static func follow(_ session: String, token: String, key: Data?, state: JSON) -> [String: JSON] {
        var call: [String: JSON] = ["conversation": .string(session), "token": .string(token), "sandbox": .bool(Push.sandbox), "state": state]
        if let key { call["key"] = .string(key.base64EncodedString()) }
        return call
    }

    static func back() {
        #if DEBUG
        if demo() { return }
        #endif
        Task { await remove(nil) }
    }

    #if DEBUG
    /// `-liveTaskDemo`: one as a server would keep it, to look at.
    static func demo() -> Bool {
        guard ProcessInfo.processInfo.arguments.contains("-liveTaskDemo") else { return false }
        guard let key = PhoneKey.make(),
              let words = try? JSONEncoder().encode(LiveTask.ContentState.Words(step: "Finding out why the backup stops at the last card", task: "Building the core engine")),
              let sealed = try? AES.GCM.seal(words, using: SymmetricKey(data: key)).combined?.base64EncodedString(), Activity<LiveTask>.activities.isEmpty, !shown else { return true }
        shown = true
        Task {
            _ = try? Activity.request(attributes: LiveTask(session: "s", title: "macOS card backup and verification app", started: .now.addingTimeInterval(-272)),
                                      content: .init(state: .init(phase: "working", done: 1, total: 6, doing: "read", sealed: sealed), staleDate: nil))
        }
        return true
    }
    private static var shown = false
    #endif

    private nonisolated static func token(of id: String) async -> String? {
        guard let activity = Activity<LiveTask>.activities.first(where: { $0.id == id }) else { return nil }
        for await data in activity.pushTokenUpdates { return data.map { String(format: "%02x", $0) }.joined() }
        return nil
    }
    /// One, or all of them.
    private nonisolated static func remove(_ id: String?) async {
        for activity in Activity<LiveTask>.activities where id == nil || activity.id == id { await activity.end(nil, dismissalPolicy: .immediate) }
    }
}

/// Under a reply that takes a while, as long as iOS hasn't been asked: the one moment the question makes sense.
struct NotifyOffer: View {
    let taken: () -> Void

    var body: some View {
        Button("Tell me when it's done", systemImage: "bell") {
            taken()
            Task { if await PhoneNotices.ask() { await Push.shared.refresh() } }
        }
        .font(.footnote.weight(.medium)).foregroundStyle(Theme.inkSecondary).buttonStyle(.plain)
        .padding(.horizontal, 12).padding(.vertical, 8).background(Theme.fill, in: Capsule())
    }

    /// It was really there to be seen.
    static func noteShown() { UserDefaults.standard.set(UserDefaults.standard.integer(forKey: "notifyOffers") + 1, forKey: "notifyOffers") }

    /// Waits until the reply has taken a while; false when there is nothing to offer, or it ended before.
    static func due(_ store: AppStore) async -> Bool {
        #if DEBUG
        if ChatStreamDemo.on { return ChatDemo.state == "offer" }
        #endif
        // Three times unanswered is an answer.
        let offers = UserDefaults.standard.integer(forKey: "notifyOffers")
        guard offers < 3, !store.drafts.unsupported, await PhoneNotices.undecided() else { return false }
        try? await Task.sleep(for: .seconds(10))
        return !Task.isCancelled
    }
}

/// Whether this phone may show them, with the way to change it.
struct PhoneNoticeRows: View {
    let store: AppStore
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    @State private var allowed: Bool?
    @State private var undecided = false
    @State private var testing = false
    @State private var live = LiveTasks.wanted

    var body: some View {
        Group {
            if allowed == false {
                Button(undecided ? "Turn on for this device" : "Allow in iOS Settings", systemImage: "bell.badge") {
                    if !undecided { if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }; return }
                    Task { _ = await PhoneNotices.ask(); await look(); await Push.shared.refresh() }
                }
            } else if allowed == true {
                Button("Send a test", systemImage: "bell") { test() }.disabled(testing)
            }
            Toggle(isOn: $live) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Progress on the lock screen")
                    Text("When you leave the app while a chat is at work.").font(.footnote).foregroundStyle(Theme.inkMuted)
                }
            }.onChange(of: live) { _, on in LiveTasks.wanted = on }
        }
        .task(id: phase) { await look() }
    }

    private func look() async { allowed = await PhoneNotices.allowed(); undecided = await PhoneNotices.undecided() }
    private func test() {
        testing = true
        Task {
            defer { testing = false }
            await Push.shared.refresh()
            do {
                let sent = try await store.rpc.call("phones.test")["sent"].int
                store.notify(sent > 0 ? "Sent" : "Your server couldn't send it")
            } catch let error as MobileError where error.isUnsupported { store.error = "Update your Atelier server to get notifications here." }
            catch { store.error = error.localizedDescription }
        }
    }
}
