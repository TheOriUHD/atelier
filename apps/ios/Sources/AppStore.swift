import WidgetKit
import Foundation
import Network
import Observation
import UniformTypeIdentifiers

/// A message on its way, until the server has said that it has it. It shows in the page and has left the box. It is kept with
/// the chat's draft: the app may be ended meanwhile.
struct PendingSend: Equatable {
    let session: String
    let parts: [JSON]
    /// The server takes a message with the same one only once.
    let mutation: String
    /// It went into the line behind a reply at work, where the server can't tell a second one from the first.
    var queued = false
    /// The last message and the waiting ones from before it: what comes after them may be this one.
    var known: [String] = []
    /// What goes back into the box when it fails for good: as it was typed (`/goal …`), where that isn't the message itself.
    var typed: DraftSync.Content?
    /// Sent since the app was started, and no second try has failed on a working connection: it is tried again without asking.
    var fromHere = true

    var returned: DraftSync.Content { typed ?? .of(parts: parts) }

    var record: JSON {
        .object(["session": .string(session), "parts": .array(parts), "mutation": .string(mutation), "queued": .bool(queued), "known": .array(known.map(JSON.string)),
                 "typed": typed?.record ?? .null, "left": .bool(true)])
    }

    /// Whether the conversation as the server has it holds this message already.
    func arrived(in snapshot: JSON) -> Bool {
        func words(_ parts: [JSON]) -> [String] { parts.filter { $0["type"].string == "text" }.map { $0["text"].string.trimmingCharacters(in: .whitespacesAndNewlines) } }
        func files(_ parts: [JSON]) -> [String] { parts.map { $0["blob"].string }.filter { !$0.isEmpty } }
        func same(_ other: JSON) -> Bool { words(other["parts"].array) == words(parts) && files(other["parts"].array) == files(parts) }
        if snapshot["outbox"].array.contains(where: { !known.contains($0["id"].string) && same($0) }) { return true }
        let messages = snapshot["messages"].array
        guard let from = messages.lastIndex(where: { known.contains($0["id"].string) }).map({ $0 + 1 }) ?? (known.isEmpty ? messages.lastIndex { $0["role"].string == "user" } ?? 0 : nil) else { return false }
        return messages[from...].contains { $0["role"].string == "user" && same($0) }
    }
}

extension PendingSend {
    /// As it was kept, also by a version of the app that knew less about it.
    init?(record: JSON, session: String?) {
        guard let session, record["session"].string == session, UUID(uuidString: record["mutation"].string) != nil else { return nil }
        self.init(session: session, parts: record["parts"].array, mutation: record["mutation"].string, queued: record["queued"].bool, known: record["known"].array.map(\.string),
                  typed: DraftSync.Content(record: record["typed"]), fromHere: false)
    }
}

/// When to try again without a connection.
enum Reconnecting {
    /// The pause before attempt number `attempt` (from 0): the pauses of the list, then longer ones up to half a minute, for as
    /// long as the app is in front.
    static func pause(_ attempt: Int, _ list: [Double]) -> Double {
        if attempt < list.count { return list[attempt] }
        let last = list.last ?? 10
        return max(last, min(30, last * pow(2, Double(min(attempt - list.count + 1, 8)))))
    }

    enum Step: Equatable { case nothing, check, connect }
    /// What a change of the network asks for. `before` and `now` name the way out ("en0"), "" when there is none; nil is the
    /// first look, which is no change.
    static func step(before: String?, now: String, connected: Bool) -> Step {
        guard let before, before != now, !now.isEmpty else { return .nothing }
        return connected ? .check : .connect
    }
}

@MainActor @Observable final class AppStore {
    var address = UserDefaults.standard.string(forKey: "server") ?? ""
    var signedIn = false
    /// Why the server could not be reached, when it answered but refused (an old server); nil while it is just not there.
    var connectionNote: String?
    /// The server said it is restarting into a new version: until it is back, being away is an update and not a failure.
    private(set) var updating: ServerUpdating?
    @ObservationIgnored private var updatingEnds: Task<Void, Never>?
    var connected = false
    var busy = false
    var error: String?
    var sessions: [Conversation] = []
    var models: [JSON] = []
    var projects: [JSON] = []
    var artifacts: [JSON] = []
    var selected: String?
    var transcript = Transcript() { didSet { let now = TranscriptHead(transcript); if now != head { head = now } } }
    private(set) var head = TranscriptHead()
    /// What the server sent since the page was last drawn: words come in many small pieces, and drawing each one alone would
    /// leave no time for scrolling.
    @ObservationIgnored private var arrived: [JSON] = []
    @ObservationIgnored private var showing: Task<Void, Never>?
    var draft = ""
    var attachments: [JSON] = []
    var selectedModel = ""
    /// The person chose the model on the page for a new conversation: their default no longer changes it there.
    var modelPicked = false
    var selectedEffort = ""
    var project: String?
    var search = ""
    var userName = ""
    /// `auth.status` and `app.info` of the server this device is signed in to: who the person is, and what the server offers.
    var authStatus: JSON = .null
    var info: JSON = .null
    /// Chats whose last message may not have arrived: the connection broke off before the server answered.
    private(set) var uncertain: Set<String> = []
    var uncertainDelivery: Bool { selected.map(uncertain.contains) ?? false }
    /// The boxes whose message is on its way (`box`).
    private(set) var sending: Set<String> = []
    var isSending: Bool { sending.contains(box) }
    /// By box: what has left it and has no chat to be sent to yet (the first message, while its chat is being made), or a
    /// command at work. Kept with the box, and back in it when nothing comes of it.
    private(set) var held: [String: DraftSync.Content] = [:]
    /// The message of the chat on screen that the server hasn't confirmed, for the page to show; nil once the chat has it.
    var onItsWay: DraftSync.Content? {
        guard let selected else { return held["new"] }
        guard let send = pendingSends[selected], head.id != selected || !send.arrived(in: transcript.snapshot) else { return nil }
        return .of(parts: send.parts)
    }
    /// It waits for a connection, or for the person to say what is to become of it.
    var isStalled: Bool { !isSending && (selected == nil ? held["new"] != nil : uncertainDelivery) }
    /// It isn't tried again by itself: it is from before the app was started, or that has failed.
    var asksAboutDelivery: Bool { uncertainDelivery && selected.flatMap { pendingSends[$0] }?.fromHere != true }
    /// Whether a message from this box can go now. A new chat also waits until its model is known.
    func isReady(_ box: String) -> Bool {
        guard connected, !sending.contains(box) else { return false }
        return box == "new" ? modelsKnown || !selectedModel.isEmpty : !uncertain.contains(String(box.dropFirst(8)))
    }
    /// The models and the person's default were read, so a new chat starts with the right one.
    private(set) var modelsKnown = false
    /// A short confirmation shown over the app for a moment ("Copied", "Saved").
    var toast: String?
    private var toastTask: Task<Void, Never>?
    func notify(_ text: String) {
        toast = text
        toastTask?.cancel()
        toastTask = Task { try? await Task.sleep(for: .seconds(2.2)); if !Task.isCancelled { toast = nil } }
    }
    let rpc = Connection()
    let drafts = DraftSync()
    /// The first message the person hasn't read, where the "New" line stands; the page opens there. `opened` changes with every
    /// conversation opened, so the page places itself once for each.
    var newFrom: String?
    private(set) var opened = 0
    /// A conversation asked for from outside the app (a notification, the lock screen): opened as soon as there is a connection.
    var wanted: String?
    private var loading = false
    /// Which opening is the latest: an earlier one that is still under way no longer decides anything.
    private var opening = 0
    private var buffered: [JSON] = []
    /// Set for as long as the app keeps trying to connect.
    private var reconnectTask: Task<Void, Never>?
    @ObservationIgnored private var network: NWPathMonitor?
    @ObservationIgnored private var networkWay: String?
    private var active = true
    private var restoring = false
    /// A sign-in is in progress: nothing else may take the connection (or try to restore an old sign-in) meanwhile.
    private var pairing = false
    /// The socket may have been closed while the app was in the background: look once when it comes back.
    private var needsCheck = false
    private var pollTask: Task<Void, Never>?
    private var reloadTask: Task<Void, Never>?
    /// By chat: the person may go to another one while a message is on its way.
    private var pendingSends: [String: PendingSend] = [:]
    /// The messages this run of the app knows how things went with: what a file still says of them is old.
    @ObservationIgnored private var followed: Set<String> = []
    /// Temporary chats started here: their boxes are kept nowhere, also before the server has shown the chat.
    @ObservationIgnored private var temporaryStarts: Set<String> = []
    private var userID = ""

