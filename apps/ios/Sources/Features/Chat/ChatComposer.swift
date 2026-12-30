import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

/// What a conversation that does not exist yet will start with: the choices made in the + menu and the page's controls.
@MainActor @Observable final class ChatNewOptions {
    var connectorsOff: [String] = []
    var research = false
    var imageModel = ""
    var temporary = false
    @ObservationIgnored weak var owner: ChatHub?

    func reset() {
        connectorsOff = []
        research = false
        imageModel = ""
        temporary = false
    }
}

extension ChatHub {
    /// The new-conversation page's choices (one set, kept by the hub so every screen that starts a conversation shares it).
    var newOptions: ChatNewOptions { ChatNewOptionsStore.options(for: self) }
}

@MainActor enum ChatNewOptionsStore {
    private static var all: [ObjectIdentifier: ChatNewOptions] = [:]
    static func options(for hub: ChatHub) -> ChatNewOptions {
        if let existing = all[ObjectIdentifier(hub)], existing.owner === hub { return existing }
        let options = ChatNewOptions()
        options.owner = hub
        all[ObjectIdentifier(hub)] = options
        return options
    }
}

/// Everything that happens when a message is sent: a command, a new conversation, a message to a running agent.
@MainActor enum ChatSend {
    /// The built-in `/` commands for this conversation.
    static func builtIns(session: Conversation?, mode: String) -> [ChatSlashCommand] {
        var list = [
            ChatSlashCommand(name: "clear", detail: mode == "code" ? "Start a new session" : "Start a new conversation"),
            ChatSlashCommand(name: "model", detail: "Choose the model"),
        ]
        if let session, !session.isTemporary {
            list.append(ChatSlashCommand(name: "btw", detail: "Ask a side question that doesn't join this conversation", hint: "[question]"))
            list.append(ChatSlashCommand(name: "compact", detail: "Summarize the conversation so far to free up context", hint: "[focus]"))
            if session.mode == "code" || session.workspaceID != nil { list.append(ChatSlashCommand(name: "loop", detail: "Send a prompt now and again every interval while the session is idle", hint: "[interval] <prompt>")) }
        }
        return list + CodeGoal.commands(session)
    }

    /// The commands the `/` menu offers: the built-ins, then the skills and commands the server lists.
    static func commands(session: Conversation?, mode: String, hub: ChatHub, folder: [JSON]? = nil) -> [ChatSlashCommand] {
        let builtIn = builtIns(session: session, mode: mode)
        let names = Set(builtIn.map(\.name))
        let extras = (folder ?? hub.slash).filter { !names.contains($0["name"].string) }.map {
            ChatSlashCommand(name: $0["name"].string, detail: $0["description"].string, hint: $0["argumentHint"].string, kind: $0["kind"].string == "skill" ? .skill : .command)
        }
        return builtIn + hub.savedPrompts.map { ChatSlashCommand(name: $0["name"].string, detail: $0["text"].string, kind: .prompt, text: $0["text"].string) } + extras
    }

    struct Hooks {
        var newConversation: () -> Void
        var openModelPicker: () -> Void
        var openSideChats: () -> Void
        var notify: (String) -> Void
    }

    /// Commands that need no server.
    static func isLocal(_ text: String) -> Bool { ["clear", "model"].contains(ChatSlash.parse(text.trimmingCharacters(in: .whitespacesAndNewlines))?.name ?? "") }

    /// Send was tapped, and it can't go yet: it goes by itself.
    static func wait(_ store: AppStore, _ hub: ChatHub, _ hooks: Hooks) {
        hub.wait(for: ChatWaiting(box: store.box, hooks: hooks, failures: hub.uploadFailures))
    }

    /// What waited can go now, or won't.
    static func resume(_ step: ChatWaiting.Step, store: AppStore, hub: ChatHub) {
        guard step != .wait, let waiting = hub.waiting else { return }
        hub.waiting = nil
        switch step {
        case .go: Task { await submit(store: store, hub: hub, hooks: waiting.hooks) }
        case .elsewhere:
            // The new-chat page's words wait there; a command belongs to the chat on screen.
            if waiting.box == "new" { store.giveBack("new") }
            let typed = store.contents(of: waiting.box)
            guard waiting.box.hasPrefix("session:"), !typed.isBlank, !typed.text.hasPrefix("/") else { return }
            let id = String(waiting.box.dropFirst(8))
            Task {
                do { try await store.deliver(typed, to: id) } catch { if !store.uncertain.contains(id) { store.error = ChatError.text(error) } }
            }
        case .stay: if waiting.box == "new" { store.giveBack("new") }
        case .wait: break
        }
    }

