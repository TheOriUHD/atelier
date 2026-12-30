import SwiftUI

/// The sheets a conversation opens.
enum ChatSheet: String, Identifiable {
    case usage, coop, sideChats, details
    var id: String { rawValue }
}

struct ConversationView: View {
    @Bindable var store: AppStore
    /// Whether it is what the person sees now: on a phone the list may cover it.
    var visible = true
    @State private var find = ChatFind()
    /// The conversation (`store.opened`) this page has already placed at what is new.
    @State private var placed = 0
    @State private var offer = false
    /// Counted once a reply, however often it comes and goes.
    @State private var offered = false
    @State private var modelPicker = false
    @State private var showArtifacts = false
    @State private var sheet: ChatSheet? { didSet { if let sheet { lastSheet = sheet } } }
    @State private var lastSheet = ChatSheet.usage
    /// Whether the page follows the newest text. It stops when the person scrolls away and starts again when they are back at the end.
    @State private var follow = true
    /// The last lines are on the screen: they count as read, and nothing needs to lead there.
    @State private var nearBottom = true
    /// The page stands at its very end, not only close to it.
    @State private var atEnd = true
    @State private var scrolling = false
    /// The person has moved the page and it is still coasting: where it comes to rest decides whether it follows again.
    @State private var touched = false
    @State private var follower = ChatPageFollower()
    @State private var placing = true
    @State private var flight = ChatFlight()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// How far the keyboard reaches up from the bottom of the screen.
    @State private var keyboard: CGFloat = 0
    /// Keys on the screen. With a hardware keyboard only a low bar of suggestions stands there: the box keeps clear of it, and
    /// nothing else on the page moves for it.
    private var keysOnScreen: Bool { keyboard > 120 }
    @State private var prompt = ChatSessionPrompt()
    @State private var wholeFile: JSON?
    @State private var openingArtifact: JSON?
    @State private var panels = ChatBoxPanels()
    @State private var lastTyping = Date.distantPast
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var hub: ChatHub { ChatHub.of(store) }
    private var session: Conversation? { ChatNav.session(store) }
    private var modelName: String { ChatModels.name(store.selectedModel, in: store.models) }
    private var running: Bool { ["running", "waiting"].contains(store.head.status) && ChatNav.loaded(store) }
    private var isEmpty: Bool { store.selected == nil || (store.head.blank && !running) }
    private var wide: Bool { sizeClass == .regular }
    private var coop: JSON { hub.coop[store.selected ?? ""] ?? .null }
    private var shared: Bool { session?.isShared == true || coop != .null }
    private var readOnly: String? {
        guard shared else { return nil }
        if coop["ended"].bool { return "Co-op ended. This conversation is read only." }
        if coop["role"].string == "viewer" { return "You are watching. Only editors can send messages." }
        return nil
    }

