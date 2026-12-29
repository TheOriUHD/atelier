import GameController
import SwiftUI

enum HomeMode: String, CaseIterable, Identifiable {
    case chat = "Chat", code = "Code"
    var id: String { rawValue }
}

/// What the new-conversation pages need to offer the Chat | Code choice: which one is chosen, and how to change it (which
/// also changes the page and the list beside it).
struct HomeModeControl: @unchecked Sendable {
    var store: AppStore
    var mode: HomeMode
    var set: (HomeMode) -> Void
}

private struct HomeModeKey: EnvironmentKey { static let defaultValue: HomeModeControl? = nil }

extension EnvironmentValues {
    var homeMode: HomeModeControl? {
        get { self[HomeModeKey.self] }
        set { self[HomeModeKey.self] = newValue }
    }
}

/// The Chat | Code choice on an iPad, in the top row of a new conversation's page, centred over its box: the box and what it
/// starts depend on it. A phone keeps it in the list's own bar and shows nothing here.
struct HomeModePicker: View {
    @Environment(\.homeMode) private var control
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        if sizeClass == .regular, let control {
            ModeSwitch(store: control.store, mode: Binding(get: { control.mode }, set: { control.set($0) }), width: 200)
        }
    }
}

/// Chat | Code, with the most urgent dot of the list you aren't in on its side, as the tabs have it on the web and desktop.
struct ModeSwitch: View {
    let store: AppStore
    @Binding var mode: HomeMode
    var width: CGFloat