    /// Sends the draft. It leaves the box at once and shows in the page; it is in the box again only when it failed for good.
    /// Returns false when it didn't get there (yet): nothing to send, a command that failed, no connection.
    @discardableResult
    static func submit(store: AppStore, hub: ChatHub, hooks: Hooks, words: String? = nil) async -> Bool {
        let home = store.selected, typed = store.content
        // The first message of a new chat may have been waiting.
        let held = home == nil ? store.held["new"] : nil
        let message = held ?? words.map { DraftSync.Content(text: $0) } ?? typed
        let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isBlank, !store.isSending else { return false }
        if held == nil, message.attachments.isEmpty, let command = ChatSlash.parse(text) {
            let session = ChatNav.session(store)
            let known = builtIns(session: session, mode: session?.mode ?? "chat").first { $0.name == command.name }
            if let known, session != nil || home == nil {
                guard store.connected || isLocal(text) else { wait(store, hub, hooks); return false }
                return await run(known, args: command.args, typed: words == nil ? typed : DraftSync.Content(), store: store, hooks: hooks)
            }
        }
        hub.lastSend = .now
        let connected = store.connected
        do {
            if home == nil {
                if held == nil { store.hold(message, in: "new", leaving: words == nil) }
                guard store.isReady("new") else { wait(store, hub, hooks); return false }
                withAnimation(.smooth(duration: 0.4)) { hub.starting = ChatStarting(text: text, parts: message.attachments.filter { $0["type"].string != "context" }.map(ChatStarting.part(for:))) }
                guard try await start(store: store, hub: hub) != nil else { hub.starting = nil; return false }
            } else {
                if message.attachments.allSatisfy({ $0["type"].string != "context" }) {
                    hub.outgoing = ChatStarting(text: text, parts: message.attachments.map(ChatStarting.part(for:)))
                }
                try await store.send(words)
            }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            return true
        } catch {
            // What is still on its way the page shows all the same (`onItsWay`).
            withAnimation(.smooth) { hub.starting = nil; hub.outgoing = nil }
            if AppStore.isAnswer(error) { store.error = ChatError.text(error); return false }
            // With its chat made, the message goes on by itself. Without one, it waits for the connection to make it.
            guard home == nil, store.held["new"] != nil else { return false }
            if store.connected { await store.checkConnection(reason: "send") }
            if connected, store.connected, !AppStore.neverLeft(error) {
                // The connection is fine, and nothing came back: trying on and on could make one chat after the other.
                store.giveBack("new")
                store.error = ChatError.text(error)
            } else { hub.wait(for: ChatWaiting(box: "new", hooks: hooks, failures: hub.uploadFailures)) }
            return false
        }
    }

    /// Runs a command that stood in the box as `typed`. It leaves the box at once, and is there again when it failed.
    private static func run(_ command: ChatSlashCommand, args: String, typed: DraftSync.Content, store: AppStore, hooks: Hooks) async -> Bool {
        let box = store.box
        switch command.name {
        case "clear": store.changeBox(box) { $0.without(typed) }; hooks.newConversation(); return true
        case "model": store.changeBox(box) { $0.without(typed) }; hooks.openModelPicker(); return true
        default: break
        }
        if !typed.isBlank { store.hold(typed, in: box) }
        do {
            switch command.name {
            case "btw":
                if !args.isEmpty { _ = try await ChatActions.startSideChat(store, question: args) }
                hooks.openSideChats()
            case "compact": try await ChatActions.compact(store, focus: args)
            case "loop": hooks.notify(try await ChatActions.runLoop(store, args: args))
            default: guard await CodeGoal.run(command.name, args: args, typed: typed, store: store) else { store.giveBack(box); return false }
            }
            store.release(box)
            return true
        } catch {
            store.giveBack(box)
            if !(error is CancellationError) { store.error = ChatError.text(error) }
            return false
        }
    }

    /// Creates the conversation with the page's choices, opens it and sends it the message the page holds.
    private static func start(store: AppStore, hub: ChatHub) async throws -> String? {
        let options = hub.newOptions
        var params: [String: JSON] = ["mode": .string("chat")]
        if !store.selectedModel.isEmpty { params["model"] = .string(store.selectedModel) }
        if !store.selectedEffort.isEmpty { params["effort"] = .string(store.selectedEffort) }
        if let project = store.project { params["projectId"] = .string(project) }
        if !options.connectorsOff.isEmpty { params["connectorsOff"] = .array(options.connectorsOff.map(JSON.string)) }
        if options.research { params["research"] = .bool(true) }
        if !options.imageModel.isEmpty { params["imageModel"] = .string(options.imageModel) }
        if options.temporary { params["temporary"] = .bool(true) }
        if hub.prefs != .null { params["thinking"] = .bool(hub.thinkingDefault) }
        // Gone elsewhere meanwhile, the page's choices are new ones, and stay.
        return try await store.startChat(params) { options.reset() }
    }
}

/// The page's own ground behind the message box and below it, as on the desktop: the conversation goes behind the box and is cut
/// off cleanly where the box's top corners stop curving, instead of coming out again underneath.
struct ChatDock: ViewModifier {
    let on: Bool
    var radius: CGFloat = 28

    func body(content: Content) -> some View {
        content.background {
            if on {
                // To the edges of the page (the box stands 12 in from them) and past the bottom of the screen.
                Theme.background.padding(.top, radius).padding(.horizontal, -12).padding(.bottom, -400)
                    // What is hidden here can't be tapped either.
                    .contentShape(Rectangle()).onTapGesture {}
                    .accessibilityHidden(true)
            }
        }
    }
}

/// What lies over the message box, kept by the page: the box changes places with the window's width, and is built anew then.
@MainActor @Observable final class ChatBoxPanels {
    /// The + sheet.
    var add = false
    /// What was chosen in it, and how often it has closed: the box goes on from there.
    var choice: ChatAddChoice?
    var closed = 0
    /// The effort panel covers the box, bottom edges together, until the person taps elsewhere.
    var effort = false
    /// Skills and commands of the Code session's folder (the server lists them per folder).
    var folderSlash: [JSON]?
}