    var body: some View {
        // The room for the keyboard is made here, from where UIKit says the keyboard is, not by SwiftUI's own inset: that one
        // could stay behind after the system took the keyboard away, and could be a little short when it changed height.
        ZStack {
            Theme.background.ignoresSafeArea(.all)
            VStack(spacing: 0) {
                if !store.connected, hub.linkStage >= 2 || store.connectionNote != nil || store.updating != nil { offline }
                if let parent = hub.sideChatParent[store.selected ?? ""] { sideChatBar(parent) }
                content
            }
            .safeAreaInset(edge: .top, spacing: 0) { if find.open { ChatFindBar(find: find).transition(.move(edge: .top).combined(with: .opacity)) } }
            // Over the page and behind the message box.
            .overlay { ChatFlightLayer(flight: flight, homing: follow) }
            .safeAreaInset(edge: .bottom, spacing: 0) { if !(isEmpty && wide) { bottom.modifier(PutAside(aside: editingHere)) } }
            .padding(.bottom, isEmpty && wide && !keysOnScreen ? 0 : keyboard)
        }
        .onChange(of: keyboard) { old, new in follower.shift(by: new - old) }
        .background { KeyboardProbe(height: $keyboard).allowsHitTesting(false).accessibilityHidden(true) }
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .environment(\.keyboardHeight, keysOnScreen ? keyboard : 0)
        .environment(\.chatServer, store.address)
        .environment(\.chatFind, find)
        .modifier(TranscriptDetailScope(store: store))
        .modifier(ReplySurface(store: store))
        #if DEBUG
        .modifier(DebugMediaViewer())
        #endif
        .navigationTitle(store.selected == nil ? "" : (session?.displayTitle ?? "Atelier"))
        .navigationSubtitle(ChatHeader.subtitle(store, model: modelName))
        .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbar }
        .chatSessionPrompts(store: store, prompt: prompt) { id in if id == store.selected { ChatNav.newConversation(store) } }
        .acceptsDroppedFiles(attach, link: { store.draft = ChatComposer.join(store.draft, $0) }, on: readOnly == nil)
        .modifier(ArtifactsPresenter(store: store, shown: $showArtifacts, regular: sizeClass == .regular))
        .sheetOnAPhone(isPresented: panelShown) { chatPanel }
        .sheet(item: Binding(get: { wholeFile.map { ChatFileBox(preview: $0) } }, set: { if $0 == nil { wholeFile = nil } })) { ChatChangeSheet(preview: $0.preview, title: "The file", actions: nil).presentationSizing(.page) }
        .sheet(item: Binding(get: { openingArtifact.map { ArtifactBox(artifact: $0) } }, set: { if $0 == nil { openingArtifact = nil } })) { ArtifactView(artifact: $0.artifact, store: store).presentationSizing(.page) }
        // Here and not at its button: the box changes places when the window gets narrow, and the sheet would close with it.
        .sheet(isPresented: $panels.add, onDismiss: { panels.closed += 1 }) {
            ChatAddSheet(store: store, hub: hub, mode: session?.mode ?? "chat", folderSlash: panels.folderSlash, choose: { panels.choice = $0 }, upload: attach)
        }
        .onChange(of: store.selected) { _, _ in follow = true; flight.end(); find.close(); hub.editing = nil; hub.outgoing = nil; hub.retrying = nil }
        .task(id: "\(store.opened) \((follow || nearBottom) && visible && !find.open) \(store.head.lastMessage) \(store.head.status)") {
            // Read means: the end of it was on screen for a moment.
            guard follow || nearBottom, visible, !find.open, store.newFrom == nil || placed == store.opened else { return }
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { await store.markRead() }
        }
        #if DEBUG
        // For tests: which chat the page shows.
        .background { Color.clear.frame(width: 1, height: 1).accessibilityElement().accessibilityIdentifier("chat \(store.selected ?? "none")") }
        #endif
        .task(id: "\(store.opened) \(visible) \(store.newFrom == nil || placed == store.opened)") {
            guard visible, store.newFrom == nil || placed == store.opened else { return }
            try? await Task.sleep(for: .seconds(1.5))
            if !Task.isCancelled { store.glanced = store.opened }
        }
        .onChange(of: store.draft) { _, _ in ping() }
        .task(id: store.selected) { if let id = store.selected, session?.isShared == true { await hub.loadCoop(id) } }
        .onAppear {
            #if DEBUG
            ChatDemo.prepare(store)
            if let route = Launch.route("conversation") {
                switch route {
                case "usage": sheet = .usage
                case "coop": sheet = .coop
                case "sidechats": sheet = .sideChats
                case "model": modelPicker = true
                case "temporary": hub.newOptions.temporary = true
                case "temporary-chat":
                    if let i = store.sessions.firstIndex(where: { $0.id == store.selected }), case .object(var raw) = store.sessions[i].raw {
                        raw["temporary"] = .string("private")
                        store.sessions[i] = Conversation(raw: .object(raw))
                    }
                case "artifacts": showArtifacts = true
                case "suggestion": if let id = store.selected { hub.suggestion[id] = "Run the whole suite once more" }
                default: break
                }
            }
            #endif
        }
        .background {
            // Never seen, but named: that is what the keyboard shows while ⌘ is held.
            if store.selected != nil, !isEmpty { Button("Find in Chat") { openFind() }.keyboardShortcut("f", modifiers: .command).opacity(0).accessibilityHidden(true) }
            if running { Button("Stop the Reply") { stop() }.keyboardShortcut(".", modifiers: .command).opacity(0).accessibilityHidden(true) }
            if panels.effort { Button("Close Effort") { panels.effort = false }.keyboardShortcut(.escape, modifiers: []).opacity(0).accessibilityHidden(true) }
            // Esc stops the reply, only while the box is empty. With a question or a request open it is pressed to leave that card's field.
            else if running, store.draft.isEmpty, !find.open, store.transcript.pending == .null { Button("Stop the Reply") { stop() }.keyboardShortcut(.escape, modifiers: []).opacity(0).accessibilityHidden(true) }
        }
    }

    private struct ChatFileBox: Identifiable { let preview: JSON; let id = UUID() }
    /// The same page for as long as it is open, whatever the conversation behind it does.
    private struct ArtifactBox: Identifiable { let artifact: JSON; var id: String { artifact["id"].string } }

    // MARK: toolbar

    /// One button on the right, and one list behind it: everything for this conversation in a single step (several buttons
    /// side by side collapse into an overflow whose first row is another menu).
    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        // On an iPad a new conversation has the Chat | Code choice in the top row, in the middle of the page and so of the box.
        if wide, store.selected == nil { ToolbarItem(placement: .principal) { HomeModePicker() } }
        // The title's menu (and its little arrow) belongs to a conversation that is open, not to the new-conversation page.
        if store.selected != nil, let session {
            ToolbarTitleMenu { ChatSessionActions(store: store, session: session, prompt: prompt) { id in Task { await ChatNav.open(store, id) } } }
        }
        ToolbarItem(placement: .topBarTrailing) {
            if store.selected == nil {
                Button {
                    UISelectionFeedbackGenerator().selectionChanged()
                    withAnimation(.smooth(duration: 0.4)) { hub.newOptions.temporary.toggle() }
                } label: {
                    Image(systemName: "circle.dashed").font(.system(size: 17, weight: .medium)).frame(width: 22, height: 22)
                        .symbolEffect(.bounce, value: hub.newOptions.temporary)
                }
                .tint(hub.newOptions.temporary ? Theme.clay : Theme.inkSecondary).called("Temporary chat", hint: "A temporary chat is deleted when you leave it").accessibilityValue(hub.newOptions.temporary ? "On" : "Off")
            } else {
                Menu {
                    // A temporary chat has no banner: what matters about it is here, first.
                    if let session, session.isTemporary {
                        Button("Delete chat now", systemImage: "trash", role: .destructive) { deleteTemporaryNow() }
                        Button("Keep chat", systemImage: "tray.and.arrow.down") { keepTemporary() }
                        Divider()
                    }
                    Button("New conversation", systemImage: "square.and.pencil") {
                        // From a Code session the page for a new one comes, with a box of its own.
                        let code = session?.mode == "code"
                        ChatNav.newConversation(store)
                        if !code { hub.takeCursor() }
                    }
                    if Following.next(store.sessions, current: store.selected) != nil { Button("Next chat that needs you", systemImage: "arrow.right.circle") { NotificationCenter.default.post(name: .atelierNextSession, object: nil) } }
                    if !isEmpty { Button("Find in chat", systemImage: "magnifyingglass") { openFind() } }
                    if let session, !session.isTemporary, session.mode == "code" { Button("Session details", systemImage: "info.circle") { sheet = .details } }
                    if let id = session?.projectID { Button("Go to project", systemImage: "folder") { ChatPages.show(project: id) } }
                    Button("Context and usage", systemImage: "chart.pie") { sheet = .usage }
                    if !store.artifacts.isEmpty { Button("Artifacts (\(store.artifacts.count))", systemImage: "doc.on.doc") { showArtifacts = true } }
                    if let session, !session.isTemporary {
                        Button("Side chats", systemImage: "bubble.left.and.text.bubble.right") { sheet = .sideChats }
                        Button("Co-op", systemImage: "person.2") { sheet = .coop }
                        Button("Summarize the conversation", systemImage: "arrow.down.right.and.arrow.up.left") {
                            Notices.ask("Summarize this conversation?", "Earlier messages are replaced by a summary to free up room. The conversation goes on from there.", action: "Summarize", destructive: false) {
                                Task { do { try await ChatActions.compact(store) } catch { store.error = ChatError.text(error) } }
                            }
                        }
                        if !store.authStatus["local"].bool, !session.isGuest {
                            Toggle(isOn: Binding(get: { session.remoteControl && hub.prefs["remoteControl"] != .bool(false) }, set: { value in Task { do { try await ChatActions.update(store, session.id, ["remoteControl": .bool(value)]) } catch { store.error = ChatError.text(error) } } })) { Label(hub.prefs["remoteControl"] == .bool(false) ? "Remote control is off for your account" : "Remote control", systemImage: "antenna.radiowaves.left.and.right") }.disabled(hub.prefs["remoteControl"] == .bool(false))
                        }
                        if session.mode == "code" { CodeToolsMenu(store: store) }
                    }
                } label: { Image(systemName: "ellipsis") }.called("Conversation actions")
                .popoverOnAPad(isPresented: panelShown, size: panelSize) { chatPanel }
            }
        }
    }

    private var panelShown: Binding<Bool> { Binding(get: { sheet != nil }, set: { if !$0 { sheet = nil } }) }
    private var panelSize: CGSize {
        switch sheet ?? lastSheet {
        case .usage: CGSize(width: 420, height: 660)
        case .details: CGSize(width: 440, height: 660)
        case .coop: CGSize(width: 400, height: 480)
        case .sideChats: CGSize(width: 400, height: 440)
        }
    }

    @ViewBuilder private var chatPanel: some View {
        // Which one it was stays while it closes.
        switch sheet ?? lastSheet {
        case .usage: UsageView(store: store)
        case .coop: ChatCoopSheet(store: store)
        case .sideChats: ChatSideChatsSheet(store: store) { id in sheet = nil; Task { await ChatNav.open(store, id) } }
        case .details: CodeSessionDetailsSheet(store: store) { openArtifact($0) }
        }
    }

    // MARK: banners

    private var offline: some View {
        HStack(spacing: 10) {
            Image(systemName: store.updating == nil ? "wifi.slash" : "arrow.down.circle")
            Text(store.updating?.words ?? "Reconnecting. Your draft stays on this device.").font(.footnote)
            Spacer()
            Button("Retry") { Task { await store.reconnectNow() } }.font(.footnote.weight(.semibold)).tint(Theme.clay)
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(store.updating == nil ? Theme.waiting.opacity(0.16) : Theme.fill)
        .foregroundStyle(Theme.ink)
        .accessibilityElement(children: .combine)
    }

    /// A side chat is a conversation of its own that was asked beside another: back to it, or close this one.
    private func sideChatBar(_ parent: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "bubble.left.and.text.bubble.right")
            Text("Side chat").font(.subheadline.weight(.semibold))
            Spacer(minLength: 0)
            Button { Task { await ChatNav.open(store, parent) } } label: { Label(store.sessions.first { $0.id == parent }?.displayTitle ?? "Back", systemImage: "chevron.backward").font(.footnote.weight(.semibold)).lineLimit(1) }
            Button(role: .destructive) {
                guard let id = store.selected else { return }
                Notices.ask("Delete this side chat?", "Its messages are deleted. This can't be undone.", action: "Delete") {
                    Task { do { try await ChatActions.delete(store, id); hub.sideChatParent[id] = nil; await ChatNav.open(store, parent) } catch { store.error = ChatError.text(error) } }
                }
            } label: { Image(systemName: "trash") }.called("Delete side chat")
        }
        .tint(Theme.clay).padding(.horizontal, 16).padding(.vertical, 9).background(Theme.fill)
        .accessibilityElement(children: .contain)
    }

    // MARK: the page

    /// Which page the conversation area shows; a change between them is a fade, never a switch.
    private enum Page: Equatable { case failed, loading, starting, greeting, chat }
    private var page: Page {
        if hub.openError != nil, store.selected != nil, !ChatNav.loaded(store) { return .failed }
        // While a conversation is being started the first message stays on screen, so the greeting never comes back for a moment.
        if starting != nil, isEmpty { return .starting }
        if !ChatNav.loaded(store) { return .loading }
        return isEmpty ? .greeting : .chat
    }

    /// The first message, before the conversation shows it: being sent, or waiting for a connection.
    private var starting: ChatStarting? { hub.starting ?? hub.onItsWay }

    @ViewBuilder private var content: some View {
        Group {
            switch page {
            case .failed:
                ScrollView { InlineError(message: hub.openError ?? "") { if let id = store.selected { Task { await ChatNav.open(store, id) } } }.padding(.top, 60) }.transition(.opacity)
            case .loading: ChatSkeleton().transition(.opacity)
            case .greeting: (wide ? AnyView(centeredStart) : AnyView(NewConversation(store: store))).transition(.opacity.combined(with: .scale(scale: 0.97)))
            // The first message is shown by the same view that shows the conversation, so when the conversation opens
            // nothing is replaced: the real message simply takes the place of the one that was waiting.
            case .starting, .chat: Reading { transcript }.transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.4), value: page)
        .overlay(alignment: .top) {
            if page == .greeting, let note = hub.endedNote {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "info.circle").foregroundStyle(Theme.clay)
                    Text(note).font(.footnote).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button { hub.endedNote = nil } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)) }
                        .buttonStyle(.plain).foregroundStyle(Theme.inkMuted).called("Dismiss")
                }
                .padding(14).background(Theme.fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .frame(maxWidth: Theme.readingWidth)
                .padding(.horizontal, 16).padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.3), value: hub.endedNote)
        // Something outside the app asked for a chat: what lies over this page would hide it. An iPad's side panel doesn't.
        .onReceive(NotificationCenter.default.publisher(for: .atelierCloseSheets)) { _ in
            modelPicker = false; sheet = nil; wholeFile = nil; openingArtifact = nil; prompt.remind = nil
            if !wide { showArtifacts = false }
        }
        .onChange(of: isEmpty) { _, empty in if !empty { hub.starting = nil } }
        .onChange(of: hub.edited) { _, _ in follow = true }
        .onChange(of: editingHere) { _, here in if !here { hub.editing = nil } }
        .onAppear { if !editingHere { hub.editing = nil } }
        .task(id: hub.starting?.id) {
            // If nothing came of it (the send failed), the greeting returns after a few seconds.
            guard hub.starting != nil else { return }
            try? await Task.sleep(for: .seconds(8))
            if !Task.isCancelled { hub.starting = nil }
        }
    }

    private var transcript: some View {
        let branch = Branching.resolve(messages: store.transcript.messages, siblings: store.transcript.snapshot["siblings"])
        let snapshot = store.transcript.snapshot
        let retried = hub.retrying.flatMap { id in branch.messages.firstIndex { $0["id"].string == id } }
        let messages = retried.map { Array(branch.messages[..<$0]) } ?? branch.messages
        let turns = Turn.build(messages, streamingMessageID: snapshot["streamingMessageId"].stringOrNil, stopReasons: hub.stopReasons, newFrom: store.newFrom)
        // Once the last reply ended on its own the run only checks the turn, out of view: the reply shows as finished. If the
        // check sends the model back to work, its next step shows.
        let running = (self.running && !Self.finishedReply(messages, hub.stopReasons)) || retried != nil
        let line = ChatRunLine(snapshot: snapshot, end: turns.last, code: session?.mode == "code")
        return ScrollViewReader { proxy in
            ScrollView {
                transcriptStack(laziness: turns.count > 60) {
                    if turns.isEmpty, let starting {
                        ChatStartingBubble(starting: starting, store: store)
                        if store.isStalled { ChatSendingNote().frame(maxWidth: .infinity, alignment: .trailing) } else { ChatRunLine(snapshot: .null, end: nil) }
                    }
                    ForEach(Array(turns.enumerated()), id: \.element.id) { index, turn in
                        if turn.isNew { ChatNewLine().padding(.top, 14).id(ChatNewLine.place) }
                        TurnView(turn: turn, store: store, snapshot: snapshot, isLast: index == turns.count - 1, running: running && index == turns.count - 1, onEdit: { edit($0) }, onOpenArtifact: { openArtifact($0) }, onViewEdit: { viewEdit($0) }, editing: hub.editing == turn.id, siblings: branch.siblings, lineBelow: line.speaks, flight: turn.role == .user ? flight : nil).equatable().id(turn.id)
                    }
                    if running { line.transition(.opacity) }
                    if running, offer, !Self.writing(turns.last, snapshot) { NotifyOffer { offer = false }.transition(.opacity).onAppear { if !offered { offered = true; NotifyOffer.noteShown() } } }
                    if store.transcript.pending != .null { InteractionView(store: store, pending: store.transcript.pending).id(store.transcript.pending["id"].string) }
                    ForEach(snapshot["outbox"].array, id: \.self) { item in ChatOutboxRow(store: store, item: item, coop: coop) }
                    if !turns.isEmpty, let outgoing = hub.outgoing ?? hub.onItsWay {
                        VStack(alignment: .trailing, spacing: 0) {
                            ChatStartingBubble(starting: outgoing, store: store, flight: flight)
                            ChatSendingNote(asks: store.asksAboutDelivery)
                        }.id("outgoing").transition(.opacity)
                    }
                    if store.transcript.status == "interrupted" {
                        HStack(spacing: 12) {
                            Text("Atelier restarted and cut off this reply.").font(.subheadline).foregroundStyle(Theme.inkMuted)
                            Button { Task { do { try await ChatActions.carryOn(store) } catch { store.error = ChatError.text(error) } } } label: { Label("Continue", systemImage: "arrow.clockwise") }.buttonStyle(.bordered).tint(Theme.clay)
                        }
                    }
                    // A lone widget shows itself above: a row that counts it says nothing.
                    if store.artifacts.count > 1 || store.artifacts.first.map({ $0["type"].string != "widget" }) == true { artifactsEntry }
                }
                .animation(.smooth(duration: 0.3), value: running && offer && !Self.writing(turns.last, snapshot))
                .background { ChatPageProbe(follower: follower).accessibilityHidden(true) }
                .frame(maxWidth: Theme.readingWidth, alignment: .leading)
                // As much room under the last line as the suggestion has under it.
                .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, ChatSuggestionPill.gap)
                .frame(maxWidth: .infinity)
            }
            // Only while it opens: left on, the system itself holds the page to its end from then on, one hop for every line.
            .defaultScrollAnchor(placing ? .bottom : nil, for: .initialOffset)
            .defaultScrollAnchor(.top, for: .alignment)
            .scrollDismissesKeyboard(.interactively)
            // The text goes behind the message box and is cut off there (`ChatDock`): nothing fades above it.
            .scrollEdgeEffectHidden(true, for: .bottom)
            // Soft at the top: the hard style fills the top with the system's black on some iPadOS versions (a black bar across the
            // page once the keyboard pushes the text under the bar), where the soft one fades like the page.
            .scrollEdgeEffectStyle(.soft, for: .top)
            .onScrollPhaseChange { before, phase in
                scrolling = phase == .interacting
                // Only where the person's own movement ends decides: the page gliding after the text never lets go of it.
                if phase == .interacting { follow = false; touched = true } else if phase == .idle, touched { touched = false; follow = follow || atEnd }
                if phase == .interacting { follower.touched() } else if before == .interacting { follower.released() }
                if phase == .idle { follower.wake() }
            }
            .onScrollGeometryChange(for: CGSize.self) { CGSize(width: $0.containerSize.height, height: $0.contentSize.height) } action: { _, _ in
                follower.wake()
            }
            .onAppear {
                follower.place = { now in
                    nearBottom = now.near; atEnd = now.reached
                    if now.reached, !scrolling { follow = true }
                }
            }
            .onChange(of: follow && !scrolling, initial: true) { _, on in follower.following = on }
            .onChange(of: reduceMotion, initial: true) { _, on in follower.reduceMotion = on }
            .onChange(of: self.running, initial: true) { _, on in follower.live = on; follower.cameHome = { follow = true } }
            .onChange(of: store.opened, initial: true) { _, _ in follower.settled = .now + 0.8; placing = true }
            .task(id: store.opened) { try? await Task.sleep(for: .seconds(0.8)); if !Task.isCancelled { placing = false } }
            .onChange(of: retried == nil) { _, gone in if gone { hub.retrying = nil } }
            .task(id: store.opened) {
                guard placed != store.opened else { return }
                defer { placed = store.opened }
                guard store.newFrom != nil else { return }
                follow = false; follower.following = false
                // In a long conversation the reply with the line in it has to be laid out first.
                if let turn = turns.last(where: { $0.isNew || $0.blocks.contains { if case .new = $0 { true } else { false } } }) { proxy.scrollTo(turn.id, anchor: .top) }
                proxy.scrollTo(ChatNewLine.place, anchor: .top)
                // Once more when the texts above have their real heights.
                try? await Task.sleep(for: .milliseconds(120))
                guard !scrolling else { return }
                proxy.scrollTo(ChatNewLine.place, anchor: .top)
                // Where all of it fits, this is the end, and it goes on being followed.
                try? await Task.sleep(for: .milliseconds(120))
                if !scrolling, atEnd { follow = true }
            }
            .task(id: "\(store.opened) \(running)") {
                offer = false; offered = false
                if running, await NotifyOffer.due(store) { withAnimation { offer = true } }
            }
            .task(id: "\(hub.editing ?? "") \(keyboard > 0)") {
                guard let id = hub.editing else { return }
                follow = false; follower.following = false
                // The bubble right above the keyboard, with its buttons; once more when the keyboard is all the way up.
                for wait in [60, 280] {
                    try? await Task.sleep(for: .milliseconds(wait))
                    guard !Task.isCancelled, !scrolling else { return }
                    withAnimation(.smooth(duration: 0.25)) { proxy.scrollTo(id, anchor: .bottom) }
                }
            }
            .onChange(of: find.open) { _, open in if open { find.read(turns) } }
            .onChange(of: turns.last?.lastMessageID) { _, _ in if find.open { find.read(turns) } }
            .onChange(of: find.current) { _, spot in
                guard let spot else { return }
                follow = false; follower.following = false
                // A turn far away isn't laid out yet: first to it, then to the line.
                proxy.scrollTo(spot.turn, anchor: .center)
                Task { withAnimation(.snappy) { proxy.scrollTo(turns.first { $0.id == spot.turn }?.role == .user ? spot.turn : ChatFind.anchor(spot.block, spot.line), anchor: .center) } }
            }
            .overlay(alignment: .top) { UnderTheTitle() }
            .overlay(alignment: .bottomTrailing) {
                // At the side: in the middle it stood on the words one was reading.
                // Only when the page is really away from the end: touching or pulling it at the end does not call for it.
                if !follow, !nearBottom {
                    Button { follow = true } label: {
                        Image(systemName: "arrow.down").font(.system(size: 15, weight: .regular)).foregroundStyle(Theme.ink)
                            .frame(width: 38, height: 38)
                            .background(Theme.surface, in: Circle())
                            .overlay(Circle().stroke(Theme.hairline, lineWidth: 0.5))
                            .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain).pointer(Circle())
                    .called(running ? "Scroll to the end, still working" : "Scroll to the end")
                    .padding(.bottom, 12).padding(.trailing, 16)
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .animation(.snappy, value: !follow && !nearBottom)
        }
    }

    /// The message being edited is on the page: another version of the chat, or another chat, may be by now.
    private var editingHere: Bool {
        guard let id = hub.editing else { return false }
        return Branching.resolve(messages: store.transcript.messages, siblings: store.transcript.snapshot["siblings"]).messages.contains { $0["id"].string == id }
    }

    private func edit(_ id: String) {
        find.close()
        withAnimation(.smooth(duration: 0.25)) { hub.editing = id }
    }

    @ViewBuilder private func transcriptStack<Content: View>(laziness lazy: Bool, @ViewBuilder _ content: () -> Content) -> some View {
        if lazy { LazyVStack(alignment: .leading, spacing: 26) { content() } }
        else { VStack(alignment: .leading, spacing: 26) { content() } }
    }

    /// Whether the answer itself is on its way: it is as good as done then, and no longer something to be told about later. Once
    /// the reply goes on to another step it isn't any more.
    static func writing(_ last: Turn?, _ snapshot: JSON) -> Bool {
        guard last?.role == .assistant, case .text? = last?.blocks.last else { return false }
        return snapshot["phase"].string.isEmpty && !snapshot["compacting"].bool && snapshot["queued"] == .null
    }

    /// Whether the conversation ends on a reply that finished on its own (not one that stopped for tools or is streaming).
    static func finishedReply(_ messages: [JSON], _ reasons: [String: String]) -> Bool {
        guard let last = messages.last, last["role"].string == "assistant" else { return false }
        return (last["stopReason"].stringOrNil ?? reasons[last["id"].string]) == "end"
    }

    private var artifactsEntry: some View {
        Button { showArtifacts = true } label: {
            HStack(spacing: 12) {
                Image(systemName: "doc.on.doc").foregroundStyle(Theme.clay)
                Text("\(store.artifacts.count) artifact\(store.artifacts.count == 1 ? "" : "s")").font(.subheadline.weight(.medium))
                Spacer()
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted)
            }
            .padding(.horizontal, 16).padding(.vertical, 14).card(radius: 16)
        }.buttonStyle(.plain).pointer(.rect(cornerRadius: 16))
    }

    /// On an iPad the new-conversation page is one group in the middle: the greeting, and the box right under it.
    private var centeredStart: some View {
        // The gaps belong to the parts, so that nothing is left of one that is empty.
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            // It gets what the box leaves over, and gives way first.
            NewConversation(store: store, inline: true).padding(.vertical, 30).layoutPriority(1)
                // The effort panel is taller than the box and reaches up here.
                .opacity(panels.effort ? 0 : 1).animation(.snappy(duration: 0.22), value: panels.effort)
            // Over the artifacts under it, which the effort panel darkens too.
            bottom.zIndex(1)
            // Empty while there is a keyboard.
            ChatRecentArtifacts(store: store).padding(.vertical, keysOnScreen ? 0 : 30)
            // In the upper middle of the page, but right above the keyboard while there is one: the room left over goes above.
            if !keysOnScreen { Spacer(minLength: 0); Spacer(minLength: 0) }
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: below the page

    private var bottom: some View {
        BoxStack(spacing: 10) {
            Reading { aboveBox }
            CodeSessionStrip(store: store)
            // Its gap is its own, so that nothing is left of it once it is put away.
            Reading { suggestion }.layoutValue(key: BoxStack.OwnGap.self, value: true)
            composer
        }
        .frame(maxWidth: Theme.readingWidth + 40)
        .padding(.horizontal, 12).padding(.bottom, wide && keyboard > 0 ? 12 : 6)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var aboveBox: some View {
        let snapshot = store.transcript.snapshot
        let todos = snapshot["todos"].array
        Group {
            if store.selected != nil, !todos.isEmpty, todos.contains(where: { $0["status"].string != "completed" }) || running { TodosCard(todos: todos).transition(.move(edge: .bottom).combined(with: .opacity)) }
            limitBanner
            if coop["hostAway"].bool || hub.hostAway[store.selected ?? ""] == true {
                Label("The host's computer is away. What you send waits for it.", systemImage: "moon.zzz").font(.footnote).foregroundStyle(Theme.ink).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Theme.waiting.opacity(0.16), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            if let line = typingLine { Text(line).font(.footnote).foregroundStyle(Theme.inkMuted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8) }
            if hub.waiting?.box == store.box, !store.isReady(store.box) {
                Text(store.connected ? "Your message goes out in a moment." : "Your message goes out once Atelier is connected.").font(.footnote).foregroundStyle(Theme.inkMuted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
            }
            if store.uncertainDelivery, !store.isSending, store.asksAboutDelivery || !store.connected {
                // The message itself is in the page.
                VStack(alignment: .leading, spacing: 8) {
                    if store.asksAboutDelivery { Label("The last message may not have arrived.", systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.ink) }
                    else { Text("Your message goes out once Atelier is connected.").font(.footnote).foregroundStyle(Theme.ink) }
                    HStack(spacing: 20) {
                        if store.connected { Button("Check and send again") { Task { do { try await store.reconcileSend() } catch { store.error = ChatError.text(error) } } } }
                        Button("Put it back in the box") { store.takeBack() }
                    }.font(.footnote.weight(.semibold)).tint(Theme.clay)
                }.padding(14).frame(maxWidth: .infinity, alignment: .leading).background(store.asksAboutDelivery ? Theme.waiting.opacity(0.16) : Theme.fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
        }
        .animation(.snappy, value: todos.count)
    }

    @ViewBuilder private var suggestion: some View {
        if let id = store.selected {
            let text = hub.suggestion[id] ?? store.transcript.snapshot["suggestion"].string
            let stands = store.draft.isEmpty && store.attachments.isEmpty && !text.isEmpty && !running && readOnly == nil && !ChatSuggestions.isPutAway(text, in: id)
            ChatSuggestionPill(text: stands ? text : nil, send: { sendSuggestion($0, from: $1) }, dismiss: {
                ChatSuggestions.putAway(text, in: id)
                hub.suggestion[id] = ""
            }).id(id)
        }
    }

    /// The suggestion goes out as it is, and the pill becomes the message.
    private func sendSuggestion(_ suggestion: String, from place: CGRect) {
        guard let id = store.selected else { return }
        let text = ChatSuggestions.plain(suggestion)
        // It can't go now: it waits in the box, like anything written.
        guard store.connected, !store.uncertainDelivery, !store.isSending else { hub.suggestion[id] = ""; store.draft = text; return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        if keysOnScreen { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
        if !reduceMotion, !text.hasPrefix("/") { flight.begin(text, from: place, known: Set(store.transcript.messages.map { $0["id"].string })) }
        hub.suggestion[id] = ""
        follow = true
        Task { if !(await ChatSend.submit(store: store, hub: hub, hooks: hooks, words: text)) { flight.end() } }
    }

    @ViewBuilder private var limitBanner: some View {
        let context = store.transcript.snapshot["context"]
        let warning = hub.limitWarning[store.selected ?? ""] ?? store.transcript.snapshot["limitWarning"]
        if warning != .null, !warning["message"].string.isEmpty {
            Button { sheet = .usage } label: {
                HStack(spacing: 8) {
                    Image(systemName: "gauge.with.dots.needle.67percent")
                    Text(warning["message"].string).font(.footnote.weight(.medium)).multilineTextAlignment(.leading)
                    Image(systemName: "chevron.right").font(.caption2.weight(.bold))
                }.foregroundStyle(Theme.ink).padding(.horizontal, 14).padding(.vertical, 9).glassEffect(.regular.tint(Theme.waiting.opacity(0.25)), in: .rect(cornerRadius: 18))
            }.buttonStyle(.plain)
        } else if context["limit"].int > 0, Double(context["used"].int) / Double(context["limit"].int) >= 0.8 {
            Button { sheet = .usage } label: {
                HStack(spacing: 8) {
                    Image(systemName: "gauge.with.dots.needle.67percent")
                    Text("This conversation is close to its limit").font(.footnote.weight(.medium))
                    Image(systemName: "chevron.right").font(.caption2.weight(.bold))
                }.foregroundStyle(Theme.ink).padding(.horizontal, 14).padding(.vertical, 9).glassEffect(.regular.tint(Theme.waiting.opacity(0.25)), in: .capsule)
            }.buttonStyle(.plain)
        }
    }

    private var typingLine: String? {
        guard shared, let id = store.selected else { return nil }
        let me = coop["me"].string
        let names = (hub.typing[id] ?? [:]).filter { $0.key != me && Date.now.timeIntervalSince($0.value) < 5 }.keys.compactMap { key in coop["participants"].array.first { $0["id"].string == key }?["name"].string }.sorted()
        switch names.count {
        case 0: return nil
        case 1: return "\(names[0]) is typing…"
        case 2: return "\(names[0]) and \(names[1]) are typing…"
        default: return "\(names.count) people are typing…"
        }
    }

    private var hooks: ChatSend.Hooks {
        ChatSend.Hooks(newConversation: { ChatNav.newConversation(store, project: session?.projectID) }, openModelPicker: { modelPicker = true }, openSideChats: { sheet = .sideChats }, notify: { store.notify($0) })
    }

    private var composer: some View {
        ChatComposer(
            store: store, hub: hub, session: session, running: running,
            placeholder: store.project.flatMap { id in store.projects.first { $0["id"].string == id }?["name"].stringOrNil }.map { "New chat in \($0)" } ?? "Message Atelier",
            readOnly: readOnly,
            hooks: hooks,
            onSent: { follow = true },
            docked: !(isEmpty && wide),
            panels: panels,
            modelPicker: $modelPicker
        )
    }

    // MARK: actions

    private func stop() { Task { do { try await ChatActions.stop(store) } catch { store.error = ChatError.text(error) } } }

    private func openFind() { withAnimation(.snappy) { find.open = true }; find.asked += 1 }

    /// What is dropped on the page or picked in the + sheet goes into the box of the chat that was open then.
    private var attach: DroppedFiles.Take {
        { [store, hub, box = store.box] data, name, mime in await ChatAttach.add(data, name: name, mime: mime, to: box, store: store, hub: hub) }
    }

    /// Deletes the temporary chat that is open, now, and leaves it for a new conversation.
    private func deleteTemporaryNow() {
        guard let id = store.selected else { return }
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        Task {
            do {
                try await ChatActions.delete(store, id)
                ChatNav.newConversation(store)
            } catch let error where AppStore.isGone(error) {
                // Already gone: nothing is left to delete.
                ChatNav.newConversation(store)
            } catch { store.error = ChatError.text(error) }
        }
    }

    /// Makes the temporary chat that is open an ordinary one.
    private func keepTemporary() {
        guard let id = store.selected else { return }
        Task {
            do {
                try await ChatActions.keep(store, id)
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                store.notify("Chat kept")
            } catch let MobileError.rpc(code, _, _, _) where code == -32601 {
                // A server from before this existed doesn't know the call.
                store.error = "This server needs to be updated before it can keep a temporary chat."
            } catch let error where AppStore.isGone(error) {
                store.conversationEnded()
            } catch { store.error = ChatError.text(error) }
        }
    }

    private func openArtifact(_ summary: JSON) {
        let id = summary["id"].string
        guard hub.opening != id else { return }
        hub.opening = id
        Task {
            defer { if hub.opening == id { hub.opening = nil } }
            do { openingArtifact = try await store.rpc.call("artifacts.get", ["id": summary["id"]]) } catch { store.error = ChatError.text(error) }
        }
    }

    private func viewEdit(_ step: ToolStep) {
        Task {
            do { wholeFile = try await store.rpc.call("chat.editPreview", ["sessionId": .string(store.selected ?? ""), "callId": .string(step.id)]) } catch { store.error = ChatError.text(error) }
        }
    }

    /// Tells the others in a shared conversation that this person is typing, at most every two seconds.
    private func ping() {
        guard shared, coop["role"].string != "viewer", let id = store.selected, !store.draft.isEmpty, Date.now.timeIntervalSince(lastTyping) > 2 else { return }
        lastTyping = .now
        Task { _ = try? await store.rpc.call("coop.typing", ["sessionId": .string(id)]) }
    }
}

// MARK: - New conversation

/// The new-conversation page: a greeting, what to try, and the box below it.
struct NewConversation: View {
    let store: AppStore
    /// Without the spacers that centre it on its own: the caller places it.
    var inline = false
    @State private var starter: ChatStarter?
    @State private var naming = false
    @State private var projectName = ""
    private var hub: ChatHub { ChatHub.of(store) }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: .now)
        if hour < 5 { return "Hello, night owl" }
        let part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
        let name = (hub.callMe.isEmpty ? store.userName : hub.callMe).components(separatedBy: " ").first ?? ""
        return name.isEmpty ? part : "\(part), \(name)"
    }
    /// The list has been read. Before that everyone seems to have no chats, and the starters would come and go with every start.
    private var listKnown: Bool { hub.listLoaded || !store.sessions.isEmpty }
    /// The server has no model at all: a message would only come back with that.
    private var noModels: Bool { store.modelsKnown && !store.models.contains { !$0["hidden"].bool } }
    private var fewChats: Bool { listKnown && store.sessions.filter { $0.mode == "chat" && !$0.archived }.count < 5 }
    private var temporary: Bool { hub.newOptions.temporary }
    /// A temporary chat belongs to no project.
    private var offersProject: Bool { !temporary }

    var body: some View {
        Group {
            // With the keyboard and the "/" list open there may be no room: less of it then, never under the title.
            if inline { ViewThatFits(in: .vertical) { page(); page(mark: false); Color.clear.frame(height: 0) } } else { ViewThatFits(in: .vertical) { page(); page(mark: false); Color.clear } }
        }
        .animation(.smooth(duration: 0.4), value: temporary)
        .animation(.smooth(duration: 0.3), value: fewChats)
        .alert("New project", isPresented: $naming) {
            TextField("Name", text: $projectName)
            Button("Cancel", role: .cancel) {}
            Button("Create") {
                let name = projectName
                Task { do { let project = try await ChatActions.createProject(store, name: name, description: ""); store.project = project["id"].string } catch { store.error = ChatError.text(error) } }
            }
        }
    }

    private func page(mark: Bool = true) -> some View {
        VStack(spacing: 18) {
            if !inline { Spacer(minLength: 0) }
            if mark {
                ZStack {
                    AtelierMark(size: 54).opacity(temporary ? 0 : 1).scaleEffect(temporary ? 0.8 : 1)
                    Image(systemName: "circle.dashed").font(.system(size: 46, weight: .light)).foregroundStyle(Theme.inkSecondary).opacity(temporary ? 1 : 0).scaleEffect(temporary ? 1 : 1.2)
                }
            }
            Text(temporary ? "You're in a temporary chat" : greeting).font(.system(.title, design: .serif, weight: .medium)).multilineTextAlignment(.center).foregroundStyle(Theme.ink).minimumScaleFactor(0.8)
                .contentTransition(.opacity)
            if temporary {
                Text(hub.temporaryMode == "fresh" ? "It stays out of your history, and starts fresh: no memory, personal instructions or projects. It is deleted when you leave it." : "It stays out of your history and memory, and is deleted when you leave it.")
                    .font(.footnote).foregroundStyle(Theme.inkMuted).multilineTextAlignment(.center).frame(maxWidth: 360)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
            if offersProject { projectChip.transition(.opacity) }
            if noModels { NoModelsNote(store: store) { openSettings(.providers) }.padding(18).frame(maxWidth: 420, alignment: .leading).card(radius: 18).transition(.opacity) }
            else if !temporary, fewChats { starters.transition(.opacity) }
            if !inline { Spacer(minLength: 0); Spacer(minLength: 0) }
        }
        .padding(.horizontal, inline ? 0 : 24).padding(.vertical, inline ? 0 : 8).frame(maxWidth: .infinity)
    }

    private var projectChip: some View {
        let current = store.project.flatMap { id in store.projects.first { $0["id"].string == id } }
        return Menu {
            Button { store.project = nil } label: { if current == nil { Label("No project", systemImage: "checkmark") } else { Text("No project") } }
            if !store.projects.isEmpty { Divider() }
            ForEach(store.projects, id: \.self) { project in
                Button { store.project = project["id"].string } label: { if project["id"].string == store.project { Label(project["name"].string, systemImage: "checkmark") } else { Text(project["name"].string) } }
            }
            Divider()
            Button("New project…", systemImage: "plus") { projectName = ""; naming = true }
        } label: {
            Label(current?["name"].string ?? "Project", systemImage: "folder").font(.subheadline.weight(.medium)).foregroundStyle(Theme.inkSecondary)
                .padding(.horizontal, 14).padding(.vertical, 8).background(Theme.fill, in: Capsule())
        }.pointer(Capsule()).accessibilityLabel("Project: \(current?["name"].string ?? "none")")
    }

    /// The page stands in the middle, so whatever changes its height moves all of it: that has to be seen as a movement.
    private func show(_ next: ChatStarter?) { withAnimation(.smooth(duration: 0.3)) { starter = next } }

    private var starterChips: some View {
        HStack(spacing: 8) {
            ForEach(ChatStarter.all) { item in starterChip(item.title, item.symbol) { show(item) } }
            starterChip("Surprise me", "dice") { show(ChatStarter(title: "Surprise me", symbol: "dice", prompts: Array(ChatStarter.surprises.shuffled().prefix(4)))) }
        }.padding(.horizontal, 4)
    }

    private func starterChip(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol).font(.subheadline).foregroundStyle(Theme.inkSecondary).lineLimit(1).fixedSize().padding(.horizontal, 12).padding(.vertical, 8)
                .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1)).contentShape(Capsule())
        }.buttonStyle(.plain).pointer(Capsule())
    }

    private var starters: some View {
        VStack(spacing: 10) {
            if let starter {
                VStack(spacing: 0) {
                    HStack { Label(starter.title, systemImage: starter.symbol).font(.subheadline.weight(.medium)); Spacer(); Button { show(nil) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.inkMuted) }.buttonStyle(.plain).pointer(Circle()).called("Close") }.padding(14)
                    ForEach(starter.prompts, id: \.self) { prompt in
                        Divider().overlay(Theme.hairline)
                        Button { store.draft = prompt; show(nil); hub.takeCursor() } label: { Text(prompt.trimmingCharacters(in: .whitespaces)).font(.subheadline).foregroundStyle(Theme.ink).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).padding(14).contentShape(Rectangle()) }.buttonStyle(.plain).pointer(.rect(cornerRadius: 10))
                    }
                }.card(radius: 18).frame(maxWidth: 420).transition(.opacity)
            } else {
                // All of them side by side where there is room; a phone scrolls.
                ViewThatFits(in: .horizontal) {
                    starterChips
                    ScrollView(.horizontal, showsIndicators: false) { starterChips }.scrollBounceBehavior(.basedOnSize)
                }.transition(.opacity)
            }
        }.frame(maxWidth: inline ? Theme.readingWidth : 480).accessibilityElement(children: .contain)
    }
}