    var body: some View {
        let other: HomeMode = mode == .chat ? .code : .chat
        let dot = StatusDot.Kind.mostUrgent(in: store.listed(other))
        Picker("Mode", selection: $mode) { ForEach(HomeMode.allCases) { Text($0.rawValue).tag($0) } }
            .pickerStyle(.segmented).frame(width: width)
            .overlay(alignment: other == .code ? .topTrailing : .top) {
                if let dot {
                    StatusDot(kind: dot).id(dot)
                        // In the corner of its own half: Chat's half ends at the middle.
                        .offset(x: other == .code ? -9 : -11, y: 6)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .accessibilityValue(dot.map { "\(mode.rawValue). \(other.rawValue): \($0.label)" } ?? mode.rawValue)
    }
}

extension AppStore {
    /// What a tab's list holds.
    func listed(_ mode: HomeMode) -> [Conversation] {
        sessions.filter { ($0.mode == "code") == (mode == .code) && !$0.archived && !$0.isTemporary }
    }
}

extension Conversation {
    var updated: Date { Date(timeIntervalSince1970: Double(raw["updatedAt"].int) / 1000) }
    var unseen: Bool { raw["finishedUnseen"].bool }
    /// The same rule as `sessionDot` in packages/protocol/src/session-state.ts: change both together. In a co-op session,
    /// someone knocking wants the host; a question that is someone else's to answer is the session still working.
    var dot: StatusDot.Kind? {
        let coop = raw["coop"]
        if coop["role"].string == "host", !coop["knocking"].array.isEmpty { return .waiting }
        switch status {
        case "running": return .running
        case "waiting": return coop["waitingOnYou"] == .bool(false) ? .running : .waiting
        default:
            guard unseen else { return nil }
            return raw["finishedAsking"].bool ? .waiting : status == "error" ? .failed : .finished
        }
    }
}

extension StatusDot.Kind {
    /// The same rule as `urgentDot` in packages/protocol/src/session-state.ts: a finished or failed chat is news for an hour, then
    /// what works now goes first.
    static func mostUrgent(in sessions: [Conversation], now: Date = .now) -> Self? {
        let shown = Set(sessions.compactMap(\.dot))
        if shown.contains(.waiting) { return .waiting }
        let ended: [Self] = [.failed, .finished]
        if let news = ended.first(where: { kind in sessions.contains { $0.dot == kind && $0.updated >= now.addingTimeInterval(-3600) } }) { return news }
        return shown.contains(.running) ? .running : ended.first(where: shown.contains)
    }
}

/// The app once signed in: the list of conversations on the left, the conversation (or one of the pages the list leads
/// to) on the right. On a phone the two are one stack; on an iPad they sit side by side.
struct RootView: View {
    @Bindable var store: AppStore
    var startIn: HomeMode = .chat
    /// Settings, with the page to open on when something elsewhere in the app links to one. Being the presentation's own
    /// item, the page can't be lost to the timing of another sheet closing.
    @State private var settings: SettingsRequest?
    @State private var mode: HomeMode
    @State private var column: NavigationSplitViewVisibility = .all
    /// On a phone the app opens on a new conversation, ready for a question; the list is one step back.
    @State private var compactColumn: NavigationSplitViewColumn
    @State private var leftListAt: Date?
    @State private var route: ChatRoute = .conversation
    @State private var openProject: String?
    /// A new one each time a page is asked for: the page may be there already, with a project open in it, and starts over.
    @State private var visit = UUID()
    /// The list's search is open.
    @State private var searching = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.scenePhase) private var phase

    init(store: AppStore, startIn: HomeMode = .chat, onList: Bool = false) {
        self.store = store
        self.startIn = startIn
        _mode = State(initialValue: startIn)
        _compactColumn = State(initialValue: onList ? .sidebar : .detail)
    }

    /// The conversation the person is looking at and its state, once it is there and no reply is running: what tells the server
    /// it was seen, on opening it and again when a reply ends in front of them. On a phone, the list covers it.
    private var seen: String? {
        guard let id = store.selected, store.connected, phase == .active, route == .conversation, sizeClass == .regular || compactColumn == .detail,
              ChatNav.loaded(store), store.head.status != "running" else { return nil }
        return "\(id) \(store.head.status)"
    }

    /// Whether a conversation is in front of the person: on a phone the list may cover it.
    private var visible: Bool { phase == .active && route == .conversation && (sizeClass == .regular || compactColumn == .detail) }
    private var hub: ChatHub { ChatHub.of(store) }
    private var needsNewPassword: Bool { store.authStatus["user"]["mustChangePassword"].bool }

    var body: some View {
        if store.signedIn, !needsNewPassword {
            NavigationSplitView(columnVisibility: $column, preferredCompactColumn: $compactColumn) {
                ChatSidebar(store: store, mode: $mode, searching: $searching, actions: sidebarActions, route: route)
                    .navigationSplitViewColumnWidth(min: 300, ideal: 340, max: 420)
            } detail: {
                detail
            }
            .navigationSplitViewStyle(.balanced)
            .environment(\.homeMode, HomeModeControl(store: store, mode: mode, set: { switchMode($0) }))
            .tint(Theme.clay)
            .environment(\.chatServer, store.address)
            .onReceive(NotificationCenter.default.publisher(for: .atelierNewConversation)) { _ in
                // Asked for with ⌘N: the hands are on a keyboard, and Settings would hide what it opens.
                SettingsDrafts.leave {
                    settings = nil
                    if mode == .chat { hub.focusWanted = .any }
                    compose()
                }
            }
            .modifier(KeyCommands(temporary: { SettingsDrafts.leave { newTemporary() } }, search: { SettingsDrafts.leave { openSearch() } }, step: { step($0) }))
            .task { await cursorAtStart() }
            // The chat that was open is gone (New conversation in its menu, deleted, left). In Code the page for a new session comes,
            // not the one for a new chat under a switch that says Code.
            .onChange(of: store.selected) { before, now in
                // One that was deleted elsewhere stays on the conversation's page, which says so and has the text that was typed.
                if before != nil, now == nil, mode == .code, route == .conversation, hub.endedNote == nil { route = .newCode }
                // Another one opened right after it (the chat a deleted side chat belonged to).
                else if before == nil, now != nil, route == .newCode { route = .conversation }
            }
            .modifier(WaitingMessage(store: store))
            .onReceive(NotificationCenter.default.publisher(for: .atelierShowPage)) { note in
                guard let page = note.userInfo?["route"] as? ChatRoute else { return }
                show(page, project: note.userInfo?["project"] as? String)
            }
            .onReceive(NotificationCenter.default.publisher(for: .atelierNextSession)) { _ in
                SettingsDrafts.leave {
                    settings = nil
                    if let next = Following.next(store.sessions, current: seen == nil ? nil : store.selected) { open(next.id) } else { store.notify("No chat needs you") }
                }
            }
            .onChange(of: Following.needingYou(store.sessions), initial: true) { _, count in PhoneNotices.badge(count) }
            .onReceive(NotificationCenter.default.publisher(for: .atelierSettings)) { _ in
                // Open already, a second request would replace it and lose the page the person is on.
                if settings == nil { settings = SettingsRequest() }
            }
            .sheet(item: $settings) { SettingsView(store: store, start: $0.page) }
            .onReceive(NotificationCenter.default.publisher(for: .atelierOpenSettings)) { note in
                settings = SettingsRequest(page: (note.userInfo?["page"] as? String).flatMap(SettingsPageID.init(rawValue:)))
            }
            .task(id: store.connected) { if store.connected { await Push.shared.refresh() } }
            .task(id: "\(store.wanted ?? "") \(store.connected)") {
                guard store.connected, let id = store.wanted else { return }
                store.wanted = nil
                // Coming back to the list after a while starts a new chat, but not when a chat was asked for.
                leftListAt = nil
                SettingsDrafts.leave {
                    settings = nil
                    OpenSheets.close()
                    open(id)
                }
            }
            .onChange(of: phase) { _, now in
                // The system keeps the app for hours: coming back to the list after a while is opening it, too.
                if now == .background { leftListAt = sizeClass != .regular && compactColumn == .sidebar ? .now : nil }
                else if now == .active, let left = leftListAt { leftListAt = nil; if Self.startsAnew(left: left), store.wanted == nil, settings == nil { mode = .chat; compose() } }
            }
            .onChange(of: visible ? store.selected : nil, initial: true) { _, id in Push.shared.watching = id }
            .task(id: store.connected) { if store.connected { await hub.reloadAll() } }
            .onChange(of: seen, initial: true) { _, now in
                guard now != nil, let id = store.selected else { return }
                Task { _ = try? await store.rpc.call("sessions.markSeen", ["id": .string(id)]) }
            }
            .task(id: store.connected) { await hub.watchLink(connected: store.connected) }
            #if DEBUG
            // `--open settings/<page>` opens Settings on launch, with a demo or after `--autologin`.
            .onAppear { if let page = Launch.route("settings").flatMap(SettingsPageID.init(rawValue:)) { settings = SettingsRequest(page: page) } }
            #endif
            .onChange(of: store.signedIn) { _, signedIn in if !signedIn { hub.clearCaches(); PhoneNotices.badge(0) } }
            .onAppear {
                #if DEBUG
                if Demo.requested == "conversation-root" || Demo.requested == "steps" || Demo.requested == "stream" || Demo.requested == "preview-chat" { showDetail() }
                // `--rapid <ms>`: Code, then Chat again after that many milliseconds (a quick switch back and forth, as a person's finger does).
                if let wait = Launch.value("--rapid").flatMap(Double.init) {
                    Task {
                        try? await Task.sleep(for: .seconds(3))
                        switchMode(.code)
                        try? await Task.sleep(for: .milliseconds(wait))
                        switchMode(.chat)
                    }
                }
                switch Launch.route("home") {
                case "projects": route = .projects; showDetail()
                case "project": route = .projects; openProject = store.projects.first?["id"].string; showDetail()
                case "artifacts": route = .artifacts; showDetail()
                case "scheduled": route = .scheduled; showDetail()
                case "images": route = .images; showDetail()
                case "archived": route = .archived; showDetail()
                case "conversation": showDetail()
                case "newcode": route = .newCode; showDetail()
                default: break
                }
                #endif
            }
        } else { SignInView(store: store) }
    }

    static func startsAnew(left: Date, now: Date = .now) -> Bool { now.timeIntervalSince(left) >= 5 * 60 }

    private var sidebarActions: ChatSidebarActions {
        ChatSidebarActions(
            open: { open($0) },
            compose: { compose() },
            show: { show($0) },
            settings: { settings = SettingsRequest() },
            openProject: { show(.projects, project: $0) }
        )
    }

    @ViewBuilder private var detail: some View {
        // A conversation makes its own room for the keyboard; the other pages do it the same way, for their own fields only.
        if route == .conversation { ConversationView(store: store, visible: visible) } else { page.roomForItsKeyboard() }
    }

    @ViewBuilder private var page: some View {
        switch route {
        case .conversation: EmptyView()
        case .projects: ChatProjectsPage(store: store, initial: openProject, open: { open($0) }, startIn: { startIn(project: $0) }).id(visit)
        case .artifacts: NavigationStack { ArtifactsPage(store: store, openConversation: { open($0) }) }
        case .scheduled: NavigationStack { ScheduledPage(store: store, open: { open($0) }) }
        case .images: NavigationStack { GalleryPage(store: store, open: { open($0) }) }
        case .archived: NavigationStack { ChatArchivedPage(store: store, open: { open($0) }) }
        case .newCode: NewCodeSessionPage(store: store) { open($0) }
        }
    }

    /// On a phone the detail slides over the list; on an iPad the list stays where the person left it.
    private func showDetail() { compactColumn = .detail }

    private func show(_ page: ChatRoute, project: String? = nil) {
        route = page; openProject = project; visit = UUID()
        showDetail()
    }

    /// ⇧⌘N
    private func newTemporary() {
        settings = nil
        mode = .chat
        hub.focusWanted = .any
        ChatPages.newTemporaryChat(store)
        route = .conversation
        showDetail()
    }

    /// ⌘K: the search belongs to the list, so the list comes first when it is hidden.
    private func openSearch() {
        let wide = sizeClass == .regular
        let covered = settings != nil || (wide ? column == .detailOnly : compactColumn != .sidebar)
        settings = nil
        guard covered else { searching = true; return }
        if wide { withAnimation { column = .all } } else { compactColumn = .sidebar }
        Task {
            // A field that is still sliding in doesn't take the keyboard.
            try? await Task.sleep(for: .milliseconds(450))
            searching = true
        }
    }

    /// The Chat | Code choice over the box of a new conversation: the page and the list follow it.
    private func switchMode(_ new: HomeMode) {
        guard new != mode else { return }
        withAnimation(.smooth(duration: 0.25)) { mode = new }
        if new == .code { route = .newCode } else { route = .conversation; ChatNav.newConversation(store) }
        showDetail()
    }

    private func open(_ id: String) {
        // The list beside it shows what the open conversation is: chats, or Code sessions.
        if let session = store.sessions.first(where: { $0.id == id }) { mode = session.mode == "code" ? .code : .chat }
        route = .conversation
        showDetail()
        Task {
            await ChatNav.open(store, id)
            // Right after the start the list isn't there yet, and only the chat itself knows which kind it is.
            if store.selected == id, let kind = store.transcript.snapshot["session"]["mode"].stringOrNil { mode = kind == "code" ? .code : .chat }
        }
    }

    private func compose() {
        if mode == .code { route = .newCode; showDetail(); return }
        route = .conversation
        ChatNav.newConversation(store)
        showDetail()
        hub.takeCursor()
    }

    /// The app opens on a new chat: with a keyboard on the table, what is typed goes into its box.
    private func cursorAtStart() async {
        // The system says only some time after the start whether there is one.
        for _ in 0..<12 where GCKeyboard.coalesced == nil { try? await Task.sleep(for: .milliseconds(250)) }
        guard GCKeyboard.coalesced != nil else { return }
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled, visible, store.selected == nil, store.wanted == nil, WhatsNewState.shared.pending.isEmpty else { return }
        hub.takeCursor()
    }

    /// ⌥⌘↑ and ⌥⌘↓: the chat above or below the open one, in the order the list has.
    private func step(_ by: Int) {
        // What a window covers must not change behind it. Settings closes, as it does for ⌘J.
        guard settings != nil || !OpenSheets.any else { return }
        SettingsDrafts.leave {
            let current = route == .conversation ? store.selected : nil
            guard let next = ChatListLook.step(by, from: current, in: ChatListLook(store: store, hub: hub, mode: mode).order) else { return }
            settings = nil
            open(next)
        }
    }

    private func startIn(project id: String) {
        // Projects can be reached from Code, too (by search), and what starts here is a chat.
        mode = .chat
        route = .conversation
        ChatNav.newConversation(store, project: id)
        showDetail()
        hub.takeCursor()
    }
}

/// What the menu's keys ask of the page and the list beside it.
private struct KeyCommands: ViewModifier {
    let temporary: () -> Void, search: () -> Void, step: (Int) -> Void
    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .atelierNewTemporaryChat)) { _ in temporary() }
            .onReceive(NotificationCenter.default.publisher(for: .atelierSearch)) { _ in search() }
            .onReceive(NotificationCenter.default.publisher(for: .atelierStepChat)) { note in if let by = note.userInfo?["by"] as? Int { step(by) } }
    }
}