/// Attaching a file to a message, wherever it came from.
@MainActor enum ChatAttach {
    static func add(_ original: Data, name originalName: String, mime originalMime: String, to box: String, store: AppStore, hub: ChatHub) async {
        var data = original, name = originalName, mime = originalMime
        // A big picture (a camera photo, an image from Files) is scaled down first: it has to cross the network in one piece.
        if mime.hasPrefix("image/"), let prepared = ChatPhotoFile.prepare(original), prepared.data.count < original.count {
            data = prepared.data
            mime = prepared.mime
            name = (originalName as NSString).deletingPathExtension + (mime == "image/png" ? ".png" : ".jpg")
        }
        let picture = mime.hasPrefix("image/") ? UIImage(data: data) : nil
        // The message shows the picture from this copy until the full one has come back from the server.
        let preview = picture.flatMap { $0.preparingThumbnail(of: CGSize(width: 720, height: 720)) ?? $0 }
        let thumbnail = preview.flatMap { $0.preparingThumbnail(of: CGSize(width: 160, height: 160)) ?? $0 }
        await send(data, name: name, mime: mime, thumbnail: thumbnail, preview: preview, to: box, store: store, hub: hub)
    }

    /// Adds the file to the message it was picked for: it shows at once with its progress, and is replaced by the attached file when
    /// done. Without a connection it waits for one.
    private static func send(_ data: Data, name: String, mime: String, thumbnail: UIImage?, preview: UIImage? = nil, to box: String, store: AppStore, hub: ChatHub) async {
        let item = ChatUpload(name: name, thumbnail: thumbnail, bytes: data.count, box: box)
        withAnimation(.smooth(duration: 0.25)) { hub.uploading.append(item) }
        do {
            let file = try await store.uploadPatiently(data, name: name, mime: mime)
            if let index = hub.uploading.firstIndex(where: { $0.id == item.id }) { hub.uploading[index].finished = true }
            try? await Task.sleep(for: .milliseconds(220))
            // The ring has filled: the attached file takes the place of the one on its way, in one step, so the two are never both there.
            if let thumbnail { hub.thumbnails[file["blob"].string] = thumbnail }
            if let preview { ChatBlobs.shared.setPreview(preview, sha: file["blob"].string) }
            var swap = Transaction(animation: nil)
            swap.disablesAnimations = true
            withTransaction(swap) {
                // Taken away while it was on its way.
                guard hub.uploading.contains(where: { $0.id == item.id }) else { return }
                store.attach(file, to: box)
                hub.uploading.removeAll { $0.id == item.id }
            }
        } catch is CancellationError {
            hub.uploading.removeAll { $0.id == item.id }
        } catch {
            if hub.uploading.contains(where: { $0.id == item.id }) {
                hub.uploadFailures += 1
                store.error = ChatError.text(error)
            }
            withAnimation(.smooth(duration: 0.25)) { hub.uploading.removeAll { $0.id == item.id } }
        }
    }
}