/// Ideas for people with few conversations: a category opens a few prompts, and picking one puts it in the box.
struct ChatStarter: Identifiable, Hashable {
    let title: String
    let symbol: String
    let prompts: [String]
    var id: String { title }

    static let all: [ChatStarter] = [
        ChatStarter(title: "Write", symbol: "pencil.line", prompts: ["Help me write a warm thank-you note to a colleague who covered for me", "Turn these rough notes into a clear project update: ", "Draft a short speaker bio for a talk about ", "Rewrite this paragraph so it reads more easily: "]),
        ChatStarter(title: "Learn", symbol: "graduationcap", prompts: ["Explain how vaccines teach the immune system, for someone curious but not a biologist", "What's the difference between weather and climate?", "Give me a ten-minute crash course on compound interest", "Quiz me on the basics of the French Revolution"]),
        ChatStarter(title: "Code", symbol: "chevron.left.forwardslash.chevron.right", prompts: ["Explain what this regular expression matches: ", "Write a Python script that renames photos by the date they were taken", "Help me understand this error message: ", "How should I structure a small REST API?"]),
        ChatStarter(title: "Life stuff", symbol: "cup.and.saucer", prompts: ["Plan a relaxed weekend in a city I've never been to", "Suggest a week of simple dinners made mostly from pantry staples", "Help me prepare for a difficult conversation with my landlord", "Make me a four-week running plan for a beginner"]),
    ]

