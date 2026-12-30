import GameController
import WidgetKit
import SwiftUI
import Observation
import UniformTypeIdentifiers

/// What the chat screens share beyond `AppStore`: the person's groups, settings and connectors, the live extras of the
/// open conversation (co-op presence, reactions, partial tool input) and the images the app has already fetched. One per
/// store. It listens to the server's events by wrapping the connection's handler, so `AppStore` keeps working as it is.
@MainActor @Observable final class ChatHub {
    private static var hubs: [ObjectIdentifier: ChatHub] = [:]

    static func of(_ store: AppStore) -> ChatHub {
        if let hub = hubs[ObjectIdentifier(store)], hub.store === store { return hub }
        let hub = ChatHub(store: store)
        hubs[ObjectIdentifier(store)] = hub
        return hub
    }

    @ObservationIgnored private weak var store: AppStore?

    // MARK: the list's own state

    var listLoaded = false
    /// Why the conversation the person was in is gone (a temporary chat the system or the server ended), shown on the new-chat page.
    var endedNote: String?
    /// Why the conversation the person tried to open did not open.
    var openError: String?
    var listError: String?
    var refreshing = false

    // MARK: shell data

    var groups: [JSON] = []
    var settings: JSON = .null
    var prefs: JSON = .null
    var mcp: [JSON] = []
    var imageModels: [JSON] = []
    var workspaces: [JSON] = []
    var slash: [JSON] = []
    var savedPrompts: [JSON] = []
    /// Archived Code sessions, when the list's view options show them.
    var archivedCode: [Conversation] = []
    var shellLoaded = false

    /// Why the person is looking at the sign-in screen again, when the server ended their sign-in.
    var signedOutMessage: String?

    // MARK: the open conversation's extras

    var presence: [String: [JSON]] = [:]
    var typing: [String: [String: Date]] = [:]
    var reactions: [String: [String: [JSON]]] = [:]
    var suggestion: [String: String] = [:]
    var limitWarning: [String: JSON] = [:]
    var hostAway: [String: Bool] = [:]
    /// Tool input as it streams in, by `messageId:index`.
    var toolInputs: [String: String] = [:]
    /// How a reply ended, for the replies that finished while this screen watched (the snapshot's copy lacks it).
    var stopReasons: [String: String] = [:]
    /// Bumped when a conversation's side chats change, so open lists read again.
    var sideChatTick: [String: Int] = [:]
    /// `coop.state` of the shared conversations that were opened, by session id.
    var coop: [String: JSON] = [:]
    /// A side chat's own conversation, and the one it was started beside.
    var sideChatParent: [String: String] = [:]

    private init(store: AppStore) {
        self.store = store
        let previous = store.rpc.event
        store.rpc.event = { [weak self] method, value in
            let passed = self?.intercept(method, value) ?? value
            previous?(method, passed)
        }
    }

    // MARK: events

    private func intercept(_ method: String, _ value: JSON) -> JSON {
        switch method {
        case "auth.signedOut": signedOutMessage = "Your sign-in ended. Sign in again to carry on."
        case "groups.changed": groups = value.array
        case "prefs.changed": prefs = value; ReplyLook.take(value); if store?.draft.isEmpty == true { startWithDefault() }
        case "settings.changed": settings = value["effective"]
        case "mcp.changed": mcp = value.array
        case "savedPrompts.changed": savedPrompts = value.array
        case "imageModels.changed": imageModels = value.array
        case "workspaces.changed": workspaces = value.array
        case "models.changed": store?.models = value.array
        case "projects.changed": Task { await reloadProjects() }
        case "widgets.changed": WidgetStage.changed(); WidgetCenter.shared.reloadTimelines(ofKind: MadeWidgets.kind)
        case "practice.changed": if let store { Task { await PracticeHub.shared.load(store) } }
        case "decisions.changed": if let store { Task { await DecideModel.shared.load(store) } }
        case "sideChats.changed": sideChatTick[value["sessionId"].string, default: 0] += 1
        case "session.event": return sessionEvent(value)
        case "dictation.update": dictationListener?(value)
        default: break
        }
        return value
    }