/// The message box: the text, what is attached, and the controls under it.
struct ChatComposer: View {
    @Environment(\.wideWindow) private var wide
    @Bindable var store: AppStore
    let hub: ChatHub
    let session: Conversation?
    let running: Bool
    var placeholder = "Message Atelier"
    var readOnly: String?
    var compactChips = false
    var hooks: ChatSend.Hooks
    var onSent: () -> Void = {}
    /// It stands at the bottom of the screen over a conversation, which goes behind it.
    var docked = false
    let panels: ChatBoxPanels
    @Binding var modelPicker: Bool
    @State private var filePicker = false
    @State private var camera = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var photoPicker = false
    @State private var dictation = Dictation()
    /// The box the words belong to.
    @State private var voiceBox = ""
    /// The microphone is being held: where it is, since when, and whether that has started a recording.
    @State private var micFrame = CGRect.zero
    @State private var heldAt: Date?
    /// A finger is on the microphone, which answers to the box's gesture and so looks pressed only by itself.
    @GestureState private var micPressed = false
    @State private var held = false
    /// The keyboard was here when something else took it for a while.
    @State private var refocus = false
    /// The row of the `/` list the arrow keys moved to.
    @State private var marked: Int?
    /// A message or a command is on its way.
    @State private var submitting = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.keyboardHeight) private var keyboardHeight
    @FocusState private var focused: Bool

    private var effortOpen: Bool { get { panels.effort } nonmutating set { panels.effort = newValue } }
    private var folderSlash: [JSON]? { panels.folderSlash }
    private var mode: String { session?.mode ?? "chat" }
    private var temporaryBox: Bool { session?.isTemporary == true || (session == nil && hub.newOptions.temporary) }
    private var current: JSON? { store.models.first { $0["ref"].string == store.selectedModel } }
    private var modelName: String { current?["displayName"].string ?? "" }
    private var empty: Bool { store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && store.attachments.isEmpty }
    private var uploading: Bool { !hub.uploads(in: store.box).isEmpty }
    private var sending: Bool { submitting || store.isSending }
    /// Send was tapped, and the message goes out by itself when its files are there and the server is.
    private var waiting: Bool { hub.waiting?.box == store.box }
    /// Something to send now, or files on their way that a message can wait for.
    private var canSend: Bool { !empty || uploading }
    private var slashQuery: String? { ChatSlash.menuQuery(store.draft) }
    private var mention: String? { mode == "code" && session != nil ? ChatSlash.mention(in: store.draft) : nil }
    private var commandMatches: [ChatSlashCommand] {
        guard let query = slashQuery else { return [] }
        return ChatSlash.filter(ChatSend.commands(session: session, mode: mode, hub: hub, folder: folderSlash), query: query)
    }
    private var effortLevels: [String] { ChatEffort.choices(current, mode: mode, ultracode: hub.ultracodeOn) }
    private var effortLabel: String? {
        guard effortLevels.count > 1, let shown = ChatEffort.shown(session.map { $0.effort.isEmpty ? nil : $0.effort } ?? (store.selectedEffort.isEmpty ? nil : store.selectedEffort), model: current, mode: mode, ultracode: hub.ultracodeOn) else { return nil }
        return ChatEffort.name(shown, model: current)
    }

    var body: some View {
        if let readOnly {
            Label(readOnly, systemImage: "eye").font(.subheadline).foregroundStyle(Theme.inkSecondary).frame(maxWidth: .infinity, alignment: .leading).padding(16).raisedBox(radius: 24).modifier(ChatDock(on: docked, radius: 24))
        } else {
            VStack(spacing: 8) {
                if !commandMatches.isEmpty { slashMenu.transition(.move(edge: .bottom).combined(with: .opacity)) }
                if let mention { FileMentionList(store: store, query: mention) { path in store.draft = ChatSlash.replacingMention(in: store.draft, with: path) } }
                box
            }
            .animation(.snappy, value: commandMatches.count)
            .task(id: session?.workspaceID) {
                guard mode == "code", let folder = session?.workspaceID else { panels.folderSlash = nil; return }
                panels.folderSlash = (try? await store.rpc.call("slash.list", ["workspaceId": .string(folder)]))?.array
            }
        }
    }

    // MARK: the box

    private var box: some View {
        listeningBox
            .modifier(ChatDock(on: docked && !effortOpen))
            .opacity(effortOpen ? 0 : 1)
            .allowsHitTesting(!effortOpen)
            .overlay(alignment: .bottom) {
                if effortOpen, let current {
                    EffortPanel(store: store, model: current, mode: mode)
                        .frame(maxWidth: .infinity)
                        .fixedSize(horizontal: false, vertical: true)
                        .raisedBox()
                        .background {
                            // Anywhere else on the screen closes it, also below it: on an iPad's start page the box is in the middle.
                            Color.black.opacity(0.18).frame(width: 6000, height: 6000)
                                .contentShape(Rectangle()).onTapGesture { effortOpen = false }
                                .accessibilityHidden(true)
                        }
                        .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .bottom)))
                }
            }
            .animation(.snappy(duration: 0.22), value: effortOpen)
            #if DEBUG
            .onReceive(NotificationCenter.default.publisher(for: .previewEffort)) { effortOpen = ($0.userInfo?["open"] as? Bool) ?? false }
            #endif
    }

    private var listeningBox: some View {
        composerBox
        // Another chat is open: what was heard is in the box it was said for, and no more of it comes.
        .onChange(of: store.box) { _, _ in dictation.cancel(); _ = dictation.settle("") }
        .task(id: hub.focusWanted) {
            guard let wanted = hub.focusWanted, wanted == .any || docked else { return }
            // Not before the box is really there.
            try? await Task.sleep(for: .milliseconds(80))
            guard !Task.isCancelled else { return }
            hub.focusWanted = nil
            focused = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .atelierCloseSheets)) { _ in panels.add = false; refocus = false; camera = false; filePicker = false; photoPicker = false; modelPicker = false }
    }

    private var composerBox: some View {
        VStack(alignment: .leading, spacing: 4) {
            attachmentRow
            TextField(dictation.active ? "Listening…" : placeholder, text: $store.draft, axis: .vertical)
                .lineLimit(1...8).focused($focused).font(.system(.body))
                // On the field alone: after `dictated` the name would also go to the view behind it, and VoiceOver would stop twice.
                .accessibilityLabel("Message")
                .dictated(dictation)
                .padding(.horizontal, 18).padding(.top, 14).padding(.bottom, 4)
                .onKeyPress(.return, phases: [.down, .repeat]) { press in
                    // A hardware keyboard: Return sends, Shift+Return and Option+Return start a new line. It never stops a reply:
                    // pressed twice, it would stop the one just asked for.
                    switch ReturnKey.meaning(press) {
                    case .text: return .ignored
                    case .nothing: return .handled
                    case .send:
                        if nothingMeant { return .handled }
                        if dictation.active { finishDictation(send: true); return .handled }
                        if let command = commandForReturn { pick(command) } else if !stopping, !waiting { go() }
                        return .handled
                    }
                }
                .onKeyPress(keys: [.upArrow, .downArrow, .tab], phases: [.down, .repeat]) { press in
                    let last = min(commandMatches.count, ChatSlashMenu.most) - 1
                    guard last >= 0, press.modifiers.isEmpty || press.key != .tab else { return .ignored }
                    switch press.key {
                    case .tab: complete(commandMatches[commandRow])
                    case .downArrow: marked = nothingMeant || commandRow >= last ? 0 : commandRow + 1
                    default: marked = commandRow <= 0 ? last : commandRow - 1
                    }
                    return .handled
                }
                .onKeyPress(.escape) { if dictation.active { cancelDictation(); return .handled }; return .ignored }
                .onChange(of: slashQuery) { _, _ in marked = nil }
                .onChange(of: store.draft) { _, text in store.saveDraft(); if dictation.box != nil, voiceBox == store.box { dictation.changed(to: text) } }
            if dictation.active { voiceControls.transition(.opacity) } else { controls.transition(.opacity) }
        }
        .animation(.snappy(duration: 0.2), value: dictation.active)
        .coordinateSpace(.named("composer"))
        .simultaneousGesture(holdMicrophone)
        .raisedBox()
        // A temporary chat's box has a dashed edge, like the icon that switches it on.
        .overlay {
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .strokeBorder(Theme.inkMuted.opacity(0.6), style: StrokeStyle(lineWidth: 1.4, dash: [6, 5]))
                .opacity(temporaryBox ? 1 : 0).allowsHitTesting(false)
        }
        .animation(.smooth(duration: 0.4), value: temporaryBox)
        .fullScreenCover(isPresented: $camera) {
            let box = store.box
            CameraView { data in Task { await uploadData(data, name: "Camera.jpg", mime: "image/jpeg", to: box) } }
        }
        .fileImporter(isPresented: $filePicker, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): for url in urls { Task { [box = store.box] in await upload(url, to: box) } }
            case .failure(let error): store.error = error.localizedDescription
            }
        }
        .photosPicker(isPresented: $photoPicker, selection: $photos, maxSelectionCount: 20, matching: .images)
        .onChange(of: photos) { _, items in loadPhotos(items) }
        .onChange(of: phase) { _, value in if value == .background { keepDictation() } }
        .onChange(of: dictation.heard) { _, _ in if let box = dictation.box, voiceBox == store.box, store.draft != box.text { store.draft = box.text } }
        .onAppear {
            // The server ended it by itself: the words so far stay in the box.
            dictation.onEnded = { words, message in keep(words); store.error = message }
            #if DEBUG
            switch Launch.route("conversation") {
            case "add", "add-large", "add-plugins": panels.add = true
            case "voice": voiceBox = store.box; dictation.demo(words: "Hello, this is an example voice")
            case "voice-edit": voiceBox = store.box; dictation.demo(saying: [(2, "I like green tee"), (22, "I like green tee, and coffee"), (3, "I like green tee, and coffee too")])
            case "listening": voiceBox = store.box; dictation.demo(words: "")
            case "voice-long": voiceBox = store.box; dictation.demo(saying: [(1, (1...60).map { "sentence \($0) goes on." }.joined(separator: " ") + " These are the newest words.")])
            case "effort": Task { try? await Task.sleep(for: .seconds(1)); effortOpen = true }
            case "uploading":
                let picture = UIGraphicsImageRenderer(size: CGSize(width: 160, height: 160)).image { context in
                    let colors = [UIColor(red: 0.85, green: 0.47, blue: 0.34, alpha: 1).cgColor, UIColor(red: 0.2, green: 0.25, blue: 0.4, alpha: 1).cgColor] as CFArray
                    let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
                    context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 160, y: 160), options: [])
                }
                hub.uploading = [ChatUpload(name: "Photo.jpg", thumbnail: picture, bytes: 9_000_000, box: store.box), ChatUpload(name: "Report.pdf", thumbnail: nil, bytes: 4_000_000, box: store.box)]
            default: break
            }
            #endif
        }
        .onDisappear { keepDictation() }
        .onChange(of: panels.closed) { _, _ in runAfterAdd() }
        .onChange(of: camera || filePicker || photoPicker) { _, open in
            // Not before the screen it had is gone.
            if !open { Task { try? await Task.sleep(for: .milliseconds(450)); takeFocusBack() } }
        }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            plusMenu
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    modelChip
                    if let effortLabel, let current { EffortChip(label: effortLabel, tight: tightChips) { focused = false; effortOpen = true } }
                    if hub.webSearchOn, mode != "code", session?.research ?? hub.newOptions.research { researchChip }
                    if mode == "code", session != nil { PermissionModeChip(store: store, tight: tightChips) }
                }
            }.scrollBounceBehavior(.basedOnSize).mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.92), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing))
            Spacer(minLength: 0)
            if hub.dictationOn { micButton.onGeometryChange(for: CGRect.self) { $0.frame(in: .named("composer")) } action: { micFrame = $0 } }
            sendButton
        }.padding(.horizontal, 10).padding(.bottom, 10).padding(.top, 2)
    }

    /// A Code chat on a phone has three chips in a row made for two.
    private var tightChips: Bool { !wide && mode == "code" && session != nil }
    private var modelChip: some View {
        Button { modelPicker = true } label: {
            HStack(spacing: 5) {
                Text(modelName.isEmpty ? store.unnamedModel : modelName).font(.subheadline.weight(.medium)).lineLimit(1)
                if !tightChips { Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .bold)) }
            }
            .foregroundStyle(Theme.inkSecondary).padding(.horizontal, tightChips ? 10 : 12).frame(minHeight: 36).background(Theme.fill, in: Capsule())
        }.buttonStyle(.plain).pointer(Capsule()).accessibilityLabel("Model: \(modelName.isEmpty ? (store.modelsKnown ? "none chosen" : "loading") : modelName)").accessibilityHint("Opens the model list")
        // At its button only over a conversation, where the whole page is above it: in the middle of the start page it would be squeezed.
        .popover(isPresented: Binding(get: { modelPicker && docked }, set: { if !$0, docked { modelPicker = false } }), arrowEdge: .bottom) {
            ModelPicker(store: store).frame(minWidth: 340, idealWidth: 380, minHeight: 420, idealHeight: 560).presentationCompactAdaptation(.sheet)
        }
        .sheet(isPresented: Binding(get: { modelPicker && !docked }, set: { if !$0, !docked { modelPicker = false } })) { ModelPicker(store: store) }
    }

    private var researchChip: some View {
        Button { setResearch(false) } label: {
            HStack(spacing: 6) { Image(systemName: "binoculars").font(.system(size: 12)); Text("Research").font(.subheadline); Image(systemName: "xmark").font(.system(size: 9, weight: .bold)) }
                .foregroundStyle(Theme.clay).padding(.horizontal, 12).frame(minHeight: 36).background(Theme.clay.opacity(0.12), in: Capsule())
        }.buttonStyle(.plain).pointer(Capsule()).accessibilityLabel("Research is on").accessibilityHint("Switches it off")
    }

    // MARK: the + menu

    private var plusMenu: some View {
        Button { refocus = focused; focused = false; panels.add = true } label: {
            Image(systemName: "plus").font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.inkSecondary).frame(width: 36, height: 36).background(Theme.fill, in: Circle())
        }.buttonStyle(.plain).pointer(Circle()).called("Add files and more")
    }

    /// What the + sheet asked for that needs the screen to itself (the camera, the file list, the photo library).
    private func runAfterAdd() {
        guard let choice = panels.choice else { takeFocusBack(); return }
        panels.choice = nil
        switch choice {
        case .camera: camera = true
        case .files: filePicker = true
        case .photos: photoPicker = true
        }
    }

    /// Whoever was typing goes on typing.
    private func takeFocusBack() {
        guard refocus else { return }
        refocus = false
        focused = true
    }

    private func setResearch(_ on: Bool) {
        guard let session else { hub.newOptions.research = on; return }
        Task { do { try await ChatActions.update(store, session.id, ["research": .bool(on)]) } catch { store.error = ChatError.text(error) } }
    }

    // MARK: send and stop

    private var stopping: Bool { running && empty && !uploading && !waiting && !sending }

    private var sendButton: some View {
        Button { sendTapped() } label: {
            ZStack {
                Circle().fill(waiting ? Theme.fillStrong : Theme.clay.opacity(!stopping && !canSend ? 0.35 : 1))
                if waiting { ProgressView().tint(Theme.inkSecondary) }
                else if sending { ProgressView().tint(.white) }
                else { Image(systemName: stopping ? "stop.fill" : "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(.white) }
            }.frame(width: 36, height: 36)
        }
        .buttonStyle(.plain).pointer(Circle())
        .disabled(!waiting && (sending || (!stopping && (!canSend || store.uncertainDelivery))))
        .animation(.smooth(duration: 0.2), value: waiting)
        .called(waiting ? (uploading ? "Sends when the upload is done. Tap to cancel" : "Sends once Atelier is connected. Tap to cancel") : stopping ? "Stop" : running ? "Send, it joins at the next step" : "Send")
    }

    private func sendTapped() {
        if let waiting = hub.waiting, self.waiting {
            if !ChatWaiting.isDoubleTap(waiting.since) { hub.wait(for: nil) }
            return
        }
        if stopping {
            if !ChatWaiting.isDoubleTap(hub.lastSend) { stop() }
            return
        }
        go()
    }

    /// Send now, or as soon as the files are there and the server is.
    private func go() {
        guard canSend, !sending, !store.uncertainDelivery else { return }
        // The on-screen keyboard goes down with the message (and the box with it); a hardware keyboard keeps its place, also when
        // the box moves from the middle of an iPad's page to its foot.
        if keyboardHeight > 0 { focused = false } else if focused, !docked { hub.focusWanted = .docked }
        // The page goes to its end with the message, not after the server has answered.
        onSent()
        // Only for its files it waits in the box. Without a connection the page shows it, on its way.
        guard !uploading else {
            ChatSend.wait(store, hub, hooks)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            return
        }
        submitting = true
        Task {
            defer { submitting = false }
            let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
            // Nothing opened: the box stays where it was.
            if !sent, hub.focusWanted == .docked { hub.focusWanted = .any }
        }
    }

    private func stop() {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        Task { do { try await ChatActions.stop(store) } catch { store.error = ChatError.text(error) } }
    }

    // MARK: dictation

    private var micButton: some View {
        Image(systemName: "mic").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.inkSecondary).frame(width: 36, height: 36).background(Theme.fill, in: Circle())
            .opacity(micPressed ? 0.45 : 1).animation(.smooth(duration: 0.12), value: micPressed)
            .contentShape(Circle())
            .onTapGesture { startDictation() }
            .pointer(Circle())
            .accessibilityElement().called("Dictate", hint: holdToRecord ? "Hold to record until you let go" : "").accessibilityAddTraits(.isButton)
            .accessibilityAction { startDictation() }
    }

    private var holdToRecord: Bool { hub.prefs["dictation"]["holdToRecord"] != .bool(false) }
    private static let holdTime = 0.35

    /// Holding the microphone records until it is let go. The gesture sits on the whole box: the button itself makes way
    /// for the waveform as soon as recording starts.
    private var holdMicrophone: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named("composer"))
            .updating($micPressed) { value, pressed, _ in pressed = micFrame.contains(value.startLocation) }
            .onChanged { value in
                guard holdToRecord, hub.dictationOn, heldAt == nil, !dictation.active, micFrame.contains(value.startLocation) else { return }
                let began = Date()
                heldAt = began
                Task {
                    try? await Task.sleep(for: .seconds(Self.holdTime))
                    guard heldAt == began, !dictation.active else { return }
                    held = true
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    startDictation()
                }
            }
            .onEnded { _ in
                heldAt = nil
                if held { held = false; finishDictation(send: false) }
            }
    }

    /// While someone speaks the controls give way to the sound: cancel, the waveform, stop (keep the words to edit), send.
    private var voiceControls: some View {
        let finishing = dictation.phase == .finishing
        return HStack(spacing: 10) {
            Button { cancelDictation() } label: {
                Image(systemName: "xmark").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.ink).frame(width: 36, height: 36).background(Theme.fill, in: Circle())
            }.buttonStyle(.plain).pointer(Circle()).disabled(finishing).called("Cancel dictation")
            VoiceWave(track: dictation.track, moving: !finishing).frame(height: 36).frame(maxWidth: .infinity)
            Button { finishDictation(send: false) } label: {
                ZStack {
                    Circle().fill(Theme.fill)
                    if finishing { ProgressView() } else { Image(systemName: "stop.fill").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink) }
                }.frame(width: 36, height: 36)
            }.buttonStyle(.plain).pointer(Circle()).disabled(finishing).called("Stop dictation and keep the words")
            Button { finishDictation(send: true) } label: {
                Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(.white).frame(width: 36, height: 36).background(Theme.clay, in: Circle())
            }.buttonStyle(.plain).pointer(Circle()).disabled(finishing || !store.connected).called("Stop dictation and send")
        }.padding(.horizontal, 10).padding(.bottom, 10).padding(.top, 2)
    }

    private func startDictation() {
        // The keyboard stays as it is: the box can be edited while it listens.
        refocus = focused
        voiceBox = store.box
        dictation.begin(in: store.draft)
        Task {
            do { try await dictation.start(rpc: store.rpc, hub: hub, language: hub.prefs["dictation"]["language"].stringOrNil ?? "auto") } catch is CancellationError { return } catch { _ = dictation.drop(); store.error = ChatError.text(error); takeFocusBack() }
        }
    }

    private func cancelDictation() {
        guard dictation.active else { return }
        dictation.cancel()
        if let text = dictation.drop() { store.draft = text }
        takeFocusBack()
    }

    /// The app went away while someone was speaking: what was heard so far stays in the box.
    private func keepDictation() {
        guard dictation.active else { return }
        let words = dictation.heard
        dictation.cancel()
        keep(words)
    }
    /// Puts what was heard into the box it was said for.
    private func keep(_ words: String) {
        guard let text = dictation.settle(words) else { return }
        store.changeBox(voiceBox) { DraftSync.Content(text: text, attachments: $0.attachments) }
    }

    private func finishDictation(send: Bool) {
        guard dictation.active else { return }
        Task {
            do {
                let words = try await dictation.finish()
                keep(words)
                if send, voiceBox == store.box { refocus = false; go() } else { takeFocusBack() }
            } catch is CancellationError { return } catch {
                // What was heard stays in the box.
                _ = dictation.settle("")
                store.error = ChatError.text(error)
            }
        }
    }

    /// A dropped link after what was already typed, with one space between.
    static func join(_ base: String, _ words: String) -> String {
        let new = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !new.isEmpty else { return base }
        guard let last = base.last else { return new }
        return last.isWhitespace ? base + new : base + " " + new
    }

    // MARK: attachments

    @ViewBuilder private var attachmentRow: some View {
        if !store.attachments.isEmpty || uploading {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(store.attachments.enumerated()), id: \.offset) { index, attachment in
                        AttachmentChip(attachment: attachment, thumbnail: hub.thumbnails[attachment["blob"].string]) { if store.attachments.indices.contains(index) { store.attachments.remove(at: index) } }
                    }
                    ForEach(hub.uploads(in: store.box)) { upload in UploadingChip(upload: upload) { withAnimation(.smooth(duration: 0.25)) { hub.uploading.removeAll { $0.id == upload.id } } }.transition(.opacity.combined(with: .scale(scale: 0.9))) }
                }.padding(.horizontal, 14).padding(.top, 12)
            }
        }
    }

    private func loadPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        photos = []
        let box = store.box
        for item in items {
            Task {
                do {
                    guard let file = try await ChatPhotoFile.load(item) else { store.error = "That photo's format isn't supported."; return }
                    await uploadData(file.data, name: file.name, mime: file.mime, to: box)
                } catch is CancellationError { return } catch { store.error = ChatError.text(error) }
            }
        }
    }

    private func uploadData(_ data: Data, name: String, mime: String, to box: String) async { await ChatAttach.add(data, name: name, mime: mime, to: box, store: store, hub: hub) }

    private func upload(_ url: URL, to box: String) async {
        do {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let data = try Data(contentsOf: url)
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            await uploadData(data, name: url.lastPathComponent, mime: mime, to: box)
        } catch is CancellationError { return } catch { store.error = ChatError.text(error) }
    }

    // MARK: the / menu

    /// On the start page there is little room over the keyboard, and the box must stay above it. The row Return picks is marked for
    /// a keyboard with keys; on the glass one a finger picks.
    private var slashMenu: some View { ChatSlashMenu(commands: commandMatches, tallest: !docked && keyboardHeight > 0 ? 150 : 280, marked: keyboardHeight < 100 && !nothingMeant ? commandRow : marked, pick: pick) }
    /// Only the "/" so far: Return must not run the first command of the list, which starts a new conversation.
    private var nothingMeant: Bool { marked == nil && slashQuery?.isEmpty == true && !commandMatches.isEmpty }

    /// The row Return and Tab pick: where the arrow keys are, else the command that is written out, else the first.
    private var commandRow: Int {
        let last = min(commandMatches.count, ChatSlashMenu.most) - 1
        return max(0, min(marked ?? commandMatches.firstIndex { $0.name == slashQuery } ?? 0, last))
    }
    /// Nothing when there is no list, or when a command is written out: that one is sent as it stands.
    private var commandForReturn: ChatSlashCommand? {
        let matches = commandMatches
        guard !matches.isEmpty, marked != nil || !matches.contains(where: { $0.name == slashQuery }) else { return nil }
        return matches[commandRow]
    }

    /// Tab writes the command out; only Return runs it.
    private func complete(_ command: ChatSlashCommand) {
        if command.kind == .prompt { pick(command); return }
        store.draft = "/\(command.name)" + (command.hint.isEmpty ? "" : " ")
        focused = true
    }

    private func pick(_ command: ChatSlashCommand) {
        if command.kind == .prompt { store.draft = command.text; focused = true; return }
        if command.kind == .builtIn, command.hint.isEmpty {
            store.draft = "/\(command.name)"
            go()
        } else {
            store.draft = "/\(command.name) "
            focused = true
        }
    }
}