    static let surprises = [
        "Invent a board game played with a deck of cards and a teaspoon",
        "Write a haiku from the point of view of a houseplant",
        "If octopuses built cities, what would their architecture look like?",
        "Tell the history of the sandwich as a dramatic movie trailer",
        "Design a holiday that celebrates something small and ordinary",
        "What would a weather report on Mars sound like today?",
        "Describe a color to someone who has never seen it",
        "Write a short, polite complaint letter from a cat to its owner",
    ]
}

// MARK: - Running, waiting, loading

/// "Working": three dots that rise in turn, under what the assistant has written so far.
struct Working: View {
    var size: CGFloat = 6
    var body: some View {
        // Drawn from the clock, frame by frame: a value animated between two states would only fade between them.
        TimelineView(.animation(minimumInterval: 1.0 / 30)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3) { index in
                    let wave = max(0, sin((time / 1.3 - Double(index) * 0.35) * 2 * .pi))
                    Circle().fill(Theme.inkMuted).frame(width: size, height: size)
                        .opacity(0.3 + 0.7 * wave).scaleEffect(0.8 + 0.3 * wave)
                }
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement().accessibilityLabel("The assistant is working")
    }
}

/// A small clock whose hands go round: for a request that is waiting its turn.
struct WaitingClock: View {
    @State private var spinning = false
    var body: some View {
        ZStack {
            Circle().stroke(Theme.inkMuted, lineWidth: 1.5)
            Capsule().fill(Theme.inkMuted).frame(width: 1.5, height: 5).offset(y: -2.5).rotationEffect(.degrees(spinning ? 360 : 0), anchor: .center)
                .animation(.linear(duration: 6).repeatForever(autoreverses: false), value: spinning)
            Capsule().fill(Theme.inkMuted).frame(width: 1.5, height: 3.5).offset(y: -1.75).rotationEffect(.degrees(spinning ? 360 * 12 : 0), anchor: .center)
                .animation(.linear(duration: 72).repeatForever(autoreverses: false), value: spinning)
        }
        .frame(width: 15, height: 15).padding(.vertical, 4)
        .onAppear { spinning = true }
        .accessibilityLabel("Waiting in line")
    }
}

