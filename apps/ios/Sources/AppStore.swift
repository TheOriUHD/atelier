import WidgetKit
import Foundation
import Observation
import UniformTypeIdentifiers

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
    var uncertainDelivery = false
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
    private var buffered: [JSON] = []
    private var reconnectTask: Task<Void, Never>?
    private var active = true
    private var restoring = false
    /// A QR sign-in is in progress: nothing else may take the connection (or try to restore an old sign-in) meanwhile.
    private var pairing = false
    /// The socket may have been closed while the app was in the background: look once when it comes back.
    private var needsCheck = false
    private var pollTask: Task<Void, Never>?
    private var reloadTask: Task<Void, Never>?
    private var pendingSend: (session: String, parts: [JSON], mutation: String)?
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
        try await checkServer(url)
        rpc.connect(url, token: nil)
        let result = try await rpc.call("auth.login", ["username": .string(username), "password": .string(password), "clientKind": .string("mobile")])
        guard !result["token"].string.isEmpty else { throw MobileError.message("The server did not return a sign-in token.") }
        try CredentialStore.save(result["token"].string, server: url.absoluteString)
        address = url.absoluteString; UserDefaults.standard.set(address, forKey: "server")
        try await restore()
    }
    /// Signs in with what a QR code on the person's computer holds: a one-time sign-in they approved there. The addresses are
    /// tried in order; the first server that answers is the one. An account already signed in here is left for the new one.
    func signIn(pairing link: PairingLink) async throws {
        busy = true; defer { busy = false }
        pairing = true
        defer { pairing = false }
        reconnectTask?.cancel()
        var failure: Error = MobileError.message("Can't reach the server in this code. Is this phone on the same network as the computer?")
        for candidate in link.addresses {
            guard let url = try? serverURL(candidate) else { continue }
            do {
                try await checkServer(url)
                if signedIn { leaveAccount() }
                rpc.connect(url, token: nil)
                let result = try await rpc.call("auth.terminalPoll", ["pollToken": .string(link.token), "device": PairingDevice.json])
                guard result["state"].string == "approved", !result["token"].string.isEmpty else {
                    rpc.close()
                    throw PairingExpired()
                }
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
        signedIn = false; connected = false
        sessions = []; transcript = Transcript(); draft = ""; attachments = []; selected = nil
        userName = ""; authStatus = .null; info = .null
    }
    func restore() async throws {
        guard !address.isEmpty, !restoring, !pairing, !connected else { return }
        restoring = true; defer { restoring = false }
        let url = try serverURL(address)
        guard let token = CredentialStore.read(url.absoluteString) else { return }
        try await checkServer(url)
        rpc.connect(url, token: token)
        let status = try await rpc.call("auth.status")
        guard status["user"] != .null else { signedIn = false; connected = false; rpc.close(); throw MobileError.message("Sign in again to this server.") }
        userID = status["user"]["id"].string
        UserDefaults.standard.set(userID, forKey: "userID")
        await announceLaunch()
        userName = status["user"]["name"].string
        UserDefaults.standard.set(userName, forKey: "userName")
        connectionNote = nil
        noteUpdating(nil)
        authStatus = status
        // What the server offers decides what the app shows: asked twice, since one lost answer would hide features until the next sign-in.
        var offered = try? await rpc.call("app.info")
        if offered == nil { offered = try? await rpc.call("app.info") }
        info = offered ?? .null
        signedIn = true; connected = true
        needsCheck = false
        if CredentialStore.read(url.absoluteString) != nil { CredentialStore.setCurrent(url.absoluteString); WidgetCenter.shared.reloadTimelines(ofKind: MadeWidgets.kind) }
        DeveloperOptions.shared.noteAttempt(reset: true)
        startPolling()
        try await refresh()
        if let selected {
            // A chat the server no longer has (a temporary one after the system ended the app, or after a restart of the server)
            // ends here, said plainly, instead of leaving a screen on which everything fails.
            do { try await open(selected) } catch let error where Self.isGone(error) { conversationEnded() }
        }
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
        _ = try? await rpc.call("app.launch", ["install": .string(Self.installID), "launch": .string(Self.launchID)])
        // Reminders and "tomorrow" go by the clock of the device in use. An older server does not know the call.
        _ = try? await rpc.call("account.clock", ["timeZone": .string(TimeZone.current.identifier)])
        await ScheduledHub.shared.load(self)
        await drafts.start()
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
        let text = draft, files = attachments
        selected = nil; project = nil; transcript = Transcript(); artifacts = []; buffered = []
        pendingSend = nil; uncertainDelivery = false
        if let id { sessions.removeAll { $0.id == id } }
        draft = text; attachments = files; modelPicked = false
        ChatHub.of(self).startWithDefault()
        ChatHub.of(self).endedNote = temporary
            ? "That temporary chat has ended and was deleted. This happens when iOS closes the app to free memory or when the server restarts."
            : "That conversation no longer exists."
    }
    private func checkServer(_ url: URL) async throws {
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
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
        let active = try await rpc.call("sessions.list", ["limit": .number(200), "archived": .string("active")]).array.map(Conversation.init)
        // The ones put away until later wait under "Coming back".
        let away = (try? await rpc.call("sessions.list", ["limit": .number(200), "archived": .string("archived")]))?.array.map(Conversation.init).filter { $0.remindAt != nil } ?? []
        sessions = active + away
        models = try await rpc.call("models.list").array
        projects = try await rpc.call("projects.list").array
        let hub = ChatHub.of(self)
        await hub.loadDefaults()
        hub.startWithDefault()
        if selectedModel.isEmpty { selectedModel = hub.defaultModel(mode: "chat", models: models) }
    }
    func open(_ id: String) async throws {
        saveDraft()
        if let previous = selected, previous != id { _ = try await rpc.call("sessions.unsubscribe", ["id": .string(previous)]) }
        let previousDraft = draft
        let sameSession = selected == id
        selected = id; loading = true; buffered = []; arrived = []
        defer { loading = false }
        if !sameSession { newFrom = nil }
        // A server from before this knows nothing: the end, as ever.
        async let read = sameSession ? nil : (try? rpc.call("reading.get", ["conversation": .string(id)]))?["messageId"].stringOrNil
        let snapshot = try await rpc.call("sessions.subscribe", ["id": .string(id)])
        let readTo = await read
        guard selected == id else { return }
        transcript = Transcript(snapshot: snapshot)
        if !sameSession { newFrom = Following.firstUnread(transcript.messages, readTo: readTo); opened += 1 }
        selectedModel = snapshot["session"]["model"].string
        selectedEffort = snapshot["session"]["effort"].string
        for event in buffered where event["seq"].int > transcript.seq {
            if !transcript.apply(event) { buffered = []; loading = false; try await open(id); return }
        }
        buffered = []; loading = false
        artifacts = try await rpc.call("artifacts.list", ["sessionId": .string(id)]).array
        draft = sameSession ? previousDraft : loadDraft()
    }
    func newConversation() {
        saveDraft()
        if let selected { perform { _ = try await self.rpc.call("sessions.unsubscribe", ["id": .string(selected)]) } }
        arrived = []; selected = nil; project = nil; transcript = Transcript(); artifacts = []; attachments = []; newFrom = nil; draft = loadDraft(); modelPicked = false
        ChatHub.of(self).startWithDefault()
        ChatHub.of(self).endedNote = nil
    }
    /// Sends the draft, or `words` instead of it (a suggestion), which then never stand in the box.
    func send(_ words: String? = nil) async throws {
        guard connected, !uncertainDelivery else { throw MobileError.message("Reconnect and check the conversation before sending again.") }
        guard !(words ?? draft).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty else { return }
        busy = true; defer { busy = false }
        await ArtifactStates.shared.settle()
        if selected == nil {
            var params: [String: JSON] = ["mode": .string("chat")]
            if !selectedModel.isEmpty { params["model"] = .string(selectedModel) }
            if let project { params["projectId"] = .string(project) }
            if !selectedEffort.isEmpty { params["effort"] = .string(selectedEffort) }
            let session = try await rpc.call("sessions.create", params)
            let text = draft
            let files = attachments
            try await open(session["id"].string)
            draft = text; attachments = files
        }
        guard let selected else { return }
        let text = words ?? draft
        let parts = attachments + (text.isEmpty ? [] : [.text(text)])
        let sent = (text: text, files: attachments)
        do {
            var params: [String: JSON] = ["sessionId": .string(selected), "parts": .array(parts)]
            if transcript.status != "running" {
                let mutation = UUID().uuidString
                pendingSend = (selected, parts, mutation)
                params["clientMutationId"] = .string(mutation)
            }
            saveDraft()
            // The box empties at once: what the person writes from here on is their next message.
            if words == nil { draft = "" }
            attachments = []
            _ = try await rpc.call(transcript.status == "running" ? "chat.queue" : "chat.send", params)
            pendingSend = nil; saveDraft()
            // The person answered: what came before is no longer new.
            newFrom = nil
        } catch {
            // It didn't go: it comes back into the box, before what was written meanwhile.
            if self.selected == selected {
                draft = draft.isEmpty || sent.text.isEmpty ? sent.text + draft : sent.text + "\n" + draft
                attachments = sent.files + attachments
            }
            if Self.isGone(error) { conversationEnded(); saveDraft(); return }
            // The server was installing an update and refused the message before taking it: nothing reached it, so
            // there is nothing to reconcile; the draft stays and the message says to try again in a few seconds.
            if (error as? MobileError)?.appCode == "updating" { pendingSend = nil; saveDraft(); throw error }
            uncertainDelivery = true; saveDraft(); throw error
        }
    }
    func reconcileSend() async throws {
        guard let selected else { return }
        if let pendingSend, pendingSend.session == selected {
            _ = try await rpc.call("chat.send", ["sessionId": .string(selected), "parts": .array(pendingSend.parts), "clientMutationId": .string(pendingSend.mutation)])
            self.pendingSend = nil; draft = ""; attachments = []; saveDraft()
        }
        try await open(selected)
        uncertainDelivery = false
    }
    func respond(_ answer: JSON) async throws {
        guard let selected, transcript.pending != .null, connected else { return }
        _ = try await rpc.call("chat.respond", ["sessionId": .string(selected), "interactionId": transcript.pending["id"], "answer": answer])
        try await open(selected)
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

    func upload(_ data: Data, name: String, mime: String) async throws {
        attachments.append(try await uploadFile(data, name: name, mime: mime))
    }
    func upload(_ url: URL) async throws {
        let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size <= 32 * 1024 * 1024 else { throw MobileError.message("Attachments are limited to 32 MB each.") }
        try await upload(Data(contentsOf: url), name: url.lastPathComponent, mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
    }
    func lifecycle(active: Bool) {
        self.active = active
        saveDraft()
        if !active, leftAt == nil, let selected, readMark.hasPrefix("\(selected) ") { leftAt = (selected, String(readMark.dropFirst(selected.count + 1))) }
        if active {
            Task { await resumed() }
            startPolling()
        } else {
            // Nothing runs in the background. The socket is left as it is: the system keeps it or closes it, and the app
            // finds out when it comes back, so a short trip to another app never shows a "reconnecting" banner.
            reconnectTask?.cancel(); reloadTask?.cancel(); pollTask?.cancel(); pollTask = nil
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
            if !connected { connected = true }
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

    func reconnectNow() async {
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
        _ = try await rpc.call("auth.logout")
        PhoneKey.forget(); CredentialStore.setCurrent(nil); WidgetCenter.shared.reloadAllTimelines()
        CredentialStore.remove(address); clearDrafts(); rpc.close(); signedIn = false; connected = false; ScheduledHub.shared.clear()
        sessions = []; transcript = Transcript(); draft = ""; attachments = []; selected = nil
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
        if method == "auth.signedOut" { signedIn = false; connected = false; return }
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
            do { try await Task.sleep(for: .milliseconds(100)); try await open(selected) }
            catch { self.error = error.localizedDescription }
        }
    }
    /// Connects again without an alert: the banner says it is reconnecting, and this keeps trying.
    func reconnectQuietly() async {
        do { try await restore() } catch is CancellationError { return } catch {
            connectionNote = error is MobileError ? error.localizedDescription : nil
            scheduleReconnect()
        }
    }

    private func scheduleReconnect() {
        guard active, signedIn else { return }
        reconnectTask?.cancel()
        reconnectTask = Task {
            for delay in DeveloperOptions.shared.backoffDelays {
                do { try await Task.sleep(for: .seconds(delay)); try Task.checkCancellation(); DeveloperOptions.shared.noteAttempt(); try await restore(); return }
                catch is CancellationError { return } catch { self.connectionNote = error is MobileError ? error.localizedDescription : nil }
            }
        }
    }
    // MARK: drafts

    /// The box on screen, by the name it has on every device: `new` or `session:<id>`. Nil in a temporary chat, which keeps nothing.
    private var draftKey: String? {
        guard transcript.snapshot["session"]["temporary"] == .null else { return nil }
        return selected.map { "session:\($0)" } ?? "new"
    }
    private var draftURL: URL? { draftKey.map(draftURL(for:)) }
    private static var draftFolder: URL { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!.appending(path: "Drafts") }
    private var draftOwner: String { address + "|" + userID + "|" }
    private func draftURL(for key: String) -> URL {
        let id = key.hasPrefix("session:") ? String(key.dropFirst(8)) : key
        return Self.draftFolder.appending(path: Data((draftOwner + id).utf8).base64EncodedString().replacingOccurrences(of: "/", with: "_"))
    }
    /// What each box held when it was last saved, shown or loaded: only a change by the person is news for the other devices.
    @ObservationIgnored private var draftSeen: [String: DraftSync.Content] = [:]
    @ObservationIgnored private var draftDirty: Set<String> = []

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
        writeDraft(key, content)
        drafts.changed(key, content)
    }
    private func writeDraft(_ key: String, _ content: DraftSync.Content) {
        try? FileManager.default.createDirectory(at: Self.draftFolder, withIntermediateDirectories: true)
        let record: [String: JSON] = ["text": .string(content.text), "attachments": .array(content.attachments), "uncertain": .bool(false), "dirty": .bool(draftDirty.contains(key))]
        try? JSONEncoder().encode(JSON.object(record)).write(to: draftURL(for: key), options: [.atomic, .completeFileProtection])
    }

    /// Every draft kept on this device for this person, with whether the server has it.
    private func storedDrafts() -> [String: DraftSync.Record] {
        var found: [String: DraftSync.Record] = [:]
        for file in (try? FileManager.default.contentsOfDirectory(at: Self.draftFolder, includingPropertiesForKeys: nil)) ?? [] {
            guard let name = Data(base64Encoded: file.lastPathComponent.replacingOccurrences(of: "_", with: "/")).map({ String(decoding: $0, as: UTF8.self) }), name.hasPrefix(draftOwner),
                  let data = try? Data(contentsOf: file), let record = try? JSONDecoder().decode(JSON.self, from: data) else { continue }
            let id = String(name.dropFirst(draftOwner.count)), key = id == "new" || id.contains(":") ? id : "session:\(id)"
            // One on its way to the server is that message, not a draft.
            guard record["pending"] == .null, !record["uncertain"].bool else { continue }
            let content = DraftSync.Content(text: record["text"].string, attachments: record["attachments"].array)
            // Kept by an earlier version of the app, which told nobody.
            found[key] = DraftSync.Record(content: content, dirty: record["dirty"] == .null ? !content.isEmpty : record["dirty"].bool)
        }
        return found
    }
    /// Typed or sent on another device.
    private func showDraft(_ key: String, _ content: DraftSync.Content) {
        guard !draftDirty.contains(key) else { return }
        guard key == draftKey else {
            draftSeen[key] = content
            writeDraft(key, content)
            NotificationCenter.default.post(name: .atelierDraftChanged, object: key)
            return
        }
        guard pendingSend == nil, !uncertainDelivery, !busy else { return }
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
        if key == draftKey { saveDraft() } else if let content = draftSeen[key] { writeDraft(key, content) }
    }

    /// The end of the conversation was on screen: every device opens it from here on.
    func markRead() async {
        guard let selected, connected, transcript.snapshot["session"]["id"].string == selected else { return }
        let streaming = transcript.snapshot["streamingMessageId"].string
        // Still being written, the last message isn't read yet.
        guard let last = transcript.messages.last(where: { $0["id"].string != streaming })?["id"], readMark != "\(selected) \(last.string)" else { return }
        readMark = "\(selected) \(last.string)"
        _ = try? await rpc.call("reading.set", ["conversation": .string(selected), "messageId": last])
    }
    @ObservationIgnored private var readMark = ""

    func saveDraft() {
        guard signedIn, let key = draftKey, let url = draftURL else { return }
        let content = DraftSync.Content(text: draft, attachments: attachments)
        if draftSeen[key] ?? .init() != content {
            draftSeen[key] = content
            // A temporary chat about to start is nobody else's business.
            if selected != nil || !ChatHub.of(self).newOptions.temporary { draftDirty.insert(key); drafts.changed(key, content) }
        }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            var record: [String: JSON] = ["text": .string(draft), "attachments": .array(attachments), "uncertain": .bool(uncertainDelivery), "dirty": .bool(draftDirty.contains(key))]
            if let pendingSend, pendingSend.session == selected {
                record["pending"] = .object(["session": .string(pendingSend.session), "parts": .array(pendingSend.parts), "mutation": .string(pendingSend.mutation)])
            }
            try JSONEncoder().encode(JSON.object(record)).write(to: url, options: [.atomic, .completeFileProtection])
            var resource = URLResourceValues(); resource.isExcludedFromBackup = true
            var directory = url.deletingLastPathComponent(); try directory.setResourceValues(resource)
        } catch { self.error = "Could not save the local draft: \(error.localizedDescription)" }
    }
    private func loadDraft() -> String {
        attachments = []; pendingSend = nil; uncertainDelivery = false
        guard let key = draftKey, let url = draftURL, let data = try? Data(contentsOf: url) else { return "" }
        guard let record = try? JSONDecoder().decode(JSON.self, from: data) else { return String(data: data, encoding: .utf8) ?? "" }
        attachments = record["attachments"].array
        draftSeen[key] = DraftSync.Content(text: record["text"].string, attachments: attachments)
        if record["dirty"].bool { draftDirty.insert(key) }
        uncertainDelivery = record["uncertain"].bool
        let pending = record["pending"]
        if pending["session"].string == selected, UUID(uuidString: pending["mutation"].string) != nil {
            pendingSend = (pending["session"].string, pending["parts"].array, pending["mutation"].string)
            uncertainDelivery = true
        }
        return record["text"].string
    }
    func clearDrafts() {
        draftSeen = [:]; draftDirty = []
        let root = Self.draftFolder
        do { if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) } }
        catch { self.error = error.localizedDescription }
    }
}

extension Notification.Name {
    /// A draft that isn't the open conversation's changed on another device (`object`: its key).
    static let atelierDraftChanged = Notification.Name("atelier.draftChanged")
}