/// An attached file in the box: a picture as its thumbnail, a document by its name, a quoted passage as a quote.
struct AttachmentChip: View {
    let attachment: JSON
    var thumbnail: UIImage?
    let remove: () -> Void
    @State private var preview: URL?
    @State private var viewing = false
    @Environment(\.chatServer) private var server

    private var isQuote: Bool { attachment["type"].string == "context" }
    private var isImage: Bool { attachment["type"].string == "image" }

    var body: some View {
        Group {
            if isQuote {
                HStack(alignment: .top, spacing: 8) {
                    Capsule().fill(Theme.inkMuted.opacity(0.4)).frame(width: 2)
                    Text(attachment["notice"]["text"].string).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(3).frame(maxWidth: 190, alignment: .leading)
                }.padding(10).frame(maxHeight: 80).background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else if isImage {
                Group {
                    if let thumbnail { Image(uiImage: thumbnail).resizable().scaledToFill() }
                    else { BlobImage(blob: attachment["blob"].string, mime: attachment["mime"].string, maxHeight: 64, corner: 0, fill: true) }
                }.frame(width: 64, height: 64).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else {
                HStack(spacing: 6) {
                    Image(systemName: "doc").font(.footnote)
                    Text(attachment["name"].string).font(.footnote).lineLimit(1).frame(maxWidth: 150)
                }.padding(.horizontal, 12).frame(height: 40).background(Theme.fill, in: Capsule())
            }
        }
        .overlay(alignment: .topTrailing) {
            Button(action: remove) { Image(systemName: "xmark.circle.fill").font(.system(size: 18)).symbolRenderingMode(.palette).foregroundStyle(.white, Color.black.opacity(0.55)) }
                .buttonStyle(.plain).offset(x: 6, y: -6).accessibilityLabel(isQuote ? "Remove quote" : "Remove \(attachment["name"].string.isEmpty ? "attachment" : attachment["name"].string)")
        }
        .padding(.top, 6).padding(.trailing, 6)
        .onTapGesture { if isImage { viewing = true } else if !isQuote { open() } }
        .quickLookPreview($preview)
        .fullScreenCover(isPresented: $viewing) { MediaViewer(items: [attachment], start: 0).environment(\.chatServer, server) }
        .accessibilityAddTraits(isQuote ? [] : .isButton)
    }

    /// A tap shows the file as it will arrive.
    private func open() {
        Task { preview = try? await ChatBlobs.shared.file(sha: attachment["blob"].string, mime: attachment["mime"].string, name: attachment["name"].string, server: server) }
    }
}

/// A file on its way, as it will look once attached; a picture shows its preview with a ring that fills as it goes.
struct UploadingChip: View {
    let upload: ChatUpload
    let remove: () -> Void

    var body: some View {
        Group {
            if let thumbnail = upload.thumbnail {
                Image(uiImage: thumbnail).resizable().scaledToFill().frame(width: 64, height: 64)
                    .overlay(Color.black.opacity(0.38))
                    .overlay { UploadRing(upload: upload, size: 26) }
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else {
                HStack(spacing: 8) {
                    UploadRing(upload: upload, size: 18, onDark: false)
                    Text(upload.name).font(.footnote).lineLimit(1).frame(maxWidth: 150)
                }.padding(.horizontal, 12).frame(height: 40).background(Theme.fill, in: Capsule())
            }
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("Uploading \(upload.name)")
        // Without a connection it may wait for long.
        .overlay(alignment: .topTrailing) {
            Button(action: remove) { Image(systemName: "xmark.circle.fill").font(.system(size: 18)).symbolRenderingMode(.palette).foregroundStyle(.white, Color.black.opacity(0.55)) }
                .buttonStyle(.plain).offset(x: 6, y: -6).accessibilityLabel("Remove \(upload.name)")
        }
        .padding(.top, 6).padding(.trailing, 6)
    }
}

/// A circle that fills clockwise as the upload goes on.
struct UploadRing: View {
    let upload: ChatUpload
    let size: CGFloat
    var onDark = true

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: upload.finished)) { context in
            let progress = upload.progress(at: context.date)
            let tint: Color = onDark ? .white : Theme.clay
            ZStack {
                Circle().stroke(tint.opacity(0.3), lineWidth: size * 0.12)
                Circle().trim(from: 0, to: max(0.02, progress)).stroke(tint, style: StrokeStyle(lineWidth: size * 0.12, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            .frame(width: size, height: size)
            .animation(.smooth(duration: 0.25), value: upload.finished)
        }
    }
}