/// The first message of a conversation that is being started, where it will be once the conversation has opened.
struct ChatStartingBubble: View {
    let starting: ChatStarting
    let store: AppStore
    var flight: ChatFlight?

    /// Built exactly as a person's message in the transcript is (same stack, same widths, the same pictures), so when the real
    /// message takes its place nothing moves.
    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            ForEach(Array(starting.parts.enumerated()), id: \.offset) { _, part in
                AttachmentView(part: part, store: store, alignment: .trailing)
            }
            if !starting.text.isEmpty {
                Text(starting.text).font(.system(.body)).foregroundStyle(Theme.ink)
                    .padding(.horizontal, 16).padding(.vertical, 11)
                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .landing(flight, flight?.carries(starting.text) ?? false)
            }
        }
        .frame(maxWidth: 560, alignment: .trailing)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 44)
        .accessibilityElement(children: .contain)
    }
}

/// What stands over the message box, one under the other. A part that is there but empty takes no gap.
struct BoxStack: Layout {
    /// This part brings the gap under it itself.
    struct OwnGap: LayoutValueKey { static let defaultValue = false }
    let spacing: CGFloat

    private func gap(after view: LayoutSubview, height: CGFloat) -> CGFloat { view[OwnGap.self] || height < 0.5 ? 0 : spacing }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let each = ProposedViewSize(width: proposal.width, height: nil)
        var size = CGSize(width: proposal.width ?? 0, height: 0)
        for (index, view) in subviews.enumerated() {
            let own = view.sizeThatFits(each)
            size.width = max(size.width, proposal.width == nil ? own.width : 0)
            size.height += own.height + (index == subviews.count - 1 ? 0 : gap(after: view, height: own.height))
        }
        return size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let each = ProposedViewSize(width: bounds.width, height: nil)
        var y = bounds.minY
        for view in subviews {
            let height = view.sizeThatFits(each).height
            view.place(at: CGPoint(x: bounds.midX, y: y), anchor: .top, proposal: each)
            y += height + gap(after: view, height: height)
        }
    }
}