    /// Notes what `AppStore` ignores, and turns the events it would answer with a full reload into quiet ones.
    private func sessionEvent(_ value: JSON) -> JSON {
        let id = value["sessionId"].string
        let event = value["event"]
        let quiet = value.setting("event", .object(["type": .string("tool_progress")]))
        switch event["type"].string {
        case "delta" where event["kind"].string == "tool_input":
            toolInputs["\(event["messageId"].string):\(event["index"].int)", default: ""] += event["text"].string
            return quiet
        case "message":
            let message = event["message"]["id"].string
            toolInputs = toolInputs.filter { !$0.key.hasPrefix("\(message):") }
            if event["message"]["role"].string == "user" { outgoing = nil }
        case "outbox": outgoing = nil
        case "done":
            let reason = event["stopReason"].string
            if !reason.isEmpty { stopReasons[event["messageId"].string] = reason }
        case "presence": presence[id] = event["participants"].array; Task { await loadCoop(id) }
        case "typing": typing[id, default: [:]][event["participantId"].string] = .now
        // Kept as "" when it is taken back: the snapshot may still hold the old one.
        case "suggestion": suggestion[id] = event["text"].string
        case "limit_warning": limitWarning[id] = event["warning"] == .null ? nil : event["warning"]
        case "host_away": hostAway[id] = event["away"].bool; return quiet
        case "reaction":
            var byMessage = reactions[id] ?? [:]
            byMessage[event["messageId"].string] = ChatReactions.applying(byMessage[event["messageId"].string] ?? [], participant: event["participantId"].string, emoji: event["emoji"].string, on: event["on"].bool)
            reactions[id] = byMessage
        default: break
        }
        return value
    }

    // MARK: loading

    /// Everything the lists and the message box need besides the conversation itself. Each part is optional: an older
    /// server that lacks one just leaves it empty.
    func loadShell() async {
        guard let store else { return }
        if let value = try? await store.rpc.call("groups.list") { groups = value.array }
        if let value = try? await store.rpc.call("settings.get") { settings = value["effective"] }
        if let value = try? await store.rpc.call("prefs.get") { prefs = value; ReplyLook.take(value) }
        startWithDefault()
        if let value = try? await store.rpc.call("mcp.status") { mcp = value.array }
        if let value = try? await store.rpc.call("imageModels.list") { imageModels = value.array }
        if let value = try? await store.rpc.call("workspaces.list") { workspaces = value.array }
        if let value = try? await store.rpc.call("slash.list", [:]) { slash = value.array }
        if let value = try? await store.rpc.call("dictation.status"), value != .null { dictationOn = value["enabled"].bool }
        await loadSavedPrompts()
        shellLoaded = true
    }

    /// What decides the model of a new conversation, before the page for one shows a model at all.
    func loadDefaults() async {
        guard let store else { return }
        if prefs == .null, let value = try? await store.rpc.call("prefs.get") { prefs = value; ReplyLook.take(value) }
        if settings == .null, let value = try? await store.rpc.call("settings.get") { settings = value["effective"] }
    }

    func loadSavedPrompts() async {
        if let value = try? await store?.rpc.call("savedPrompts.list") { savedPrompts = value.array }
    }

    /// The conversation list again: the one pull to refresh, a retry and the first load use.
    func reloadAll() async {
        guard let store else { return }
        #if DEBUG
        if Launch.value("--state") == "loading" { if Demo.requested == "home" { store.sessions = [] }; return }
        #endif
        refreshing = true
        defer { refreshing = false }
        do {
            try await store.refresh()
            listLoaded = true
            listError = nil
        } catch is CancellationError {
            return
        } catch {
            listError = ChatError.text(error)
        }
        await loadShell()
    }

    /// `coop.state` of a shared conversation (null for one nobody else is in).
    func loadCoop(_ id: String) async {
        guard let store, let state = try? await store.rpc.call("coop.state", ["sessionId": .string(id)]) else { return }
        coop[id] = state == .null ? nil : state
    }

    func reloadProjects() async {
        guard let store, let value = try? await store.rpc.call("projects.list") else { return }
        store.projects = value.array
    }

    // MARK: derived