    init() {
        // A server that was added stays the app's home: with a saved sign-in the app opens straight into it, and while the
        // connection is made (or fails) it shows the reconnecting banner, never the sign-in screen.
        if !address.isEmpty, let url = try? serverURL(address), CredentialStore.read(url.absoluteString) != nil {
            signedIn = true
            userName = UserDefaults.standard.string(forKey: "userName") ?? ""
            // Drafts are kept per person and server: written before the connection is made, they must land where they will be read.
            userID = UserDefaults.standard.string(forKey: "userID") ?? ""
        }
        Connection.observe = { DeveloperOptions.shared.record($0, since: $1, error: $2) }
        rpc.event = { [weak self] method, value in self?.receive(method, value) }
        drafts.call = { [weak self] method, params in
            guard let self else { throw CancellationError() }
            return try await self.rpc.call(method, params)
        }
        drafts.stored = { [weak self] in self?.storedDrafts() ?? [:] }
        drafts.show = { [weak self] key, content in self?.showDraft(key, content) }
        drafts.pushed = { [weak self] key in self?.markDraftPushed(key) }
        rpc.disconnected = { [weak self] in
            guard let self else { return }
            // A socket the system closed while the app was away is not news: the app looks when it comes back.
            guard self.active else { self.needsCheck = true; return }
            self.connected = false
            self.scheduleReconnect()
        }
        // What was typed for a new chat before the system ended the app, also without a connection.
        if signedIn { takeFirstBox() }
    }
    /// Admins have the Admin pages and everything they open; everyone else has their own settings.
    var isAdmin: Bool { authStatus["user"]["role"].string == "admin" }
    var role: String { authStatus["user"]["role"].string }
    /// Whether the server offers a feature (`app.info`: imageGeneration, auditLog, usageLimits, sharedComputer …).
    func offers(_ feature: String) -> Bool { info[feature].bool }
    func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        Task { do { try await operation() } catch { self.error = error.localizedDescription } }
    }
    func login(username: String, password: String) async throws {
        let url = try serverURL(address)
        busy = true; defer { busy = false }
        pairing = true
        defer { pairing = false }
        stopReconnecting()
        try await checkServer(url)
        rpc.connect(url, token: nil)
        let result = try await rpc.call("auth.login", ["username": .string(username), "password": .string(password), "clientKind": .string("mobile")])
        guard !result["token"].string.isEmpty else { throw MobileError.message("The server did not return a sign-in token.") }
        try CredentialStore.save(result["token"].string, server: url.absoluteString)
        address = url.absoluteString; UserDefaults.standard.set(address, forKey: "server")
        // Another account's connection may still count as made.
        connected = false
        pairing = false
        try await restore()
    }
    /// Signs in with what a QR code on the person's computer holds: a one-time sign-in they approved there. The addresses are
    /// tried in order; the first server that answers is the one. An account already signed in here is left for the new one.
    func signIn(pairing link: PairingLink) async throws {
        busy = true; defer { busy = false }
        pairing = true
        defer { pairing = false }
        stopReconnecting()
        // Nothing changes for an account that is signed in here until the new sign-in is certain.
        defer { if signedIn, !connected { scheduleReconnect() } }
        var failure: Error = MobileError.message("Can't reach the server in this code. Is this phone on the same network as the computer?")
        for candidate in link.addresses {
            guard let url = try? serverURL(candidate) else { continue }
            do {
                try await checkServer(url)
                let asking = Connection()
                defer { asking.close() }
                asking.connect(url, token: nil)
                let result = try await asking.call("auth.terminalPoll", ["pollToken": .string(link.token), "device": PairingDevice.json])
                guard result["state"].string == "approved", !result["token"].string.isEmpty else { throw PairingExpired() }
                if signedIn { leaveAccount() }
                // An attempt with the old sign-in may still be under way, and gives up when it sees this one.
                while restoring { try await Task.sleep(for: .milliseconds(50)) }
                try CredentialStore.save(result["token"].string, server: url.absoluteString)
                address = url.absoluteString; UserDefaults.standard.set(address, forKey: "server")
                pairing = false
                try await restore()
                PairingHaptics.shared.success()
                return
            } catch is PairingExpired {
                throw MobileError.message("This code ran out or was already used. Show a new one on your computer and scan it again.")
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                failure = error
            }
        }
        throw failure
    }
    private struct PairingExpired: Error {}
    /// This phone stops being signed in here, without telling the server (the sign-in stays valid where it was made).
    private func leaveAccount() {
        Push.shared.leave(server: address, credential: CredentialStore.read(address))
        CredentialStore.setCurrent(nil)
        rpc.close()
        forgetAccount()
    }
    /// Everything of the account that was here leaves the app: its chats, what was typed, reminders, and what its widgets keep.
    private func forgetAccount() {
        signedIn = false; connected = false
        forgetBoxes()
        sessions = []; projects = []; models = []; artifacts = []; transcript = Transcript(); newFrom = nil
        draft = ""; attachments = []; selected = nil; project = nil
        userName = ""; authStatus = .null; info = .null
        ChatHub.of(self).clearCaches()
        ScheduledHub.shared.clear(); PhoneNotices.badge(0)
        WidgetCenter.shared.reloadAllTimelines()
    }
    /// Whose chats and words are in the app. The server can end a sign-in with all of it still here: the same person goes on
    /// where they were, and anyone else finds nothing.
    private var owner: String?
    func restore() async throws {
        watchNetwork()
        guard !address.isEmpty, !restoring, !pairing, !connected else { return }
        restoring = true; defer { restoring = false }
        let url = try serverURL(address)
        guard let token = CredentialStore.read(url.absoluteString) else { return }
        try await checkServer(url)
        // A code was scanned meanwhile: that sign-in goes first.
        guard !pairing else { return }
        rpc.connect(url, token: token)
        let status = try await rpc.call("auth.status")
        guard !pairing else { rpc.close(); return }
        guard status["user"] != .null else { signedIn = false; connected = false; rpc.close(); throw MobileError.message("Sign in again to this server.") }
        let mine = "\(url.absoluteString) \(status["user"]["id"].string)"
        if let owner, owner != mine { forgetAccount() }
        owner = mine
        userID = status["user"]["id"].string
        UserDefaults.standard.set(userID, forKey: "userID")
        userName = status["user"]["name"].string
        UserDefaults.standard.set(userName, forKey: "userName")
        connectionNote = nil
        noteUpdating(nil)
        authStatus = status
        takeFirstBox()
        // From here on a message can go: everything below is asked for while the person already writes.
        signedIn = true; connected = true
        needsCheck = false
        if CredentialStore.read(url.absoluteString) != nil { CredentialStore.setCurrent(url.absoluteString); WidgetCenter.shared.reloadTimelines(ofKind: MadeWidgets.kind) }
        DeveloperOptions.shared.noteAttempt(reset: true)
        startPolling()
        await announceLaunch()
        // What the server offers decides what the app shows: asked twice, since one lost answer would hide features until the next sign-in.
        var offered = try? await rpc.call("app.info")
        if offered == nil { offered = try? await rpc.call("app.info") }
        // The connection may be gone again: what was known of the server still holds.
        if let offered { info = offered }
        await drafts.start()
        Task { await ScheduledHub.shared.load(self) }
        try await refresh()
        if let selected {
            // A chat the server no longer has (a temporary one after the system ended the app, or after a restart of the server)
            // ends here, said plainly, instead of leaving a screen on which everything fails.
            do { try await open(selected) } catch let error where Self.isGone(error) { conversationEnded() }
        }
        // What broke off in chats that aren't open goes out, too.
        for send in pendingSends.values where send.fromHere && (!send.queued || sendsOnce) && send.session != selected { tryAgain(send.session) }
    }

    // MARK: temporary chats and the app in the background

    /// One start of the app (the process): iOS ends it when it needs the memory, and the next start has another.
    static let launchID = UUID().uuidString
    /// This install of the app, for as long as it is installed.
    static var installID: String {
        if let known = UserDefaults.standard.string(forKey: "installID") { return known }
        let made = UUID().uuidString
        UserDefaults.standard.set(made, forKey: "installID")
        return made
    }

    /// Tells the server which install and which start of the app this connection is. The system pauses an app that is only in the
    /// background and drops its connection; the server then keeps this phone's temporary chats for it (instead of deleting them a
    /// minute later, as it does for a window that closed) until the app starts again, which means the system ended the old process.
    /// A server from before this simply does not know the call, and keeps the minute.
    private func announceLaunch() async {
        let start: [String: JSON] = ["install": .string(Self.installID), "launch": .string(Self.launchID)], zone = TimeZone.current.identifier
        async let launch = try? rpc.call("app.launch", start)
        // Reminders and "tomorrow" go by the clock of the device in use. An older server does not know the call.
        async let clock = try? rpc.call("account.clock", ["timeZone": .string(zone)])
        _ = await (launch, clock)
    }

    /// Whether the server says the conversation is not there (any more).
    static func isGone(_ error: Error) -> Bool {
        guard case MobileError.rpc(_, let code, let message, _) = error else { return false }
        return code == "not_found" && message.hasPrefix("That conversation")
    }

    /// The open conversation does not exist any more: leave it, keep what was typed for a new conversation, and say why.
    func conversationEnded() {
        let id = selected
        let temporary = transcript.snapshot["session"]["temporary"] != .null
        var typed = content
        if let id, let send = pendingSends[id] { typed = typed.joined(after: send.returned) }
        opening += 1
        selected = nil; project = nil; transcript = Transcript(); artifacts = []; buffered = []; loading = false
        if let id { pendingSends[id] = nil; uncertain.remove(id); sessions.removeAll { $0.id == id } }
        takeBox()
        // After what waits there for a new conversation already.
        let both = typed == content ? typed : typed.joined(after: content)
        draft = both.text; attachments = both.attachments; modelPicked = false
        saveDraft()
        ChatHub.of(self).startWithDefault()
        ChatHub.of(self).endedNote = temporary
            ? "That temporary chat has ended and was deleted. This happens when iOS closes the app to free memory or when the server restarts."
            : "That conversation no longer exists."
    }
    private func checkServer(_ url: URL) async throws {
        let configuration = URLSessionConfiguration.ephemeral
        // A network that swallows everything must not hold up the next attempt for a whole minute.
        configuration.timeoutIntervalForRequest = 15
        let session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(from: url.appending(path: "api/health"))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw MobileError.message("This server is unavailable.") }
        let health = try JSONDecoder().decode(JSON.self, from: data)
        guard health["app"].string == "atelier", health["mobileProtocol"].int == 1 else { throw MobileError.message("Update this Atelier server to a release that supports the native mobile app.") }
    }
    func startBrowserSignIn() async throws -> JSON {
        let url = try serverURL(address)
        try await checkServer(url)
        rpc.connect(url, token: nil)
        return try await rpc.call("auth.terminalStart", ["deviceName": .string("Atelier on iPhone / iPad"), "platform": .string("iOS")])
    }
    func finishBrowserSignIn(_ flow: JSON) async throws -> Bool {
        let result = try await rpc.call("auth.terminalPoll", ["pollToken": flow["pollToken"]])
        switch result["state"].string {
        case "approved":
            let url = try serverURL(address)
            try CredentialStore.save(result["token"].string, server: url.absoluteString)
            address = url.absoluteString; UserDefaults.standard.set(address, forKey: "server")
            try await restore(); return true
        case "pending": return false
        default: throw MobileError.message("This sign-in expired or was denied. Start again.")
        }
    }
    func refresh() async throws {
        // All at once: over a slow connection each one that waits for the one before keeps the page empty longer.
        async let listed = rpc.call("sessions.list", ["limit": .number(200), "archived": .string("active")])
        // The ones put away until later wait under "Coming back".
        async let archived = try? rpc.call("sessions.list", ["limit": .number(200), "archived": .string("archived")])
        async let offered = rpc.call("models.list")
        async let every = rpc.call("projects.list")
        models = try await offered.array
        sessions = try await listed.array.map(Conversation.init) + (await archived?.array.map(Conversation.init).filter { $0.remindAt != nil } ?? [])
        projects = try await every.array
        let hub = ChatHub.of(self)
        await hub.loadDefaults()
        hub.startWithDefault()
        if selectedModel.isEmpty { selectedModel = hub.defaultModel(mode: "chat", models: models) }
        modelsKnown = true
    }
    /// Opens a conversation. Its box is there at once, before anything is loaded: what is typed from here on is its own, and a
    /// reload of the open conversation never touches it. `bringing`: what a chat that was just started has in its box.
    func open(_ id: String, bringing: DraftSync.Content? = nil) async throws {
        if selected != id {
            leaveSeen()
            saveDraft()
            // Nobody waits for this one: without a connection it is over anyway.
            if let previous = selected { unsubscribe(previous) }
            selected = id; newFrom = nil; artifacts = []
            takeBox()
        }
        if let bringing {
            let all = bringing.joined(after: content)
            draft = all.text; attachments = all.attachments
            saveDraft()
        }
        opening += 1
        let run = opening
        loading = true; buffered = []; arrived = []
        defer { if run == opening { loading = false } }
        let known = transcript.snapshot["session"]["id"].string == id
        // A server from before this knows nothing: the end, as ever.
        async let read = known ? nil : (try? rpc.call("reading.get", ["conversation": .string(id)]))?["messageId"].stringOrNil
        let snapshot = try await rpc.call("sessions.subscribe", ["id": .string(id)])
        let readTo = await read
        guard selected == id else { return }
        // It may have been opened twice, with two quick taps.
        let first = transcript.snapshot["session"]["id"].string != id
        transcript = Transcript(snapshot: snapshot)
        if first { newFrom = Following.firstUnread(transcript.messages, readTo: readTo); opened += 1 }
        selectedModel = snapshot["session"]["model"].string
        selectedEffort = snapshot["session"]["effort"].string
        for event in buffered where event["seq"].int > transcript.seq {
            if !transcript.apply(event) { if run == opening { buffered = []; loading = false }; try await open(id); return }
        }
        if run == opening { buffered = []; loading = false }
        // Without the list the conversation is still open.
        if let list = try? await rpc.call("artifacts.list", ["sessionId": .string(id)]), selected == id { artifacts = list.array }
        if pendingSends[id]?.fromHere == true { tryAgain(id) }
    }
    private func unsubscribe(_ id: String) { Task { _ = try? await rpc.call("sessions.unsubscribe", ["id": .string(id)]) } }
    func newConversation() {
        leaveSeen()
        saveDraft()
        if let selected { unsubscribe(selected) }
        opening += 1; loading = false; buffered = []
        arrived = []; selected = nil; project = nil; transcript = Transcript(); artifacts = []; newFrom = nil; modelPicked = false
        takeBox()
        ChatHub.of(self).startWithDefault()
        ChatHub.of(self).endedNote = nil
    }

    // MARK: sending

    /// Sends what is in the box, or `words` instead of it (a suggestion). `giveBack`: words that are refused go into the box.
    /// It throws also when the connection breaks off, but then the message goes on by itself (`uncertain`).
    func send(_ words: String? = nil, giveBack: Bool = true) async throws {
        let message = words.map { DraftSync.Content(text: $0) } ?? content
        guard selected != nil || connected, !uncertainDelivery else { throw MobileError.message("Reconnect and check the conversation before sending again.") }
        guard !message.isBlank else { return }
        if let selected { return try await deliver(message, to: selected, inBox: words == nil, giveBack: giveBack) }
        var params: [String: JSON] = ["mode": .string("chat")]
        if !selectedModel.isEmpty { params["model"] = .string(selectedModel) }
        if let project { params["projectId"] = .string(project) }
        if !selectedEffort.isEmpty { params["effort"] = .string(selectedEffort) }
        hold(message, in: "new", leaving: words == nil)
        do { _ = try await startChat(params) } catch { self.giveBack("new"); throw error }
    }

    /// Takes something out of a box while the app works on it. `leaving`: it stands there now.
    func hold(_ message: DraftSync.Content, in key: String, leaving: Bool = true) {
        if key == "new" { firstBoxTaken = true }
        held[key] = held[key].map { message.joined(after: $0) } ?? message
        if leaving { changeBox(key) { $0.without(message) } } else { saveBox(key) }
    }
    /// It is done: nothing of it is kept any more.
    @discardableResult func release(_ key: String) -> DraftSync.Content? {
        guard let message = held[key] else { return nil }
        // Read before it is let go: what the file says of it is old then.
        let now = contents(of: key)
        held[key] = nil
        if key == box { saveDraft() } else if signedIn, isKept(key) { try? keep(key, now) }
        return message
    }
    /// Nothing came of it: it is in the box again, before what was typed meanwhile.
    func giveBack(_ key: String) {
        if let message = release(key) { changeBox(key) { $0.joined(after: message) } }
    }

    /// Makes a chat and sends it what the new-chat page holds. What was typed there since moves along into the chat's box. When
    /// the person has gone elsewhere meanwhile, they stay where they are. The chat's id, or nil for a temporary chat that was
    /// left before it began. Until there is a chat, the message stays held unless the server refused. `made`: the chat is about to open.
    func startChat(_ params: [String: JSON], made: () -> Void = {}) async throws -> String? {
        guard let message = held["new"] else { return nil }
        let page = opening
        sending.insert("new"); defer { sending.remove("new") }
        let id: String
        do {
            id = try await rpc.call("sessions.create", params)["id"].string
            guard !id.isEmpty else { throw MobileError.rpc(code: 0, appCode: "", message: "The server did not start a chat. Try again.", fix: nil) }
        } catch {
            if Self.isAnswer(error) { giveBack("new") }
            throw error
        }
        let temporary = params["temporary"]?.bool ?? false, here = selected == nil && page == opening
        if temporary { temporaryStarts.insert(id) }
        if temporary, !here {
            giveBack("new")
            _ = try? await rpc.call("sessions.leave", ["id": .string(id)])
            return nil
        }
        let send = try register(message, to: id, typed: nil, inBox: false)
        release("new")
        var later: DraftSync.Content?
        if here {
            if !content.isEmpty { later = content; draft = ""; attachments = []; saveDraft() }
            made()
        }
        try await finish(send, opening: here, bringing: later)
        return id
    }

    /// Whether a message has to wait for a reply at work. One that asks something is at work, too.
    static func waitsInLine(_ status: String) -> Bool { ["running", "waiting"].contains(status) }
    static func neverLeft(_ error: Error) -> Bool { (error as? MobileError)?.errorDescription == Connection.notConnected }
    /// The server said no: the message failed for good. Anything else is the connection's doing, and the message is tried again.
    static func isAnswer(_ error: Error) -> Bool { (error as? MobileError)?.rpcCode != nil }

    /// Brings a message to its chat, open or not. It leaves the box at once and shows in the page; it comes back only when the
    /// server refuses it. `typed`: what comes back then, if not the message. `inBox`: that stands in the chat's box now.
    /// `opening`: a chat that was just made is opened first; `before`: what has to be done there before the message goes.
    func deliver(_ message: DraftSync.Content, to id: String, typed: DraftSync.Content? = nil, inBox: Bool = true, giveBack: Bool = true, opening: Bool = false, before: (@MainActor () async throws -> Void)? = nil) async throws {
        try await finish(try register(message, to: id, typed: typed, inBox: inBox), giveBack: giveBack, opening: opening, before: before)
    }

    /// From here on the message is on its way, and written down as that.
    private func register(_ message: DraftSync.Content, to id: String, typed: DraftSync.Content?, inBox: Bool) throws -> PendingSend {
        let key = "session:\(id)"
        guard !sending.contains(key), !uncertain.contains(id) else { throw MobileError.message("The message before this one is still on its way.") }
        sending.insert(key)
        let here = head.id == id
        let status = here ? head.status : sessions.first { $0.id == id }?.status ?? ""
        let send = PendingSend(session: id, parts: message.parts, mutation: UUID().uuidString, queued: Self.waitsInLine(status),
                               known: here ? [head.lastMessage].filter { !$0.isEmpty } + transcript.snapshot["outbox"].array.map { $0["id"].string } : [], typed: typed)
        pendingSends[id] = send; followed.insert(send.mutation)
        // A command that sends a message (`typed`) has left the box already. Another one at work there is not this message's business.
        if typed == nil || release(key) == nil, inBox { changeBox(key) { $0.without(send.returned) } } else { saveBox(key) }
        return send
    }

    private func finish(_ send: PendingSend, giveBack: Bool = true, opening: Bool = false, bringing: DraftSync.Content? = nil, before: (@MainActor () async throws -> Void)? = nil) async throws {
        let id = send.session, key = "session:\(id)"
        defer { sending.remove(key) }
        if opening {
            // The message can go all the same. The page opens with the next connection.
            do { try await open(id, bringing: bringing) } catch { if connected, selected == id { ChatHub.of(self).openError = ChatError.text(error) } }
        }
        if let before { do { try await before() } catch { refused(send, giveBack: giveBack); throw error } }
        if connected { await ArtifactStates.shared.settle() }
        do {
            try await post(send)
            settle(send)
        } catch {
            guard Self.isAnswer(error) else {
                uncertain.insert(id); saveBox(key)
                // With the connection gone it goes with the next one. One that seems to be there is looked at.
                if connected { Task { await checkConnection(reason: "send"); tryAgain(id) } }
                throw error
            }
            refused(send, giveBack: giveBack, gone: Self.isGone(error))
            if Self.isGone(error), selected == id { conversationEnded(); return }
            throw error
        }
    }

    private func post(_ send: PendingSend) async throws {
        guard connected else { throw MobileError.message(Connection.notConnected) }
        let params: [String: JSON] = ["sessionId": .string(send.session), "parts": .array(send.parts)]
        if !send.queued {
            do { _ = try await rpc.call("chat.send", params.merging(["clientMutationId": .string(send.mutation)]) { $1 }); return }
            // The server words it no better when a reply is at work that this device hasn't heard of. In line it can go, and
            // with nothing at work the line sends at once, or fails for the same reason.
            catch let error as MobileError where error.rpcCode == -32603 { pendingSends[send.session]?.queued = true }
        }
        _ = try await rpc.call("chat.queue", params.merging(sendsOnce ? ["clientMutationId": .string(send.mutation)] : [:]) { $1 })
    }
    /// The server knows a message that waits in line when it comes a second time, too.
    private var sendsOnce: Bool { info["sendsOnce"].bool }

    /// The server has it.
    private func settle(_ send: PendingSend) {
        pendingSends[send.session] = nil; uncertain.remove(send.session)
        saveBox("session:\(send.session)")
        // The person answered: what came before is no longer new.
        if selected == send.session { newFrom = nil }
    }
    /// It failed for good: it is in the box again, before what was typed meanwhile. `gone`: the chat doesn't exist any more, and
    /// unless it is open (`conversationEnded` moves its box then) the words wait on the new-chat page.
    private func refused(_ send: PendingSend, giveBack: Bool = true, gone: Bool = false) {
        pendingSends[send.session] = nil; uncertain.remove(send.session)
        let key = "session:\(send.session)"
        guard giveBack else { saveBox(key); return }
        if gone, selected != send.session { saveBox(key) }
        changeBox(gone && selected != send.session ? "new" : key) { $0.joined(after: send.returned) }
    }
    /// The person wants it back instead of sending it.
    func takeBack() {
        guard let selected, uncertain.contains(selected), !isSending else { return }
        if let send = pendingSends[selected] { refused(send) } else { uncertain.remove(selected); saveDraft() }
    }

    /// Finds out about a message that may not have arrived, and sends it if it hasn't.
    func reconcileSend() async throws { if let selected { try await reconcile(selected) } }
    private func reconcile(_ id: String) async throws {
        let key = "session:\(id)"
        // One that waits in line can only be looked for in the conversation that is open.
        guard uncertain.contains(id), !sending.contains(key), selected == id || pendingSends[id]?.queued == false || (sendsOnce && pendingSends[id] != nil) else { return }
        sending.insert(key); defer { sending.remove(key) }
        guard let send = pendingSends[id] else {
            try await open(id)
            uncertain.remove(id); saveBox(key)
            return
        }
        do {
            if send.queued, !sendsOnce {
                try await open(id)
                guard selected == id else { return }
                if !send.arrived(in: transcript.snapshot) { try await post(send) }
            } else { try await post(send) }
            settle(send)
        } catch {
            // On a connection that works, a second try that fails isn't followed by a third: the person is asked.
            if Self.isAnswer(error) { refused(send, gone: Self.isGone(error)) } else if connected { pendingSends[id]?.fromHere = false }
            if Self.isGone(error), selected == id { conversationEnded(); return }
            throw error
        }
        if !send.queued, selected == id { try? await open(id) }
    }
    /// The same without being asked, once there is a connection again.
    private func tryAgain(_ id: String) {
        guard connected, uncertain.contains(id), !sending.contains("session:\(id)") else { return }
        Task { do { try await reconcile(id) } catch { if Self.isAnswer(error) { self.error = ChatError.text(error) } } }
    }
    func respond(_ answer: JSON) async throws {
        guard let id = selected, transcript.pending != .null, connected else { return }
        _ = try await rpc.call("chat.respond", ["sessionId": .string(id), "interactionId": transcript.pending["id"], "answer": answer])
        // The person may be in another chat by now.
        if selected == id { try await open(id) }
    }
    func action(_ method: String, extra: [String: JSON] = [:]) async throws {
        guard let selected else { return }
        var params = extra; params["sessionId"] = .string(selected)
        _ = try await rpc.call(method, params)
    }
    func updateModel() async throws {
        guard let selected else { return }
        var params: [String: JSON] = ["id": .string(selected), "model": .string(selectedModel)]
        params["effort"] = selectedEffort.isEmpty ? .null : .string(selectedEffort)
        _ = try await rpc.call("sessions.update", params)
    }
    /// Sends a file to the server and returns it as the message will carry it, without attaching it yet.
    func uploadFile(_ data: Data, name: String, mime: String) async throws -> JSON {
        guard data.count <= 32 * 1024 * 1024 else { throw MobileError.message("Attachments are limited to 32 MB each.") }
        busy = true; defer { busy = false }
        // A file goes in one piece, so the wait grows with its size: at least a minute, and room for a slow mobile connection.
        let patience = min(300, max(60, Double(data.count) / 60_000))
        let file = try await rpc.call("files.upload", ["name": .string(name), "mime": .string(mime), "dataBase64": .string(data.base64EncodedString())], timeout: patience)
        drafts.uploaded(file)
        return .object(["type": .string(mime.hasPrefix("image/") ? "image" : "document"), "blob": file["blob"], "mime": .string(mime), "name": .string(name)])
    }

    /// The same for a file the person has added already: it waits for a connection, and goes again when that breaks off.
    func uploadPatiently(_ data: Data, name: String, mime: String) async throws -> JSON {
        while true {
            while !connected {
                guard signedIn else { throw CancellationError() }
                try await Task.sleep(for: .milliseconds(300))
            }
            do { return try await uploadFile(data, name: name, mime: mime) } catch { if connected && !Self.neverLeft(error) { throw error } }
            try await Task.sleep(for: .milliseconds(300))
        }
    }
    /// A file belongs to the box it was added to, whichever is on screen when it is there.
    func attach(_ file: JSON, to box: String) {
        changeBox(box) { var next = $0; next.attachments.append(file); return next }
    }

    func upload(_ data: Data, name: String, mime: String) async throws {
        let box = box
        let file = try await uploadFile(data, name: name, mime: mime)
        attach(file, to: box)
    }
    func upload(_ url: URL) async throws {
        let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= 32 * 1024 * 1024 else { throw MobileError.message("Attachments are limited to 32 MB each.") }
        try await upload(Data(contentsOf: url), name: url.lastPathComponent, mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
    }
    func lifecycle(active: Bool) {
        self.active = active
        if active, signedIn, draft.isEmpty, attachments.isEmpty { takeFirstBox() }
        saveDraft()
        if !active { leaveSeen() }
        if !active, leftAt == nil, let selected, readMark.hasPrefix("\(selected) ") { leftAt = (selected, String(readMark.dropFirst(selected.count + 1))) }
        if active {
            Task { await resumed() }
            startPolling()
        } else {
            // Nothing runs in the background. The socket is left as it is: the system keeps it or closes it, and the app
            // finds out when it comes back, so a short trip to another app never shows a "reconnecting" banner.
            stopReconnecting(); reloadTask?.cancel(); pollTask?.cancel(); pollTask = nil
        }
    }

    private func resumed() async {
        guard signedIn else { leftAt = nil; return }
        if !connected || needsCheck || DeveloperOptions.shared.checkOnForeground { await checkConnection(reason: "foreground") }
        guard active, let left = leftAt else { return }
        // An answer comes after everything the server sent meanwhile: then it is here.
        if connected { _ = try? await rpc.call("app.info", timeout: 4) }
        leftAt = nil
        guard selected == left.session, let from = Following.firstUnread(transcript.messages, readTo: left.message) else { return }
        newFrom = from; opened += 1
    }
    /// The open conversation and the last message read in it when the app was left: what came since is new.
    @ObservationIgnored private var leftAt: (session: String, message: String)?

    /// Asks the server whether it is there, with a short wait. A server that answers changes nothing on screen; one that
    /// does not starts connecting again (the list says so only if that takes a while).
    func checkConnection(reason: String) async {
        guard signedIn, !pairing, !restoring else { return }
        let started = ContinuousClock.now
        do {
            _ = try await rpc.call("app.info", timeout: 4)
            let elapsed = started.duration(to: .now)
            DeveloperOptions.shared.noteCheck(latency: Int(elapsed.components.seconds * 1000 + elapsed.components.attoseconds / 1_000_000_000_000_000), problem: nil)
            needsCheck = false
            // Only `restore` makes a connection: it also brings the models, the chats and what waits to be sent.
            if !connected { await reconnectQuietly() }
        } catch {
            DeveloperOptions.shared.noteCheck(latency: nil, problem: ChatError.text(error))
            rpc.close()
            connected = false
            await reconnectQuietly()
        }
    }

    /// The timer some developers switch on: look at the connection every so many seconds while the app is open.
    func startPolling() {
        pollTask?.cancel(); pollTask = nil
        let options = DeveloperOptions.shared
        guard active, signedIn, options.alwaysCheck else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(max(2, options.checkInterval)))
                guard !Task.isCancelled, let self, self.active else { return }
                await self.checkConnection(reason: "timer")
            }
        }
    }

    func developerOptionsChanged() { startPolling() }

    /// Now, whatever the next attempt was waiting for.
    func reconnectNow() async {
        stopReconnecting()
        rpc.close()
        connected = false
        await reconnectQuietly()
    }

    /// For trying the banners: closes the socket as a bad network would.
    func dropConnectionForTesting() {
        rpc.close()
        connected = false
        scheduleReconnect()
    }
    func logout() async throws {
        // Also when the server can't be reached any more: this device forgets the sign-in either way.
        // The shells end while the server still listens.
        await CodeTerminals.shared.closeAll()
        _ = try? await rpc.call("auth.logout", timeout: 6)
        signOutHere()
    }
    /// What signing out means on this device.
    func signOutHere() {
        PhoneKey.forget(); Push.shared.signInEnded(); CredentialStore.setCurrent(nil)
        CredentialStore.remove(address); clearDrafts(); rpc.close()
        stopReconnecting(); forgetAccount(); owner = nil
        // The server's word that this sign-in ended is no news to who ended it.
        ChatHub.of(self).signedOutMessage = nil
    }
    /// A server that is updating is away for a moment; after its time is up, being away is news again.
    func noteUpdating(_ notice: ServerUpdating?) {
        updatingEnds?.cancel(); updatingEnds = nil
        if notice == nil && updating != nil { toast = nil }
        updating = notice
        guard notice != nil else { return }
        updatingEnds = Task { [weak self] in
            try? await Task.sleep(for: .seconds(ServerUpdating.window))
            if !Task.isCancelled { self?.updating = nil }
        }
    }
    private func receive(_ method: String, _ value: JSON) {
        ServerEvents.post(method, value)
        if method == "server.updating" {
            noteUpdating(ServerUpdating(value))
            if let updating { notify(updating.words) }
            return
        }
        if method == "auth.signedOut" { signedIn = false; connected = false; Push.shared.signInEnded(); PhoneNotices.badge(0); return }
        if method == "session.event", value["sessionId"].string == selected {
            if loading { buffered.append(value) }
            else {
                arrived.append(value)
                if ["delta", "tool_output", "tool_progress"].contains(value["event"]["type"].string) { showSoon() } else { showArrived() }
            }
        } else if method == "sessions.changed" {
            let session = Conversation(raw: value)
            if let i = sessions.firstIndex(where: { $0.id == session.id }) { sessions[i] = session } else { sessions.insert(session, at: 0) }
        } else if method == "drafts.changed" {
            drafts.received(value)
        } else if method == "scheduled.changed" {
            Task { await ScheduledHub.shared.load(self) }
        } else if method == "sessions.removed" {
            sessions.removeAll { $0.id == value["id"].string }
            if selected == value["id"].string { newConversation() }
        }
    }
    private func showSoon() {
        guard showing == nil else { return }
        showing = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(60))
            if !Task.isCancelled { self?.showArrived() }
        }
    }
    /// Everything that came, in order and as one change.
    func showArrived() {
        showing?.cancel(); showing = nil
        let events = arrived.filter { $0["sessionId"].string == selected }
        arrived = []
        guard !events.isEmpty else { return }
        var next = transcript
        let complete = events.allSatisfy { next.apply($0) }
        transcript = next
        guard !complete, let selected, reloadTask == nil else { return }
        reloadTask = Task {
            defer { reloadTask = nil }
            do {
                try await Task.sleep(for: .milliseconds(100))
                guard self.selected == selected else { return }
                try await open(selected)
            }
            // A connection that broke off says so itself, and loads the chat again when it is back.
            catch { if Self.isAnswer(error) { self.error = error.localizedDescription } }
        }
    }
    /// Connects again without an alert: the banner says it is reconnecting, and this keeps trying.
    func reconnectQuietly() async {
        do { try await restore() } catch is CancellationError { return } catch {
            connectionNote = error is MobileError ? error.localizedDescription : nil
        }
        // Also when another attempt was under way, which may still fail.
        if !connected { scheduleReconnect() }
    }

    private func stopReconnecting() { reconnectTask?.cancel(); reconnectTask = nil }

    /// Tries for as long as the app is in front. One that is trying already goes on: an attempt that gets as far as a socket and
    /// loses it again must not start over with the short pauses.
    private func scheduleReconnect() {
        guard active, signedIn, reconnectTask == nil else { return }
        reconnectTask = Task {
            var attempt = 0
            while true {
                do { try await Task.sleep(for: .seconds(Reconnecting.pause(attempt, DeveloperOptions.shared.backoffDelays))) } catch { return }
                guard !Task.isCancelled else { return }
                guard signedIn, !connected else { break }
                DeveloperOptions.shared.noteAttempt()
                do { try await restore() } catch { connectionNote = error is MobileError ? error.localizedDescription : nil }
                // Stopped meanwhile, when the app was left: back in front, the others found this one still under way.
                guard !Task.isCancelled else { if !connected { scheduleReconnect() }; return }
                attempt += 1
            }
            reconnectTask = nil
        }
    }

    /// The network came back or is another one: looked at now, not at the end of a pause.
    private func watchNetwork() {
        guard network == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let way = path.status == .satisfied ? path.availableInterfaces.first?.name ?? "other" : ""
            Task { @MainActor in self.networkChanged(way) }
        }
        monitor.start(queue: DispatchQueue(label: "dev.atelierhq.mobile.network"))
        network = monitor
    }
    private func networkChanged(_ way: String) {
        let step = Reconnecting.step(before: networkWay, now: way, connected: connected)
        networkWay = way
        guard active, signedIn else { return }
        switch step {
        case .nothing: break
        case .check: Task { await checkConnection(reason: "network") }
        case .connect: stopReconnecting(); Task { await reconnectQuietly() }
        }
    }
    // MARK: drafts

    /// The box on screen, by the name it has on every device: `new` or `session:<id>`.
    var box: String { selected.map { "session:\($0)" } ?? "new" }
    /// What is in it.
    var content: DraftSync.Content { DraftSync.Content(text: draft, attachments: attachments) }
    /// Nil in a temporary chat, which keeps nothing.
    private var draftKey: String? { isKept(box) ? box : nil }
    private func isKept(_ key: String) -> Bool {
        guard key.hasPrefix("session:") else { return true }
        let id = String(key.dropFirst(8))
        if head.id == id { return head.session["temporary"] == .null }
        return !temporaryStarts.contains(id) && sessions.first { $0.id == id }?.isTemporary != true
    }
    private static var draftFolder: URL { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!.appending(path: "Drafts") }
    private var draftOwner: String { address + "|" + userID + "|" }
    private func draftURL(for key: String) -> URL {
        let id = key.hasPrefix("session:") ? String(key.dropFirst(8)) : key
        return Self.draftFolder.appending(path: Data((draftOwner + id).utf8).base64EncodedString().replacingOccurrences(of: "/", with: "_"))
    }
    /// What each box held when it was last saved, shown or loaded: only a change by the person is news for the other devices.
    @ObservationIgnored private var draftSeen: [String: DraftSync.Content] = [:]
    @ObservationIgnored private var draftDirty: Set<String> = []
    /// The new-chat page has what was kept for it. Until then its empty box says nothing, and must not replace that.
    @ObservationIgnored private var firstBoxTaken = false

    /// What is kept for a box, open or not.
    func contents(of key: String) -> DraftSync.Content { key == box ? content : kept(key) }
    private func kept(_ key: String) -> DraftSync.Content {
        guard isKept(key), let data = try? Data(contentsOf: draftURL(for: key)) else { return .init() }
        guard let record = try? JSONDecoder().decode(JSON.self, from: data) else { return .init(text: String(data: data, encoding: .utf8) ?? "") }
        var content = DraftSync.Content(text: record["text"].string, attachments: record["attachments"].array)
        // The app was ended before anything came of it.
        if held[key] == nil, let left = DraftSync.Content(record: record["held"]) { content = content.joined(after: left); draftDirty.insert(key) }
        // Earlier versions left a message in the box while it was on its way.
        if let send = PendingSend(record: record["pending"], session: String(key.dropFirst(8))), !record["pending"]["left"].bool { content = content.without(send.returned) }
        draftSeen[key] = content
        if record["dirty"].bool { draftDirty.insert(key) }
        if key.hasPrefix("session:") {
            let id = String(key.dropFirst(8))
            if let send = PendingSend(record: record["pending"], session: id), followed.insert(send.mutation).inserted { pendingSends[id] = send; uncertain.insert(id) }
        }
        return content
    }
    /// Puts what is kept for the box on screen into it.
    private func takeBox() {
        let found = kept(box)
        attachments = found.attachments; draft = found.text
    }
    private func takeFirstBox() {
        guard !firstBoxTaken, selected == nil else { return }
        // A locked phone doesn't hand it over: again when the app comes to the front.
        let url = draftURL(for: "new")
        guard !FileManager.default.fileExists(atPath: url.path) || (try? Data(contentsOf: url)) != nil else { return }
        firstBoxTaken = true
        if content.isEmpty { takeBox() }
    }
    /// Another person or server: nothing of this one's boxes is left.
    private func forgetBoxes() {
        draftSeen = [:]; draftDirty = []; pendingSends = [:]; held = [:]; uncertain = []; sending = []; temporaryStarts = []; followed = []
        firstBoxTaken = false; modelsKnown = false
        ChatHub.of(self).waiting = nil
    }

    /// Changes one box, whichever is on screen.
    func changeBox(_ key: String, _ change: (DraftSync.Content) -> DraftSync.Content) {
        let before = contents(of: key), next = change(before)
        if key == box {
            if attachments != next.attachments { attachments = next.attachments }
            if draft != next.text { draft = next.text }
            saveDraft()
            return
        }
        guard signedIn, isKept(key) else { return }
        draftSeen[key] = next
        if next != before { draftDirty.insert(key); drafts.changed(key, next) }
        try? keep(key, next)
        NotificationCenter.default.post(name: .atelierDraftChanged, object: key)
    }
    private func saveBox(_ key: String) {
        if key == box { saveDraft() } else if signedIn, isKept(key) { try? keep(key, kept(key)) }
    }

    /// A box that isn't a conversation's own (the page that starts a Code session).
    func text(ofDraft key: String) -> String {
        let record = (try? Data(contentsOf: draftURL(for: key))).flatMap { try? JSONDecoder().decode(JSON.self, from: $0) } ?? .null
        let content = DraftSync.Content(text: record["text"].string, attachments: record["attachments"].array)
        draftSeen[key] = content
        return content.text
    }
    func saveDraft(_ text: String, key: String) {
        guard signedIn, draftSeen[key]?.text ?? "" != text else { return }
        let content = DraftSync.Content(text: text, attachments: draftSeen[key]?.attachments ?? [])
        draftSeen[key] = content; draftDirty.insert(key)
        try? keep(key, content)
        drafts.changed(key, content)
    }
    /// Writes a box down, with the message that is on its way from it.
    private func keep(_ key: String, _ content: DraftSync.Content) throws {
        try FileManager.default.createDirectory(at: Self.draftFolder, withIntermediateDirectories: true)
        let id = key.hasPrefix("session:") ? String(key.dropFirst(8)) : nil
        var record: [String: JSON] = ["text": .string(content.text), "attachments": .array(content.attachments), "uncertain": .bool(id.map(uncertain.contains) ?? false), "dirty": .bool(draftDirty.contains(key))]
        if let id, let send = pendingSends[id] { record["pending"] = send.record }
        if let message = held[key] { record["held"] = message.record }
        try JSONEncoder().encode(JSON.object(record)).write(to: draftURL(for: key), options: [.atomic, .completeFileProtection])
        var resource = URLResourceValues(); resource.isExcludedFromBackup = true
        var directory = Self.draftFolder; try directory.setResourceValues(resource)
    }

    /// Every draft kept on this device for this person, with whether the server has it.
    private func storedDrafts() -> [String: DraftSync.Record] {
        var found: [String: DraftSync.Record] = [:]
        for file in (try? FileManager.default.contentsOfDirectory(at: Self.draftFolder, includingPropertiesForKeys: nil)) ?? [] {
            guard let name = Data(base64Encoded: file.lastPathComponent.replacingOccurrences(of: "_", with: "/")).map({ String(decoding: $0, as: UTF8.self) }), name.hasPrefix(draftOwner),
                  let data = try? Data(contentsOf: file), let record = try? JSONDecoder().decode(JSON.self, from: data) else { continue }
            let id = String(name.dropFirst(draftOwner.count)), key = id == "new" || id.contains(":") ? id : "session:\(id)"
            // With one on its way that an earlier version left in the box, that is the message, not a draft.
            guard record["pending"] == .null ? !record["uncertain"].bool : record["pending"]["left"].bool else { continue }
            var content = DraftSync.Content(text: record["text"].string, attachments: record["attachments"].array)
            let left = held[key] == nil ? DraftSync.Content(record: record["held"]) : nil
            if let left { content = content.joined(after: left) }
            // Kept by an earlier version of the app, which told nobody.
            found[key] = DraftSync.Record(content: content, dirty: left != nil || (record["dirty"] == .null ? !content.isEmpty : record["dirty"].bool))
        }
        return found
    }
    /// Typed or sent on another device.
    private func showDraft(_ key: String, _ content: DraftSync.Content) {
        // Nor while a message from it is on its way.
        guard !draftDirty.contains(key), !sending.contains(key), held[key] == nil, !(key.hasPrefix("session:") && pendingSends[String(key.dropFirst(8))] != nil) else { return }
        guard key == draftKey else {
            draftSeen[key] = content
            try? keep(key, content)
            NotificationCenter.default.post(name: .atelierDraftChanged, object: key)
            return
        }
        // A passage quoted here stays: it isn't kept elsewhere.
        let quotes = attachments.filter { $0["type"].string == "context" }
        let next = DraftSync.Content(text: content.text, attachments: content.attachments + quotes)
        draftSeen[key] = next
        if attachments != next.attachments { attachments = next.attachments }
        if draft != next.text { draft = next.text }
        saveDraft()
    }
    private func markDraftPushed(_ key: String) {
        guard draftDirty.remove(key) != nil else { return }
        if key == draftKey { saveDraft() } else if let content = draftSeen[key] { try? keep(key, content) }
    }

    /// The end of the conversation was on screen: every device opens it from here on.
    /// The open chat was in front of the person for a moment (`ConversationView` says so).
    @ObservationIgnored var glanced = -1
    /// They leave it: what was new there has been seen, whether or not they went to its end, and isn't new the next time.
    private func leaveSeen() {
        guard glanced == opened else { return }
        newFrom = nil
        if let read = unread() { Task { await tell(read) } }
    }

    func markRead() async { if let read = unread() { await tell(read) } }
    private func tell(_ read: (session: String, message: String)) async { _ = try? await rpc.call("reading.set", ["conversation": .string(read.session), "messageId": .string(read.message)]) }
    /// The last message of the open chat, when the server doesn't know yet that it was read.
    private func unread() -> (session: String, message: String)? {
        guard let selected, connected, transcript.snapshot["session"]["id"].string == selected else { return nil }
        let streaming = transcript.snapshot["streamingMessageId"].string
        // Still being written, the last message isn't read yet.
        guard let last = transcript.messages.last(where: { $0["id"].string != streaming })?["id"], readMark != "\(selected) \(last.string)" else { return nil }
        readMark = "\(selected) \(last.string)"
        return (selected, last.string)
    }
    @ObservationIgnored private var readMark = ""

    func saveDraft() {
        guard signedIn, let key = draftKey else { return }
        let content = content
        if key == "new", content.isEmpty, !firstBoxTaken, draftSeen[key] == nil { return }
        if draftSeen[key] ?? .init() != content {
            draftSeen[key] = content
            // A temporary chat about to start is nobody else's business.
            if selected != nil || !ChatHub.of(self).newOptions.temporary { draftDirty.insert(key); drafts.changed(key, content) }
        }
        do { try keep(key, content) } catch {
            // Locked meanwhile, the phone takes nothing down; the box is still there and is saved with the next change.
            if active { self.error = "Could not save the local draft: \(error.localizedDescription)" }
        }
    }
    func clearDrafts() {
        draftSeen = [:]; draftDirty = []; pendingSends = [:]; held = [:]; uncertain = []
        let root = Self.draftFolder
        do { if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) } }
        catch { self.error = error.localizedDescription }
    }
}

extension Notification.Name {
    /// A draft that isn't the open conversation's changed on another device (`object`: its key).
    static let atelierDraftChanged = Notification.Name("atelier.draftChanged")
}