/// Under a message the server hasn't confirmed: only once that takes a moment, so a quick one doesn't flash it.
struct ChatSendingNote: View {
    /// It waits for the person's word, which the line over the box asks for.
    var asks = false
    @State private var late = false
    var body: some View {
        ZStack { if late { Text(asks ? "Not sent yet" : "Sending…").font(.footnote).foregroundStyle(Theme.inkMuted).padding(.top, 6).transition(.opacity) } }
            .task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { withAnimation { late = true } } }
    }
}

/// What the run is doing now, when no step above says it: waiting in line for a local model, compacting, loading a model,
/// writing, and for how long the turn has gone on. Only one line on the page ever says that work goes on.
struct ChatRunLine: View {
    let snapshot: JSON
    /// The last turn on the page.
    let end: Turn?
    /// In a Code session the line also counts what the turn has written and how full the model's window is.
    var code = false

    static func since(_ snapshot: JSON) -> Date? {
        let started = snapshot["runStartedAt"].double
        return started > 0 ? Date(timeIntervalSince1970: started / 1000) : nil
    }

    private var waiting: Bool { snapshot["queued"] != .null }
    private var last: TurnBlock? { end?.role == .assistant ? end?.blocks.last : nil }
    /// A picture on its way, a document being written and a run of steps say themselves that work goes on.
    private var saidAbove: Bool {
        switch last {
        case .work: true
        case .media(_, let step): !step.finished
        default: false
        }
    }
    /// What only this line can say. The plain "Thinking" of a run whose thoughts show above isn't.
    private var own: Bool {
        if waiting || snapshot["compacting"].bool { return true }
        let phase = snapshot["phase"].string
        return !phase.isEmpty && !(saidAbove && phase == "thinking")
    }
    /// Whether this line says that work goes on, so the steps above don't have to.
    var speaks: Bool { own }