    var providerNames: [String: String] {
        Dictionary(settings["providers"].array.map { ($0["id"].string, $0["name"].string) }, uniquingKeysWith: { first, _ in first })
    }
    var webSearchOn: Bool { settings["capabilities"]["webSearch"]["enabled"].bool }
    var imageGenerationOn: Bool { settings["imageGeneration"]["enabled"].bool }
    var ultracodeOn: Bool { settings["ultracode"]["enabled"] == .null ? true : settings["ultracode"]["enabled"].bool }
    var temporaryMode: String { prefs["privacy"]["temporaryChats"].stringOrNil ?? "private" }
    var callMe: String { prefs["callMe"].string }
    var thinkingDefault: Bool { prefs["thinking"] == .null ? true : prefs["thinking"].bool }
    var sidebarGrouping: ChatGrouping { ChatGrouping(rawValue: prefs["sidebar"]["groupBy"].string) ?? .folder }
    var sidebarSorting: ChatSorting { ChatSorting(rawValue: prefs["sidebar"]["sortBy"].string) ?? .activity }
    var showEmptyGroups: Bool { prefs["sidebar"]["showEmptyGroups"].bool }
    var rememberLastModel: Bool { prefs["models"]["rememberLast"] == .null ? true : prefs["models"]["rememberLast"].bool }

    /// Image models that make pictures (not clips or sound), visible ones only.
    var pictureModels: [JSON] {
        imageModels.filter { !$0["hidden"].bool && ($0["kind"].string.isEmpty || $0["kind"].string == "image" || $0["kinds"].array.map(\.string).contains("image")) }
    }

    /// Gives the page for a new conversation its model, unless the person has already chosen one there.
    func startWithDefault() {
        guard let store, store.selected == nil, !store.modelPicked, prefs != .null || settings != .null else { return }
        let model = defaultModel(mode: "chat", models: store.models)
        guard !model.isEmpty, model != store.selectedModel else { return }
        store.selectedModel = model
        store.selectedEffort = ""
    }

    /// The model a new conversation in `mode` starts with: the person's own pick, the server's default (Code follows the one
    /// for chats until it has its own), else the first.
    func defaultModel(mode: String, models: [JSON]) -> String {
        let usable = models.filter { !$0["hidden"].bool && $0["available"] != .bool(false) }
        let preferred = prefs["models"][mode == "code" ? "code" : "chat"].string
        if usable.contains(where: { $0["ref"].string == preferred }) { return preferred }
        let defaults = settings["models"]["defaults"]
        let fallback = (mode == "code" ? defaults["code"].stringOrNil : nil) ?? defaults["chat"].string
        if usable.contains(where: { $0["ref"].string == fallback }) { return fallback }
        return (usable.first { $0["personal"] == .null } ?? usable.first)?["ref"].string ?? ChatModels.starting(models)
    }

    // MARK: preferences

    /// Saves one preference, as the desktop does (`prefs.set`), and keeps the local copy.
    func setPref(_ path: [String], _ value: JSON) async {
        guard let store else { return }
        do {
            prefs = try await store.rpc.call("prefs.set", ["path": .array(path.map(JSON.string)), "value": value])
        } catch { /* A preference that did not save is not worth an alert: the choice still holds on this screen. */ }
    }

    // MARK: attachments