/// Sends a message that waited for its files or for the server, also when another page is open by now.
private struct WaitingMessage: ViewModifier {
    let store: AppStore
    func body(content: Content) -> some View {
        let hub = ChatHub.of(store)
        content.onChange(of: hub.waitingStep, initial: true) { _, step in if let step { ChatSend.resume(step, store: store, hub: hub) } }
    }
}

/// What lies over the app when a notification or the lock screen asks for a chat: the chat would open behind it, as if nothing happened.
@MainActor enum OpenSheets {
    /// A window, a panel or a question is open over the page.
    static var any: Bool { !shown().isEmpty }
    static func close() {
        let before = shown()
        // The pages take away their own.
        NotificationCenter.default.post(name: .atelierCloseSheets, object: nil)
        // One deeper inside (a picture, a file) goes after them. An alert stays: it asks something.
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            for controller in shown() where before.contains(controller) && !(controller is UIAlertController) { controller.dismiss(animated: true) }
        }
    }
    private static func shown() -> [UIViewController] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).compactMap { $0.rootViewController?.presentedViewController }
    }
}

/// A request to show Settings, optionally on one page.
struct SettingsRequest: Identifiable {
    let id = UUID()
    var page: SettingsPageID?
}

extension Notification.Name {
    static let atelierNewConversation = Notification.Name("atelier.newConversation")
    static let atelierNewTemporaryChat = Notification.Name("atelier.newTemporaryChat")
    static let atelierStepChat = Notification.Name("atelier.stepChat")
    static let atelierNextSession = Notification.Name("atelier.nextSession")
    static let atelierCloseSheets = Notification.Name("atelier.closeSheets")
    static let atelierSettings = Notification.Name("atelier.settings")
}