    private func text(_ seconds: Double) -> String {
        if waiting {
            let ahead = snapshot["queued"].int
            return ahead > 0 ? "Waiting in line for the model, \(ChatText.plural(ahead, "request")) ahead" : "Waiting for the model"
        }
        if snapshot["compacting"].bool { return "Compacting the conversation" }
        let phase = snapshot["phase"].string
        if phase == "retrying" { return "Connection interrupted. Retry \(max(1, snapshot["retryAttempt"].int)) of 10" }
        if let said = RunPhase.text(phase, seconds: seconds) { return said }
        if case .text? = last { return "Writing" }
        return "Working"
    }

    /// "↓ 3.2k tokens · context 41k / 200k", from what the server has counted.
    private var counts: String? {
        guard code, !snapshot["compacting"].bool, let end else { return nil }
        let ids = Set(end.messageIDs)
        let written = end.role == .assistant ? snapshot["messages"].array.filter { ids.contains($0["id"].string) }.reduce(0) { $0 + $1["usage"]["output"].double } : 0
        let context = snapshot["context"]
        let parts = [written > 0 ? "↓ \(RunPhase.tokens(written)) tokens" : nil, context["limit"].int > 0 ? "context \(RunPhase.tokens(context["used"].double)) / \(RunPhase.tokens(context["limit"].double))" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        if own || !saidAbove {
            let since = Self.since(snapshot)
            TimelineView(.periodic(from: since ?? .now, by: 1)) { context in
                let seconds = since.map { context.date.timeIntervalSince($0) } ?? 0
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        if waiting { WaitingClock() } else { Working() }
                        Text(text(seconds)).font(.footnote)
                        if since != nil { Text(ChatText.elapsed(seconds * 1000)).font(.footnote.monospacedDigit()) }
                    }
                    if let counts { Text(counts).font(.caption.monospacedDigit()) }
                }.foregroundStyle(Theme.inkMuted)
            }.accessibilityElement(children: .combine)
        } else if let counts { Text(counts).font(.caption.monospacedDigit()).foregroundStyle(Theme.inkMuted) }
    }
}