    var thumbnails: [String: UIImage] = [:]
    /// Files being uploaded right now, by name.
    /// Files on their way to the server, in the order they were added: each shows in the message box as it will look.
    var uploading: [ChatUpload] = []
    /// How many uploads have failed so far: a message waiting for its files checks this before it goes.
    var uploadFailures = 0
    func uploads(in box: String) -> [ChatUpload] { uploading.filter { $0.box == box } }
    /// Send was tapped before the message could go: it goes by itself.
    var waiting: ChatWaiting?
    /// What to do about it now; nil when nothing waits.
    var waitingStep: ChatWaiting.Step? {
        guard let store, let waiting else { return nil }
        return ChatWaiting.step(box: waiting.box, shown: store.box, uploading: !uploads(in: waiting.box).isEmpty, failed: uploadFailures != waiting.failures, ready: store.isReady(waiting.box))
    }
    /// Only one waits. The first message of a new chat that is called off, or makes room for another, is in its box again.
    func wait(for new: ChatWaiting?) {
        if waiting?.box == "new", new?.box != "new" { store?.giveBack("new") }
        waiting = new
    }
    /// A message the server hasn't confirmed, for the page to show.
    var onItsWay: ChatStarting? {
        store?.onItsWay.map { ChatStarting(text: $0.text, parts: $0.attachments.filter { $0["type"].string != "context" }.map(ChatStarting.part(for:))) }
    }
    @ObservationIgnored var lastSend = Date.distantPast
    /// The box is to take the cursor, with a keyboard on the table: any box, or the one of the chat that is about to open.
    enum Focus { case any, docked }
    var focusWanted: Focus?
    /// Puts the cursor into the box of the page that is open, if there is a keyboard with keys: the one on the glass must not come
    /// up unasked. Not while something lies over the page, which may want the keys itself.
    func takeCursor() {
        guard let store else { return }
        let box = store.box
        Task {
            // The menu or the panel it was chosen in is still going away.
            try? await Task.sleep(for: .milliseconds(350))
            guard GCKeyboard.coalesced != nil, store.box == box, store.transcript.pending == .null, !OpenSheets.any else { return }
            focusWanted = .any
        }
    }
    /// Messages being edited, by id, until the server has the new version or the person cancels.
    @ObservationIgnored var edits: [String: String] = [:]
    /// The message being edited in its bubble. The message box is out of the way meanwhile.
    var editing: String?
    /// Counts the edited messages that went out: the page then goes to the new answer.
    var edited = 0
    /// The artifact that was tapped and is on its way.
    var opening: String?
    @ObservationIgnored fileprivate var stopping: Set<String> = []
    /// Whether dictation has a speech service on this server (the microphone is hidden when it has none).
    var dictationOn = true
    /// The first message of a conversation that is being created, kept on screen until the conversation shows it.
    var starting: ChatStarting?
    /// A message on its way to a conversation that is open: it shows at once, until the server says it has it.
    var outgoing: ChatStarting?
    /// The reply that is being answered anew: it leaves the page at once, not when the new one's first words arrive.
    var retrying: String?

    // MARK: how long the connection has been missing

    /// 0: connecting, nothing to say yet (only the placeholder rows); 1: taking a while, a quiet line with Retry;
    /// 2: not connected, the banner that says so.
    var linkStage = 0
    /// Whether this run of the app has been connected: after that a lost connection is news sooner.
    private(set) var hasConnected = false

    /// Follows the connection: while it is missing, moves through the stages as the seconds pass. Cancelled and started
    /// again whenever the connection changes.
    func watchLink(connected: Bool) async {
        linkStage = 0
        if connected { hasConnected = true; return }
        let options = DeveloperOptions.shared
        do {
            if hasConnected {
                try await Task.sleep(for: .seconds(options.reconnectingAfter))
                linkStage = 2
            } else {
                try await Task.sleep(for: .seconds(options.stillConnectingAfter))
                linkStage = 1
                try await Task.sleep(for: .seconds(max(1, options.cantReachAfter - options.stillConnectingAfter)))
                linkStage = 2
            }
        } catch { return }
    }
    /// Where the words the server hears while someone dictates are delivered (the dictation in progress sets it).
    @ObservationIgnored var dictationListener: ((JSON) -> Void)?

    func clearCaches() {
        thumbnails = [:]
        ChatBlobs.shared.clear()
        presence = [:]; typing = [:]; reactions = [:]; suggestion = [:]; limitWarning = [:]; toolInputs = [:]; stopReasons = [:]; outgoing = nil; retrying = nil
        // Signed out. Clearing only the pictures takes nothing from the person.
        if store?.signedIn != true { waiting = nil; edits = [:]; starting = nil }
        PracticeHub.shared.clear(); DecideModel.shared.clear()
        groups = []; savedPrompts = []; archivedCode = []; listLoaded = false; listError = nil; shellLoaded = false
    }
}

// MARK: - Reactions

enum ChatReactions {
    static let all = ["👍", "❤️", "😂", "🎉", "🤔", "👀", "🔥", "🚀"]

    static func applying(_ list: [JSON], participant: String, emoji: String, on: Bool) -> [JSON] {
        let others = (list.first { $0["emoji"].string == emoji }?["participants"].array ?? []).filter { $0.string != participant }
        let participants = on ? others + [.string(participant)] : others
        let rest = list.filter { $0["emoji"].string != emoji }
        return participants.isEmpty ? rest : rest + [.obj(["emoji": .string(emoji), "participants": .array(participants)])]
    }
}