/// A message sent while the agent works: it waits, joins at the agent's next step, and can be taken back or sent now.
struct ChatOutboxRow: View {
    let store: AppStore
    let item: JSON
    let coop: JSON
    private var parts: [JSON] { item["parts"].array }
    private var text: String { parts.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n") }
    private var files: Int { parts.filter { ["image", "document"].contains($0["type"].string) }.count }
    private var mine: Bool { coop == .null || (item["author"].string.isEmpty ? coop["participants"].array.first { $0["role"].string == "host" }?["id"].string ?? "" : item["author"].string) == coop["me"].string }
    private var author: String { coop["participants"].array.first { $0["id"].string == item["author"].string }?["name"].string ?? "" }

    private var status: some View {
        HStack(spacing: 8) {
            Image(systemName: "clock").font(.system(size: 12)).foregroundStyle(Theme.inkMuted)
            Text(mine ? "Waiting for the next step" : "Waiting for \(author.isEmpty ? "their" : "\(author)'s") turn").font(.footnote).foregroundStyle(Theme.inkMuted)
        }
    }

    @ViewBuilder private var actions: some View {
        if mine {
            Button("Take back") { Task { do { try await ChatActions.takeBack(store, id: item["id"].string) } catch { store.error = ChatError.text(error) } } }.font(.footnote.weight(.semibold)).tint(Theme.clay)
            Button("Send now") { Task { do { try await ChatActions.sendNow(store, id: item["id"].string) } catch { store.error = ChatError.text(error) } } }.font(.footnote.weight(.semibold)).tint(Theme.clay)
        } else if coop["role"].string == "host" {
            Button("Remove") { Task { _ = try? await store.rpc.call("chat.unqueue", ["sessionId": .string(store.selected ?? ""), "id": item["id"]]) } }.font(.footnote.weight(.semibold)).tint(Theme.danger)
        }
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            if coop != .null, !author.isEmpty { ChatAuthorLabel(name: mine ? "You" : author) }
            VStack(alignment: .trailing, spacing: 4) {
                if !text.isEmpty { Text(text).font(.system(.body)).foregroundStyle(Theme.inkSecondary).multilineTextAlignment(.leading) }
                if files > 0 { Label(ChatText.plural(files, "file"), systemImage: "paperclip").font(.footnote).foregroundStyle(Theme.inkMuted) }
            }
            .padding(.horizontal, 16).padding(.vertical, 11)
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { status.lineLimit(1); actions }
                VStack(alignment: .trailing, spacing: 6) { status; HStack(spacing: 16) { actions } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 44)
        .accessibilityElement(children: .contain)
    }
}

/// A conversation on its way: shapes where the messages will be.
struct ChatSkeleton: View {
    @State private var on = false
    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            VStack(alignment: .trailing, spacing: 8) { bar(width: 220, height: 40, radius: 20).frame(maxWidth: .infinity, alignment: .trailing) }
            VStack(alignment: .leading, spacing: 10) { bar(width: 300, height: 14); bar(width: 260, height: 14); bar(width: 180, height: 14) }
            VStack(alignment: .trailing, spacing: 8) { bar(width: 160, height: 40, radius: 20).frame(maxWidth: .infinity, alignment: .trailing) }
            VStack(alignment: .leading, spacing: 10) { bar(width: 280, height: 14); bar(width: 310, height: 14); bar(width: 120, height: 14) }
            Spacer()
        }
        .padding(.horizontal, 20).padding(.top, 24).frame(maxWidth: Theme.readingWidth).frame(maxWidth: .infinity, maxHeight: .infinity)
        .opacity(on ? 0.5 : 1).onAppear { withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { on = true } }
        .accessibilityElement(children: .ignore).accessibilityLabel("Loading the conversation")
    }
    private func bar(width: CGFloat, height: CGFloat, radius: CGFloat = 7) -> some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous).fill(Theme.fill).frame(width: width, height: height)
    }
}

extension JSON: Hashable {
    func hash(into hasher: inout Hasher) { hasher.combine(pretty) }
}

/// Artifacts open as a sheet on a phone and as a side panel on an iPad.
struct ArtifactsPresenter: ViewModifier {
    let store: AppStore
    @Binding var shown: Bool
    let regular: Bool
    func body(content: Content) -> some View {
        // Both are always there. With one or the other, a window that gets narrow would build the whole conversation anew: what
        // is open over it would close, and its place would be lost.
        content
            .inspector(isPresented: Binding(get: { shown && regular }, set: { if !$0, regular { shown = false } })) { ArtifactList(store: store, embedded: true, close: { shown = false }).inspectorColumnWidth(min: 300, ideal: 400, max: 600) }
            .sheet(isPresented: Binding(get: { shown && !regular }, set: { if !$0, !regular { shown = false } })) { ArtifactList(store: store) }
    }
}

#if DEBUG
/// `--open conversation/viewer`: the full-screen picture viewer on a generated picture, for trying the swipe away.
struct DebugMediaViewer: ViewModifier {
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .onAppear {
                if Launch.route("conversation") == "attachment" {
                    // A tall phone screenshot, as in the conversation that looked wrong.
                    let tall = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 1300)).image { context in
                        UIColor(red: 0.12, green: 0.14, blue: 0.2, alpha: 1).setFill()
                        context.fill(CGRect(x: 0, y: 0, width: 600, height: 1300))
                        UIColor(red: 0.85, green: 0.47, blue: 0.34, alpha: 1).setFill()
                        context.fill(CGRect(x: 60, y: 200, width: 480, height: 600))
                    }
                    ChatBlobs.shared.seed(sha: String(repeating: "a", count: 64), image: tall)
                }
                guard Launch.route("conversation") == "viewer", !shown else { return }
                let picture = UIGraphicsImageRenderer(size: CGSize(width: 900, height: 1200)).image { context in
                    let colors = [UIColor(red: 0.85, green: 0.47, blue: 0.34, alpha: 1).cgColor, UIColor(red: 0.15, green: 0.2, blue: 0.4, alpha: 1).cgColor] as CFArray
                    let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
                    context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 900, y: 1200), options: [])
                }
                ChatBlobs.shared.seed(sha: "demo-viewer", image: picture)
                shown = true
            }
            .fullScreenCover(isPresented: $shown) {
                MediaViewer(items: [["type": "image", "blob": "demo-viewer", "mime": "image/png", "name": "Photo.jpg"]], start: 0)
            }
    }
}
#endif

/// Takes no room and no touches for a while, and keeps all it holds.
private struct PutAside: ViewModifier {
    let aside: Bool
    func body(content: Content) -> some View {
        content.frame(height: aside ? 0 : nil, alignment: .top).clipShape(Cut(on: aside)).opacity(aside ? 0 : 1).allowsHitTesting(!aside).accessibilityHidden(aside)
    }
    /// In its place, the box reaches past itself: its ground goes to the bottom of the screen (`ChatDock`), and the effort panel over its top.
    private struct Cut: Shape {
        let on: Bool
        func path(in rect: CGRect) -> Path { Path(on ? rect : rect.insetBy(dx: -4000, dy: -4000)) }
    }
}

/// The page's own ground behind the title: with the system's blur alone, a line of the chat stood right through the title and the
/// model's name. The text runs out under it, as it does behind the message box.
private struct UnderTheTitle: View {
    var body: some View {
        GeometryReader { place in
            let top = place.safeAreaInsets.top
            LinearGradient(stops: [.init(color: Theme.background, location: 0), .init(color: Theme.background.opacity(0.94), location: 0.72), .init(color: Theme.background.opacity(0), location: 1)], startPoint: .top, endPoint: .bottom)
                .frame(height: top + 14).offset(y: -top)
        }.allowsHitTesting(false).accessibilityHidden(true)
    }
}