// MARK: - Blobs (images, documents, clips and sounds the server keeps)

/// Fetches a file by its hash with the person's sign-in, once, and keeps it for as long as the app runs.
@MainActor final class ChatBlobs {
    static let shared = ChatBlobs()
    private let images = NSCache<NSString, UIImage>()
    /// A smaller copy of a picture this phone just sent, so the message shows it at once and in its final shape while the
    /// full one is still to be fetched.
    private let previews = NSCache<NSString, UIImage>()
    private var running: [String: Task<URL, Error>] = [:]

    private var folder: URL {
        FileManager.default.temporaryDirectory.appending(path: "AtelierBlobs", directoryHint: .isDirectory)
    }

    nonisolated static func extensionFor(mime: String, name: String = "") -> String {
        let fromName = URL(fileURLWithPath: name).pathExtension
        if !fromName.isEmpty { return fromName }
        return UTType(mimeType: mime)?.preferredFilenameExtension ?? "bin"
    }

    func clear() {
        images.removeAllObjects()
        previews.removeAllObjects()
        running.values.forEach { $0.cancel() }
        running = [:]
        try? FileManager.default.removeItem(at: folder)
    }

    /// The file for a blob (downloaded the first time).
    func file(sha: String, mime: String, name: String = "", server: String) async throws -> URL {
        guard sha.count == 64, sha.allSatisfy(\.isHexDigit) else { throw MobileError.message("This file's reference is not valid.") }
        let destination = folder.appending(path: sha).appendingPathExtension(Self.extensionFor(mime: mime, name: name))
        if FileManager.default.fileExists(atPath: destination.path) { return destination }
        if let task = running[sha] { return try await task.value }
        let task = Task<URL, Error> {
            let url = try serverURL(server)
            guard let token = CredentialStore.read(server) else { throw MobileError.message("Sign in to open this file.") }
            var request = URLRequest(url: url.appending(path: "api/blobs/\(sha)"))
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            let (temporary, response) = try await session.download(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw MobileError.message("This file is not available any more.") }
            try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.moveItem(at: temporary, to: destination)
            try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
            return destination
        }
        running[sha] = task
        defer { running[sha] = nil }
        return try await task.value
    }

    func image(sha: String, mime: String, server: String) async throws -> UIImage {
        if let cached = images.object(forKey: sha as NSString) { return cached }
        let url = try await file(sha: sha, mime: mime, server: server)
        guard let image = UIImage(contentsOfFile: url.path) else { throw MobileError.message("This picture could not be opened.") }
        images.setObject(image, forKey: sha as NSString)
        return image
    }

    func cachedImage(sha: String) -> UIImage? { images.object(forKey: sha as NSString) }
    func preview(sha: String) -> UIImage? { previews.object(forKey: sha as NSString) }
    func setPreview(_ image: UIImage, sha: String) { previews.setObject(image, forKey: sha as NSString) }

    #if DEBUG
    /// Demo screens show pictures without a server.
    func seed(sha: String, image: UIImage) { images.setObject(image, forKey: sha as NSString) }
    #endif
}

// MARK: - Remote actions

/// Every call the chat screens make on a conversation, in one place: each is a plain async function that throws the
/// server's own error, so a screen shows it with `store.attempt` and a test can run it against a real server.
@MainActor enum ChatActions {
    @discardableResult
    static func update(_ store: AppStore, _ id: String, _ patch: [String: JSON]) async throws -> JSON {
        var params = patch
        params["id"] = .string(id)
        return try await store.rpc.call("sessions.update", params)
    }

    static func rename(_ store: AppStore, _ id: String, to title: String) async throws {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        try await update(store, id, ["title": .string(String(trimmed.prefix(200)))])
    }

    static func setPinned(_ store: AppStore, _ id: String, _ pinned: Bool) async throws { try await update(store, id, ["pinned": .bool(pinned)]) }
    static func setArchived(_ store: AppStore, _ id: String, _ archived: Bool) async throws { try await update(store, id, ["archived": .bool(archived)]) }
    static func setUnread(_ store: AppStore, _ id: String) async throws { try await update(store, id, ["unread": .bool(true)]) }
    static func markSeen(_ store: AppStore, _ id: String) async throws { _ = try await store.rpc.call("sessions.markSeen", ["id": .string(id)]) }
    static func move(_ store: AppStore, _ id: String, toProject project: String?) async throws { try await update(store, id, ["projectId": project.map(JSON.string) ?? .null]) }
    static func move(_ store: AppStore, _ id: String, toGroup group: String?) async throws { try await update(store, id, ["groupId": group.map(JSON.string) ?? .null]) }

    static func fork(_ store: AppStore, _ id: String) async throws -> String {
        try await store.rpc.call("sessions.fork", ["id": .string(id)])["id"].string
    }

    static func delete(_ store: AppStore, _ id: String) async throws {
        _ = try await store.rpc.call("sessions.delete", ["id": .string(id)])
        store.sessions.removeAll { $0.id == id }
    }

    /// Turns a temporary chat into an ordinary one: from now on it is in the list and is not deleted when left.
    static func keep(_ store: AppStore, _ id: String) async throws {
        let kept = try await store.rpc.call("sessions.keep", ["id": .string(id)])
        let session = Conversation(raw: kept)
        if let index = store.sessions.firstIndex(where: { $0.id == id }) { store.sessions[index] = session } else { store.sessions.insert(session, at: 0) }
        // The open conversation's own copy says it is ordinary now too (its draft is saved from here on).
        if store.selected == id, case .object(var snapshot) = store.transcript.snapshot {
            snapshot["session"] = kept
            store.transcript.snapshot = .object(snapshot)
        }
    }

    static func leaveCoop(_ store: AppStore, _ id: String) async throws {
        _ = try await store.rpc.call("coop.leave", ["sessionId": .string(id)])
        store.sessions.removeAll { $0.id == id }
    }

    static func createGroup(_ store: AppStore, _ hub: ChatHub, name: String) async throws -> JSON {
        let group = try await store.rpc.call("groups.create", ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines))])
        if !hub.groups.contains(where: { $0["id"] == group["id"] }) { hub.groups.append(group) }
        return group
    }

    static func renameGroup(_ store: AppStore, _ hub: ChatHub, id: String, name: String) async throws {
        let group = try await store.rpc.call("groups.update", ["id": .string(id), "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines))])
        if let index = hub.groups.firstIndex(where: { $0["id"].string == id }) { hub.groups[index] = group }
    }

    static func collapseGroup(_ store: AppStore, _ hub: ChatHub, id: String, collapsed: Bool) async throws {
        if let index = hub.groups.firstIndex(where: { $0["id"].string == id }) { hub.groups[index] = hub.groups[index].setting("collapsed", .bool(collapsed)) }
        do {
            _ = try await store.rpc.call("groups.update", ["id": .string(id), "collapsed": .bool(collapsed)])
        } catch {
            if let index = hub.groups.firstIndex(where: { $0["id"].string == id }) { hub.groups[index] = hub.groups[index].setting("collapsed", .bool(!collapsed)) }
            throw error
        }
    }

    static func deleteGroup(_ store: AppStore, _ hub: ChatHub, id: String) async throws {
        _ = try await store.rpc.call("groups.delete", ["id": .string(id)])
        hub.groups.removeAll { $0["id"].string == id }
        try await store.refresh()
    }

    // conversation

    static func retry(_ store: AppStore, _ messageId: String) async throws {
        let hub = ChatHub.of(store)
        // Asked from the person's own message, it is the reply below it that goes.
        let messages = Branching.resolve(messages: store.transcript.messages, siblings: store.transcript.snapshot["siblings"]).messages
        hub.retrying = messages.firstIndex { $0["id"].string == messageId }.flatMap { at in
            messages[at]["role"].string == "user" ? messages[(at + 1)...].first?["id"].string : messageId
        }
        do { try await store.action("chat.retry", extra: ["messageId": .string(messageId)]) } catch { hub.retrying = nil; throw error }
    }
    /// What was waiting in line goes back into the box, as on the desktop: the server hands it to whoever stops.
    static func stop(_ store: AppStore) async throws {
        let hub = ChatHub.of(store)
        guard let id = store.selected, hub.stopping.insert(id).inserted else { return }
        defer { hub.stopping.remove(id) }
        let waiting = handedBack(store.transcript.snapshot["outbox"].array, coop: hub.coop[id] ?? .null)
        _ = try await store.rpc.call("chat.stop", ["sessionId": .string(id)])
        if !waiting.isEmpty { store.changeBox("session:\(id)") { waiting.joined(after: $0) } }
    }
    /// In a shared conversation only one's own: the others' messages stay in line.
    static func handedBack(_ outbox: [JSON], coop: JSON) -> DraftSync.Content {
        let me = coop["me"].string, host = coop["role"].string == "host"
        return outbox.filter { coop == .null || ($0["author"].string.isEmpty ? host : $0["author"].string == me) }
            .reduce(DraftSync.Content()) { DraftSync.Content.of(parts: $1["parts"].array).joined(after: $0) }
    }
    static func carryOn(_ store: AppStore) async throws { try await store.action("chat.continue") }

    /// The same question answered again by another model, as a new version of the reply.
    static func retry(_ store: AppStore, _ messageId: String, with model: String) async throws {
        guard let id = store.selected else { return }
        try await update(store, id, ["model": .string(model)])
        store.selectedModel = model
        try await retry(store, messageId)
    }

    static func edit(_ store: AppStore, messageId: String, parts: [JSON]) async throws {
        try await store.action("chat.edit", extra: ["messageId": .string(messageId), "parts": .array(parts)])
    }

    static func switchBranch(_ store: AppStore, to messageId: String) async throws {
        try await store.action("chat.switchBranch", extra: ["messageId": .string(messageId)])
        if let id = store.selected { do { try await store.open(id) } catch let error where AppStore.isGone(error) { store.conversationEnded() } }
    }

    static func react(_ store: AppStore, messageId: String, emoji: String, on: Bool) async throws {
        try await store.action("chat.react", extra: ["messageId": .string(messageId), "emoji": .string(emoji), "on": .bool(on)])
    }

    static func secondOpinion(_ store: AppStore, messageId: String, model: String) async throws {
        try await store.action("chat.secondOpinion", extra: ["messageId": .string(messageId), "model": .string(model)])
    }

    static func compact(_ store: AppStore, focus: String = "") async throws {
        var extra: [String: JSON] = [:]
        if !focus.isEmpty { extra["focus"] = .string(focus) }
        do { try await store.action("chat.compact", extra: extra) }
        catch {
            // The server answers "Internal error" when there is nothing yet to summarize.
            if error.localizedDescription == "Internal error" { throw MobileError.message("There is nothing to summarize yet.") }
            throw error
        }
    }

    static func sendNow(_ store: AppStore, id: String) async throws { try await store.action("chat.sendNow", extra: ["id": .string(id)]) }

    /// Takes a waiting message back: its text goes into the message box and its files become attachments again.
    static func takeBack(_ store: AppStore, id: String) async throws {
        guard let session = store.selected else { return }
        let result = try await store.rpc.call("chat.unqueue", ["sessionId": .string(session), "id": .string(id)])
        store.changeBox("session:\(session)") { DraftSync.Content.of(parts: result["parts"].array).joined(after: $0) }
    }

    static func contextBreakdown(_ store: AppStore) async throws -> JSON {
        try await store.rpc.call("chat.contextBreakdown", ["sessionId": .string(store.selected ?? "")])
    }

    // side chats

    static func startSideChat(_ store: AppStore, question: String?) async throws -> String {
        var params: [String: JSON] = ["sessionId": .string(store.selected ?? "")]
        if let question, !question.isEmpty { params["question"] = .string(question) }
        return try await store.rpc.call("sideChats.start", params)["id"].string
    }

    static func sideChats(_ store: AppStore, of session: String) async throws -> [JSON] {
        try await store.rpc.call("sideChats.list", ["sessionId": .string(session)]).array
    }

    // loops

    static func runLoop(_ store: AppStore, args: String) async throws -> String {
        guard let session = store.selected else { return "" }
        switch ChatLoop.parse(args) {
        case .error(let message): throw MobileError.message(message)
        case .list: return "Loops run in the background. Stop them with /loop stop."
        case .stop(let target):
            let result = try await store.rpc.call("loops.stop", ["sessionId": .string(session), "target": target.map(JSON.string) ?? .null])
            let stopped = result["stopped"].int
            if stopped == 0 { throw MobileError.message(target == nil ? "This session has no loops running." : "There is no loop \"\(target ?? "")\" in this session.") }
            return stopped == 1 ? "Stopped the loop." : "Stopped \(stopped) loops."
        case .start(let interval, let prompt):
            let result = try await store.rpc.call("loops.start", ["sessionId": .string(session), "prompt": .string(prompt), "intervalMs": .number(Double(interval))])
            let given = result["intervalMs"].int
            return "Loop started: every \(ChatLoop.format(given))\(given > interval ? " (the shortest interval)" : "")"
        }
    }

    // projects

    static func createProject(_ store: AppStore, name: String, description: String) async throws -> JSON {
        let project = try await store.rpc.call("projects.create", ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)), "description": .string(description.trimmingCharacters(in: .whitespacesAndNewlines))])
        try? await store.refresh()
        return project
    }

    static func updateProject(_ store: AppStore, id: String, patch: [String: JSON]) async throws -> JSON {
        var params = patch
        params["id"] = .string(id)
        return try await store.rpc.call("projects.update", params)
    }

    static func deleteProject(_ store: AppStore, id: String) async throws {
        _ = try await store.rpc.call("projects.delete", ["id": .string(id)])
        try await store.refresh()
    }

    /// Uploads a file and adds it to the project; returns the stored file.
    static func addProjectFile(_ store: AppStore, projectId: String, data: Data, name: String, mime: String) async throws -> JSON {
        guard data.count <= 32 * 1024 * 1024 else { throw MobileError.message("\(name) is larger than 32 MB.") }
        let file = try await store.rpc.call("files.upload", ["name": .string(name), "mime": .string(mime), "dataBase64": .string(data.base64EncodedString())])
        return try await store.rpc.call("projects.addFile", ["projectId": .string(projectId), "fileId": file["id"]])
    }

    static func removeProjectFile(_ store: AppStore, projectId: String, fileId: String) async throws {
        _ = try await store.rpc.call("projects.removeFile", ["projectId": .string(projectId), "fileId": .string(fileId)])
    }
}

/// What the person just sent from the new-conversation page.
struct ChatStarting: Equatable, Identifiable {
    let id = UUID()
    let text: String
    /// What is attached, as the message will carry it, so the waiting message looks like the real one.
    let parts: [JSON]

    /// The part of a message that an uploaded file becomes.
    static func part(for file: JSON) -> JSON {
        .object(["type": .string(file["mime"].string.hasPrefix("image/") ? "image" : "file"), "blob": file["blob"], "mime": file["mime"], "name": file["name"]])
    }
}

/// Send was tapped while files were on their way or before there was a connection. The tap counts: the message goes as soon as
/// it can, from the box it was written in.
struct ChatWaiting {
    let box: String
    let hooks: ChatSend.Hooks
    /// How many uploads had failed by then: a message isn't sent without a file that failed since.
    let failures: Int
    let since = Date.now

    /// `elsewhere`: the person has gone to another chat, it goes without them. `stay`: a file failed, they have to look at it.
    enum Step: Equatable { case wait, go, elsewhere, stay }
    static func step(box: String, shown: String, uploading: Bool, failed: Bool, ready: Bool) -> Step {
        if failed { return .stay }
        if uploading || !ready { return .wait }
        return box == shown ? .go : .elsewhere
    }

    /// A second tap this soon belongs to the first: people tap twice, and that must neither call a message off nor stop its reply.
    static func isDoubleTap(_ first: Date, now: Date = .now) -> Bool { now.timeIntervalSince(first) < 0.6 }
}

/// A file being uploaded from the message box.
struct ChatUpload: Identifiable, Equatable {
    let id = UUID()
    let name: String
    /// Set for a picture: the box shows it right away, with the progress over it.
    let thumbnail: UIImage?
    let bytes: Int
    /// The box it was added to (`AppStore.box`).
    var box = ""
    let started = Date()
    /// Set when the server has the file: the ring fills up before the chip makes way for the real one.
    var finished = false

    /// How far along it looks: the file goes in one piece, so this is an estimate that slows down towards the end and
    /// jumps to full when the server answers.
    func progress(at date: Date) -> Double {
        if finished { return 1 }
        let seconds = date.timeIntervalSince(started)
        let expected = max(0.8, Double(bytes) / 1_500_000)
        return 0.92 * (1 - exp(-seconds / expected))
    }
}
