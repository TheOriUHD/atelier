import SwiftUI

/// Where the detail column is: a conversation, or one of the pages the sidebar leads to.
enum ChatRoute: Hashable {
    case conversation, projects, artifacts, scheduled, images, archived, newCode
}

/// What the sidebar asks the screen around it to do.
struct ChatSidebarActions {
    var open: (String) -> Void
    var compose: () -> Void
    var show: (ChatRoute) -> Void
    var settings: () -> Void
    var openProject: (String) -> Void
}

/// The conversation list: pinned things, then the person's conversations grouped by day, by their own groups, by folder
/// or by status; search across titles and message text; the pages that hold projects, artifacts and pictures.
struct ChatSidebar: View {
    @Bindable var store: AppStore
    @Binding var mode: HomeMode
    @Binding var searching: Bool
    let actions: ChatSidebarActions
    /// What the detail column shows next to the list. The open conversation is marked in the list only when it is on
    /// screen beside it: on a phone the list is the whole screen, so nothing is "open" there.
    var route: ChatRoute = .conversation
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The list's own size class can say "compact" beside a page, so what depends on the page being there asks the window.
    @Environment(\.wideWindow) private var wide
    @AppStorage("chat.grouping") private var chatGrouping = ChatGrouping.date.rawValue
    @AppStorage("chat.sorting") private var chatSorting = ChatSorting.activity.rawValue
    @State private var search = ""
    @State private var prompt = ChatSessionPrompt()
    @State private var groupPrompt = ChatGroupPrompt()
    @State private var managing = false
    @State private var joining = false
    @State private var news = false
    @State private var results = ChatSearchModel()
    /// The computers linked to this server (Code mode shows them above the sessions).
    @State private var devices: [JSON] = []
    @State private var showsAway = false
    @State private var scheduled = ScheduledHub.shared
    @State private var decide = DecideModel.shared
    @State private var deciding = false
    @State private var reporting: PersonalReportKind?
    /// The pinned project whose name and description are being changed.
    @State private var project: JSON?
    /// An artifact found by search: the one being fetched, then the one shown.
    @State private var fetching: String?
    @State private var artifact: JSON?
    @Environment(\.openURL) private var openURL
    /// How far the list is pulled down past its top, and whether that is far enough to open search on letting go.
    @State private var pull: CGFloat = 0
    @State private var pullArmed = false
    @State private var touching = false
    private let pullThreshold: CGFloat = 54
    private var hub: ChatHub { ChatHub.of(store) }

    private var look: ChatListLook { ChatListLook(store: store, hub: hub, mode: mode, chatGrouping: chatGrouping, chatSorting: chatSorting) }
    private var visible: [Conversation] { look.visible }
    private var grouping: ChatGrouping { look.grouping }
    private var sorting: ChatSorting { look.sorting }
    private var pinnedProjects: [JSON] { mode == .chat ? store.projects.filter { $0["pinnedAt"] != .null } : [] }
    /// Pinned projects and conversations in one list, the newest pin first.
    private func pinnedRows(_ sessions: [Conversation]) -> [ChatPinned] {
        (pinnedProjects.map(ChatPinned.project) + sessions.map(ChatPinned.session)).sorted { $0.at > $1.at }
    }
    private var isSearching: Bool { !search.trimmingCharacters(in: .whitespaces).isEmpty }
    /// Put away until later, the next to come back first.
    private var away: [Conversation] { store.sessions.filter { $0.remindAt != nil && ($0.mode == "code") == (mode == .code) }.sorted { ($0.remindAt ?? .now) < ($1.remindAt ?? .now) } }
    private var loading: Bool { !hub.listLoaded && store.sessions.isEmpty }

    var body: some View {
        List {
            if !store.connected {
                // A server that answered and refused is known at once; otherwise the line waits its turn.
                if let updating = store.updating {
                    banner(updating.words, symbol: "arrow.down.circle", action: "Retry", soft: true) { Task { await store.reconnectNow() } }
                } else if store.connectionNote != nil || hub.linkStage >= 2 {
                    banner(store.connectionNote ?? (hub.hasConnected ? "Reconnecting. Your draft stays on this device." : "Can't reach your server. Your draft stays on this device."), symbol: "wifi.slash", action: "Retry") { Task { await store.reconnectNow() } }
                } else if hub.linkStage == 1 {
                    banner("Still connecting…", symbol: "arrow.triangle.2.circlepath", action: "Retry", soft: true) { Task { await store.reconnectNow() } }
                }
            }
            if let error = hub.listError { banner(error, symbol: "exclamationmark.triangle", action: "Try again") { Task { await hub.reloadAll() } } }
            if isSearching { searchRows } else if searching { recentRows } else { browseRows }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)
        .environment(\.defaultMinListRowHeight, 1)
        .scrollContentBackground(.hidden)
        .background(isPad ? Theme.sidebar : Theme.background)
        // Also where a hardware keyboard's bar of suggestions stands: the system's own ground shone through there.
        .background { if isPad { Theme.sidebar.ignoresSafeArea(.all) } }
        // On an iPad the list is its own surface, with a fine line where it meets the page.
        .overlay(alignment: .trailing) { if isPad { Rectangle().fill(Theme.hairline).frame(width: 1).ignoresSafeArea() } }
        // An iPad's three buttons at the bottom float: no bar behind them, only the soft fade of the rows that run under them,
        // which is what gives the glass something to stand against; the list's end is kept clear of them.
        .toolbarBackgroundVisibility(isPad ? .hidden : .automatic, for: .bottomBar)
        .scrollEdgeEffectStyle(isPad ? .soft : .automatic, for: .bottom)
        .contentMargins(.bottom, isPad ? 64 : 0, for: .scrollContent)
        // The rows run out before the round buttons: a word between two of them reads as part of the bar.
        .overlay(alignment: .bottom) {
            if isPad { LinearGradient(stops: [.init(color: Theme.sidebar.opacity(0), location: 0), .init(color: Theme.sidebar, location: 0.45)], startPoint: .top, endPoint: .bottom).frame(height: 96).ignoresSafeArea(.container, edges: .bottom).allowsHitTesting(false) } else { UnderTheSearchField(ground: Theme.background) }
        }
        .overlay { overlay }
        // What a search finds lies over the list, and runs out before the field too.
        .overlay { if !isPad, searching { UnderTheSearchField(ground: Theme.background) } }
        .task(id: "\(store.connected)\(mode.rawValue)") {
            guard store.connected, mode == .code else { return }
            let all = (try? await store.rpc.call("account.devices"))?.array ?? []
            devices = all.filter { !$0["current"].bool && $0["platform"].string != "ios" }
        }
        .task(id: "\(store.connected) \(mode.rawValue) \(hub.sidebarStatus) \(store.sessions.count)") {
            guard store.connected, mode == .code, hub.sidebarStatus != "active" else { return }
            if let list = try? await store.rpc.call("sessions.list", ["mode": "code", "archived": "archived", "limit": 200]) { hub.archivedCode = list.array.map(Conversation.init).filter { $0.remindAt == nil && $0.mode == "code" } }
        }
        .task(id: store.connected) {
            guard store.connected else { return }
            await decide.load(store)
            if scheduled.items == nil { await scheduled.load(store) }
        }
        .searchable(text: $search, isPresented: $searching, prompt: "Search chats, Code and more")
        .navigationTitle(isPad ? "" : "Atelier")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbar }
        .onScrollGeometryChange(for: CGFloat.self) { geometry in max(0, -(geometry.contentOffset.y + geometry.contentInsets.top)) } action: { _, distance in
            guard !isPad else { return }
            pull = distance
            let armed = distance >= pullThreshold
            if armed != pullArmed {
                pullArmed = armed
                if armed, touching { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
            }
        }
        .onScrollPhaseChange { _, phase in
            let wasTouching = touching
            touching = phase == .interacting
            // Letting go while the ring is full opens search (and reads the list again, as pulling used to).
            if wasTouching, !touching, pullArmed, !searching {
                searching = true
                Task { await hub.reloadAll() }
            }
        }
        .overlay(alignment: .top) { pullIndicator }
        .modifier(PullReloads(on: isPad) { await hub.reloadAll() })
        .modifier(ChatProjectEditor(store: store, project: $project))
        .chatSessionPrompts(store: store, prompt: prompt) { id in if id == store.selected { ChatNav.newConversation(store) } }
        .modifier(ChatGroupPrompts(store: store, prompt: groupPrompt))
        .sheet(isPresented: $managing) { ChatGroupsSheet(store: store, hub: hub) }
        .sheet(isPresented: $deciding) { DecideSheet(store: store) }
        .sheet(item: $reporting) { ChatReportSheet(store: store, kind: $0) }
        .sheet(isPresented: Binding(get: { artifact != nil }, set: { if !$0 { artifact = nil } })) { ArtifactView(artifact: artifact ?? .null, store: store).presentationSizing(.page) }
        .sheet(isPresented: $news) { NavigationStack { WhatsNewPage(versions: WhatsNew.versions).navigationTitle("What's new").navigationBarTitleDisplayMode(.inline).toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { news = false } } } }.tint(Theme.clay) }
        .sheet(isPresented: $joining) { ChatJoinCoopSheet(store: store) { actions.open($0) } }
        .onReceive(NotificationCenter.default.publisher(for: .atelierCloseSheets)) { _ in managing = false; deciding = false; reporting = nil; project = nil; artifact = nil; joining = false; news = false; prompt.remind = nil }
        .onChange(of: search) { _, value in results.schedule(value, store: store, mode: mode) }
        .onChange(of: mode) { _, _ in if isSearching { results.schedule(search, store: store, mode: mode) } }
        .onAppear {
            #if DEBUG
            if let route = Launch.route("home") {
                switch route {
                case "search": search = "plan"; searching = true
                case "recents": searching = true
                case "groups": managing = true
                case "decide": ChatExtrasDemo.fillDecide(store); deciding = true
                default: break
                }
            }
            #endif
        }
    }

    /// The search button that fills with a ring as the list is pulled down; full, it clicks, and letting go opens search.
    @ViewBuilder private var pullIndicator: some View {
        if pull > 6, !searching {
            let progress = min(pull / pullThreshold, 1)
            ZStack {
                Circle().fill(Theme.surface)
                Circle().stroke(Theme.hairline, lineWidth: 3)
                Circle().trim(from: 0, to: progress).stroke(Theme.clay, style: StrokeStyle(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90))
                Image(systemName: "magnifyingglass").font(.system(size: 15, weight: .medium)).foregroundStyle(pullArmed ? Theme.clay : Theme.ink)
            }
            .frame(width: 40, height: 40)
            .shadow(color: .black.opacity(0.1), radius: 5, y: 1)
            .scaleEffect(0.7 + 0.3 * progress)
            .opacity(Double(min(pull / 30, 1)))
            .padding(.top, max(4, min(pull, pullThreshold * 1.4) / 2 - 20))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    // MARK: toolbar

    /// An iPad's list has a bar at the bottom as Claude's has: the profile and the view options on the left, a new conversation
    /// on the right; the top is left to the name and the search (the Chat | Code choice is on the new-conversation page's top row). A phone keeps its profile, the Chat | Code choice and the
    /// view options at the top.
    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if isPad {
            // The wordmark starts where the rows below it do (their text begins 28 points in; the bar's own margin is 14).
            ToolbarItem(placement: .topBarLeading) { Text("Atelier").font(.system(.title2, design: .serif, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1).fixedSize().padding(.leading, 14) }
                .sharedBackgroundVisibility(.hidden)
            // A narrow window shows the list or the page, and the page has no room for the choice.
            if !wide { ToolbarItem(placement: .principal) { ModeSwitch(store: store, mode: $mode, width: 170) } }
            // Three buttons, each on its own round glass bubble of one size, as the sidebar button at the top has: nothing
            // behind them and nothing shared between them (the system's own shape is off, so the bubble is not drawn twice).
            ToolbarItem(placement: .bottomBar) {
                Button { actions.settings() } label: { Avatar(name: store.userName, size: 30).bubble() }.buttonStyle(.plain).pointer(Circle()).called("Settings")
            }
            .sharedBackgroundVisibility(.hidden)
            ToolbarSpacer(.fixed, placement: .bottomBar)
            ToolbarItem(placement: .bottomBar) { viewMenu(bubble: true).buttonStyle(.plain).pointer(Circle()) }
                .sharedBackgroundVisibility(.hidden)
            ToolbarSpacer(.flexible, placement: .bottomBar)
            ToolbarItem(placement: .bottomBar) {
                Button { actions.compose() } label: { Image(systemName: "square.and.pencil").font(.system(size: 18, weight: .regular)).foregroundStyle(Theme.clay).bubble() }
                    .buttonStyle(.plain).pointer(Circle()).called(mode == .code ? "New Code session" : "New conversation")
            }
            .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) {
                Button { actions.settings() } label: { Avatar(name: store.userName, size: 34, ring: true) }
                    .buttonStyle(.plain).accessibilityLabel("Settings")
            }
            .sharedBackgroundVisibility(.hidden)
            ToolbarItem(placement: .principal) {
                ModeSwitch(store: store, mode: $mode, width: 170)
            }
            ToolbarItem(placement: .topBarTrailing) { viewMenu() }
            if sizeClass != .regular {
                DefaultToolbarItem(kind: .search, placement: .bottomBar)
                ToolbarSpacer(.flexible, placement: .bottomBar)
                ToolbarItem(placement: .bottomBar) { Button { actions.compose() } label: { Image(systemName: "square.and.pencil") }.called(mode == .code ? "New Code session" : "New conversation") }
            }
        }
    }

    private func viewMenu(bubble: Bool = false) -> some View {
        Menu {
            Picker("Group by", selection: Binding(get: { grouping }, set: { setGrouping($0) })) {
                ForEach(mode == .code ? ChatGrouping.allCases : [ChatGrouping.date, .custom, .state, .none]) { Text($0.title).tag($0) }
            }
            Picker("Sort by", selection: Binding(get: { sorting }, set: { setSorting($0) })) {
                ForEach(ChatSorting.allCases) { Text($0.title).tag($0) }
            }
            if grouping == .custom {
                Toggle("Show empty groups", isOn: Binding(get: { hub.showEmptyGroups }, set: { value in Task { await hub.setPref(["sidebar", "showEmptyGroups"], .bool(value)) } }))
            }
            if mode == .code {
                Picker("Status", selection: Binding(get: { hub.sidebarStatus }, set: { value in Task { await hub.setPref(["sidebar", "status"], .string(value)) } })) {
                    Text("Active").tag("active"); Text("Archived").tag("archived"); Text("All").tag("all")
                }.pickerStyle(.menu)
                environmentMenu
            }
            Divider()
            Button("Your groups", systemImage: "folder.badge.gearshape") { managing = true }
            Button("Archived", systemImage: "archivebox") { actions.show(.archived) }
            Divider()
            Button("Join a co-op session…", systemImage: "person.2") { joining = true }
            if decide.offered { Button("Decide", systemImage: "scalemass") { deciding = true } }
            Menu("More", systemImage: "ellipsis.circle") {
                Button("Usage", systemImage: "chart.bar") { openSettings(.usage) }
                Button("What’s new", systemImage: "sparkles") { news = true }
                Button("Report an issue…", systemImage: "ladybug") { reporting = .issue }
                Button("Request a feature…", systemImage: "lightbulb") { reporting = .feature }
            }
        } label: {
            if bubble { Image(systemName: "line.3.horizontal.decrease").font(.system(size: 18, weight: .regular)).foregroundStyle(Theme.clay).bubble() }
            else { Image(systemName: "line.3.horizontal.decrease") }
        }
        .called("View options")
    }

    private var environmentMenu: some View {
        let shown = hub.sidebarEnvironments
        return Menu {
            Toggle("All environments", isOn: Binding(get: { shown.count == ChatEnvironment.allCases.count }, set: { setEnvironments($0 ? ChatEnvironment.allCases : [.local]) }))
            ForEach(ChatEnvironment.allCases) { place in
                Toggle(place.title, isOn: Binding(get: { shown.contains(place) }, set: { on in setEnvironments(on ? shown + [place] : shown.filter { $0 != place }) }))
            }
        } label: { Text("Environment"); Text(ChatEnvironment.hint(shown)) }.menuActionDismissBehavior(.disabled)
    }
    /// At least one stays: a list that shows nothing helps nobody.
    private func setEnvironments(_ value: [ChatEnvironment]) {
        guard !value.isEmpty else { return }
        Task { await hub.setPref(["sidebar", "environments"], .array(ChatEnvironment.allCases.filter(value.contains).map { .string($0.rawValue) })) }
    }

    private func setGrouping(_ value: ChatGrouping) {
        if mode == .code { Task { await hub.setPref(["sidebar", "groupBy"], .string(value.rawValue)) } } else { chatGrouping = value.rawValue }
    }
    private func setSorting(_ value: ChatSorting) {
        if mode == .code { Task { await hub.setPref(["sidebar", "sortBy"], .string(value.rawValue)) } } else { chatSorting = value.rawValue }
    }

    // MARK: browsing

    @ViewBuilder private var browseRows: some View {
        // On an iPad the bar at the bottom has the button, so the list starts with what there is to open.
        if sizeClass == .regular, !isPad { newRow }
        if mode == .chat {
            navRow("folder", "Projects", .projects, count: store.projects.count) { actions.show(.projects) }
            navRow("doc.on.doc", "Artifacts", .artifacts, count: nil) { actions.show(.artifacts) }
            if scheduled.items != nil { navRow("calendar.badge.clock", "Scheduled", .scheduled, count: scheduled.coming.count) { actions.show(.scheduled) } }
            if store.offers("imageGeneration") { navRow("photo.on.rectangle", "Images", .images, count: nil) { actions.show(.images) } }
        }
        if mode == .code, !devices.isEmpty { CodeDevicesStrip(devices: devices) }
        if loading {
            ForEach(Array([190, 150, 230, 170, 210, 140, 200].enumerated()), id: \.offset) { _, width in skeletonRow(width: CGFloat(width)) }
        } else {
            let arranged = look.arranged
            if !arranged.pinned.isEmpty || !pinnedProjects.isEmpty {
                Section {
                    ForEach(pinnedRows(arranged.pinned)) { pin in
                        switch pin {
                        case .project(let project): pinnedProject(project)
                        case .session(let session): row(session)
                        }
                    }
                } header: { header("Pinned") }
            }
            if !away.isEmpty {
                Section { if showsAway { ForEach(away) { session in row(session) } } } header: {
                    Button { withAnimation(.snappy) { showsAway.toggle() } } label: {
                        HStack(spacing: 6) {
                            Text("Coming back · \(away.count)").font(.footnote.weight(.semibold))
                            Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(showsAway ? 90 : 0))
                            Spacer()
                        }.foregroundStyle(Theme.inkMuted).padding(.top, 12).padding(.leading, 1.7).contentShape(Rectangle())
                    }.buttonStyle(.plain).textCase(nil).accessibilityValue(showsAway ? "Expanded" : "Collapsed")
                }
            }
            ForEach(arranged.groups) { group in
                Section {
                    if !group.collapsed {
                        if group.sessions.isEmpty { note(mode == .code ? "No sessions in this group." : "No conversations in this group.") }
                        ForEach(group.sessions) { session in row(session) }
                    }
                } header: { groupHeader(group) }
            }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.footnote).foregroundStyle(Theme.inkMuted).padding(.vertical, 8)
            .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18))
    }

    private func header(_ title: String) -> some View {
        Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Theme.inkMuted).textCase(nil).padding(.top, 12).padding(.leading, 1.7)
    }

    @ViewBuilder private func groupHeader(_ group: ChatListGroup) -> some View {
        if let custom = group.custom {
            Button { Task { do { try await ChatActions.collapseGroup(store, hub, id: custom["id"].string, collapsed: !group.collapsed) } catch { store.error = ChatError.text(error) } } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(group.collapsed ? 0 : 90))
                    Text(group.title).font(.footnote.weight(.semibold))
                    Text("\(group.sessions.count)").font(.footnote).foregroundStyle(Theme.inkMuted)
                    Spacer()
                }.foregroundStyle(Theme.inkMuted).padding(.top, 12).padding(.leading, 1.7).contentShape(Rectangle())
            }
            .buttonStyle(.plain).textCase(nil)
            .accessibilityLabel("\(group.title), \(ChatText.plural(group.sessions.count, mode == .code ? "session" : "conversation")), \(group.collapsed ? "collapsed" : "expanded")")
            .contextMenu {
                Button("Rename", systemImage: "pencil") { groupPrompt.name = group.title; groupPrompt.rename = custom }
                Button("Delete group", systemImage: "trash", role: .destructive) { groupPrompt.delete = custom }
            }
        } else { header(group.title) }
    }

    private func banner(_ text: String, symbol: String, action: String, soft: Bool = false, perform: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
            Text(text).font(.footnote).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action, action: perform).font(.footnote.weight(.semibold)).tint(Theme.clay)
        }
        .padding(.horizontal, 14).padding(.vertical, 10).background(soft ? Theme.fill : Theme.waiting.opacity(0.16), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .foregroundStyle(soft ? Theme.inkSecondary : Theme.ink)
        .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 6, leading: 18, bottom: 6, trailing: 18))
        .accessibilityElement(children: .combine)
    }

    private func skeletonRow(width: CGFloat) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 7) {
                RoundedRectangle(cornerRadius: 5).fill(Theme.fill).frame(width: width, height: 14)
                RoundedRectangle(cornerRadius: 4).fill(Theme.fill).frame(width: 80, height: 10)
            }
            Spacer()
        }
        .padding(.vertical, 9).listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18)).accessibilityHidden(true)
    }

    /// The first row of the list on an iPad, where there is no bar at the bottom to hold the button.
    private var newRow: some View {
        Button { actions.compose() } label: {
            HStack(spacing: 12) {
                Image(systemName: "square.and.pencil").font(.system(size: 15, weight: .medium)).foregroundStyle(.white).frame(width: 32, height: 32).background(Theme.clay, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                Text(mode == .code ? "New Code session" : "New conversation").font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink)
                Spacer()
            }.padding(.vertical, 4).padding(.horizontal, ChatRowGround.words).contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointer(ChatRowGround.shape).chatRowGround()
    }

    private func navRow(_ symbol: String, _ title: String, _ page: ChatRoute, count: Int?, action: @escaping () -> Void) -> some View {
        let open = wide && route == page
        return Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.clay).frame(width: 32, height: 32).background(Theme.clay.opacity(0.12), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                Text(title).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink)
                Spacer()
                if let count, count > 0 { Text("\(count)").font(.footnote).foregroundStyle(Theme.inkMuted) }
                // Beside the list the page changes in place: nothing slides in from there.
                if !wide { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted) }
            }.padding(.vertical, 4).padding(.horizontal, ChatRowGround.words).contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointer(ChatRowGround.shape).accessibilityAddTraits(open ? .isSelected : []).chatRowGround(open: open)
    }

    private func pinnedProject(_ project: JSON) -> some View {
        Button { actions.openProject(project["id"].string) } label: {
            HStack(spacing: 10) {
                Text(project["name"].string).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                Spacer(minLength: 8)
                Label("Project", systemImage: "folder").font(.footnote).foregroundStyle(Theme.inkMuted).labelStyle(.titleAndIcon)
            }.padding(.vertical, 9).padding(.horizontal, ChatRowGround.words).contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointer(ChatRowGround.shape).chatRowGround()
        .contextMenu {
            ChatProjectActions(store: store, project: project, edit: { self.project = project }) {
                mode = .chat
                ChatNav.newConversation(store, project: project["id"].string)
                actions.show(.conversation)
                hub.takeCursor()
            }
        }
    }

    // MARK: rows

    private func isOpen(_ session: Conversation) -> Bool {
        wide && route == .conversation && store.selected == session.id
    }

    private func row(_ session: Conversation) -> some View {
        ChatSessionRow(store: store, session: session, selected: isOpen(session), underFolder: session.mode == "code" && grouping == .folder && !session.pinned, edge: ChatRowGround.words) { actions.open(session.id) }
            .chatRowGround(open: isOpen(session))
            .chatRowActions(store: store, session: session, prompt: prompt) { id in actions.open(id) }
    }

    // MARK: states

    @ViewBuilder private var overlay: some View {
        if isSearching {
            switch results.state {
            case .loading where results.found.isEmpty && matching.isEmpty: ProgressView().controlSize(.large)
            case .failed(let message): InlineError(message: message) { results.schedule(search, store: store, mode: mode) }
            case .loaded where results.found.isEmpty && matching.isEmpty: ContentUnavailableView("Nothing matches “\(search.trimmingCharacters(in: .whitespaces))”.", systemImage: "magnifyingglass")
            default: EmptyView()
            }
        } else if !loading, visible.isEmpty, away.isEmpty, pinnedProjects.isEmpty {
            if mode == .code, hub.sidebarStatus == "archived" { ContentUnavailableView("No archived sessions", systemImage: "archivebox") }
            else if mode == .code, !store.listed(.code).isEmpty { ContentUnavailableView("Nothing matches these view options", systemImage: "line.3.horizontal.decrease") }
            else if mode == .code { ContentUnavailableView("No Code sessions", systemImage: "chevron.left.forwardslash.chevron.right", description: Text("Start one with the button below.")) }
            else { ContentUnavailableView("No conversations yet", systemImage: "bubble.left", description: Text("Start one with the button below.")) }
        }
    }

    /// What search shows before anything is typed: the latest conversations, and the projects.
    @ViewBuilder private var recentRows: some View {
        let recent = Array(visible.sorted { $0.updated > $1.updated }.prefix(8))
        if !recent.isEmpty { Section { ForEach(recent) { session in row(session) } } header: { header("Recents") } }
        if mode == .chat, !store.projects.isEmpty {
            Section {
                ForEach(store.projects, id: \.self) { project in
                    Button { actions.openProject(project["id"].string) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "folder").font(.system(size: 15)).foregroundStyle(Theme.inkSecondary).frame(width: 22)
                            Text(project["name"].string).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                            Spacer(minLength: 0)
                        }.padding(.vertical, 9).padding(.horizontal, ChatRowGround.words).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).pointer(ChatRowGround.shape).chatRowGround()
                }
            } header: { header("Projects") }
        }
    }

    @ViewBuilder private var searchRows: some View {
        let found = results.found
        if mode == .code { sessionResults("Code", found.code); sessionResults("Chats", found.chats) } else { sessionResults("Chats", found.chats); sessionResults("Code", found.code) }
        if !found.projects.isEmpty {
            Section { ForEach(found.projects, id: \.self) { project in ChatSearchRow(symbol: "folder", title: project["name"].string) { actions.openProject(project["id"].string) } } } header: { header("Projects") }
        }
        if !found.artifacts.isEmpty {
            Section {
                ForEach(found.artifacts, id: \.self) { item in
                    ChatSearchRow(symbol: ChatArtifactKind.symbol(item["type"].string), title: item["title"].string.isEmpty ? "Untitled" : item["title"].string, detail: item["sessionTitle"].string, busy: fetching == item["id"].string) { show(item) }
                }
            } header: { header("Artifacts") }
        }
        if !matching.isEmpty { Section { ForEach(matching) { action in ChatSearchRow(symbol: action.symbol, title: action.title, action: action.run) } } header: { header("Actions") } }
    }

    @ViewBuilder private func sessionResults(_ title: String, _ sessions: [Conversation]) -> some View {
        if !sessions.isEmpty {
            Section {
                ForEach(sessions) { session in
                    ChatSessionRow(store: store, session: session, selected: isOpen(session), showsArchived: true, edge: ChatRowGround.words) { actions.open(session.id) }
                        .chatRowGround(open: isOpen(session))
                        .contextMenu { ChatSessionActions(store: store, session: session, prompt: prompt) { id in actions.open(id) } }
                }
            } header: { header(title) }
        }
    }

    private func show(_ item: JSON) {
        fetching = item["id"].string
        Task {
            defer { fetching = nil }
            do { artifact = try await store.rpc.call("artifacts.get", ["id": item["id"]]) } catch { store.error = ChatError.text(error) }
        }
    }

    /// What the sidebar can do whose name was typed.
    private var matching: [ChatSearchAction] {
        var all = [
            ChatSearchAction(title: "New chat", symbol: "square.and.pencil") { mode = .chat; ChatNav.newConversation(store); actions.show(.conversation) },
            ChatSearchAction(title: "New temporary chat", symbol: "eye.slash") { mode = .chat; ChatPages.newTemporaryChat(store); actions.show(.conversation) },
            ChatSearchAction(title: "New Code session", symbol: "chevron.left.forwardslash.chevron.right") { mode = .code; actions.show(.newCode) },
            ChatSearchAction(title: "Go to the next chat that needs you", symbol: "arrow.forward.circle") { NotificationCenter.default.post(name: .atelierNextSession, object: nil) },
            ChatSearchAction(title: "Join a co-op session…", symbol: "person.2") { joining = true },
        ]
        if scheduled.items != nil { all.append(ChatSearchAction(title: "Scheduled", symbol: "calendar.badge.clock") { actions.show(.scheduled) }) }
        if decide.offered { all.append(ChatSearchAction(title: "Decide", symbol: "scalemass") { deciding = true }) }
        all += [
            ChatSearchAction(title: "Settings", symbol: "gearshape") { actions.settings() },
            ChatSearchAction(title: "Report an issue…", symbol: "ladybug") { reporting = .issue },
            ChatSearchAction(title: "Request a feature…", symbol: "lightbulb") { reporting = .feature },
        ]
        return all.filter { ChatSearchAction.matches($0.title, search) }
    }
}

/// One conversation in a list: its state, title, model and when it last moved.
struct ChatSessionRow: View {
    let store: AppStore
    let session: Conversation
    var selected = false
    var showsArchived = false
    /// Under its folder's heading, which already names the folder.
    var underFolder = false
    /// The room beside the words that belongs to the row, where the list itself leaves none.
    var edge: CGFloat = 0
    let open: () -> Void

    /// A Code session's second line: where it works, or that it is waiting for an answer.
    private var codeLine: String {
        let workspace = session.workspaceID.flatMap { id in ChatHub.of(store).workspaces.first { $0["id"].string == id } }
        // A session without a folder says which model it uses instead.
        let place = workspace == nil || workspace?["scratch"].bool == true ? ChatModels.name(session.model, in: store.models) : ChatFolders.name(workspace)
        return [session.dot == .waiting ? "Waiting for you" : "", underFolder && workspace != nil ? "" : place].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// What it is and when it last moved, as one text so the dots sit evenly. A reminder's time has its own label.
    private func facts(_ model: String) -> String {
        let about = showsArchived && session.archived ? "Archived" : session.mode == "code" ? codeLine : model
        let host = session.isGuest && !session.coopHost.isEmpty ? ChatCoopLabel.place(session) : ""
        return [ChatCoopLabel.knocking(session) == nil && session.remindAt == nil ? about : "", host].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var moved: String { min(session.updated, .now.addingTimeInterval(-1)).formatted(.relative(presentation: .numeric, unitsStyle: .narrow)) }

    var body: some View {
        let model = ChatModels.name(session.model, in: store.models)
        Button(action: open) {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(session.displayTitle).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    HStack(spacing: 6) {
                        if session.isShared { Image(systemName: "person.2").font(.system(size: 11)).accessibilityLabel(ChatCoopLabel.hint(session) ?? "Co-op") }
                        if session.madeSomething { Image(systemName: "doc.text").font(.system(size: 11)).accessibilityLabel("Made an artifact") }
                        if let knock = ChatCoopLabel.knocking(session) { Text("\(knock) wants to join").foregroundStyle(Theme.clay).lineLimit(1) }
                        else if let back = session.remindAt { Label("Back \(RemindTime.back(back))", systemImage: "alarm").labelStyle(.titleAndIcon).lineLimit(1) }
                        // When it last moved belongs to the second line, so the right edge is left to the dot.
                        let facts = facts(model)
                        HStack(spacing: 0) {
                            if !facts.isEmpty { Text(facts).lineLimit(1) }
                            if session.remindAt == nil { Text(facts.isEmpty ? moved : " · \(moved)").monospacedDigit().lineLimit(1).fixedSize().layoutPriority(1) }
                        }
                    }.font(.footnote).foregroundStyle(Theme.inkMuted)
                }
                Spacer(minLength: 8)
                // Opening one that an error stopped doesn't make it go on.
                if let dot = session.dot ?? (selected && session.status == "error" ? .failed : nil) { StatusDot(kind: dot) }
            }
            .padding(.vertical, 7).padding(.horizontal, edge).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointer(ChatRowGround.shape)
        .accessibilityElement(children: .combine)
        .accessibilityLabel([session.displayTitle, session.mode == "code" ? codeLine : model, ChatCoopLabel.hint(session) ?? "", session.dot?.label ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: - Groups

@MainActor @Observable final class ChatGroupPrompt {
    var rename: JSON?
    var delete: JSON?
    var name = ""
}

struct ChatGroupPrompts: ViewModifier {
    let store: AppStore
    @Bindable var prompt: ChatGroupPrompt

    func body(content: Content) -> some View {
        content
            .alert("Rename group", isPresented: Binding(get: { prompt.rename != nil }, set: { if !$0 { prompt.rename = nil } })) {
                TextField("Group name", text: $prompt.name)
                Button("Cancel", role: .cancel) { prompt.rename = nil }
                Button("Save") {
                    guard let group = prompt.rename, !prompt.name.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                    let name = prompt.name
                    Task { do { try await ChatActions.renameGroup(store, ChatHub.of(store), id: group["id"].string, name: name) } catch { store.error = ChatError.text(error) } }
                }
            }
            .alert("Delete this group?", isPresented: Binding(get: { prompt.delete != nil }, set: { if !$0 { prompt.delete = nil } })) {
                Button("Cancel", role: .cancel) { prompt.delete = nil }
                Button("Delete group", role: .destructive) {
                    guard let group = prompt.delete else { return }
                    Task { do { try await ChatActions.deleteGroup(store, ChatHub.of(store), id: group["id"].string) } catch { store.error = ChatError.text(error) } }
                }
            } message: { Text("Its conversations aren’t deleted: they go back to Ungrouped.") }
    }
}

/// The person's own groups: add, rename, delete.
struct ChatGroupsSheet: View {
    let store: AppStore
    let hub: ChatHub
    @State private var prompt = ChatGroupPrompt()
    @State private var adding = false
    @State private var name = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if hub.groups.isEmpty {
                    EmptyState(title: "No groups yet", symbol: "folder", message: "Groups keep related conversations together. Move a conversation into one from its menu.", actionTitle: "New group") { name = ""; adding = true }
                        .listRowBackground(Color.clear).listRowSeparator(.hidden)
                } else {
                    Section {
                        ForEach(hub.groups, id: \.self) { group in
                            let count = store.sessions.filter { $0.groupID == group["id"].string && !$0.archived }.count
                            Button { prompt.name = group["name"].string; prompt.rename = group } label: { NavRow(symbol: "folder", title: group["name"].string, value: "\(count)").contentShape(Rectangle()) }
                                .buttonStyle(.plain).accessibilityHint("Renames the group")
                                .swipeActions { Button(role: .destructive) { prompt.delete = group } label: { Label("Delete", systemImage: "trash") }
                                    Button { prompt.name = group["name"].string; prompt.rename = group } label: { Label("Rename", systemImage: "pencil") }.tint(Theme.clay) }
                                .contextMenu { Button("Rename", systemImage: "pencil") { prompt.name = group["name"].string; prompt.rename = group }; Button("Delete", systemImage: "trash", role: .destructive) { prompt.delete = group } }
                        }
                    } footer: { Text("Tap a group to rename it, swipe it to delete it. Its conversations are kept.") }
                }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken)
            .navigationTitle("Your groups").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { Button { name = ""; adding = true } label: { Image(systemName: "plus") }.called("New group") }
            }
            .alert("New group", isPresented: $adding) {
                TextField("Group name", text: $name)
                Button("Cancel", role: .cancel) {}
                Button("Create") {
                    let value = name
                    guard !value.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                    Task { do { _ = try await ChatActions.createGroup(store, hub, name: value) } catch { store.error = ChatError.text(error) } }
                }
            }
            .modifier(ChatGroupPrompts(store: store, prompt: prompt))
        }
        .tint(Theme.clay).sheetHeights([.medium, .large])
    }
}

// MARK: - Archived

/// Conversations that were put away: they come back with Unarchive, or go for good with Delete.
struct ChatArchivedPage: View {
    let store: AppStore
    var open: (String) -> Void
    @State private var resource: Resource<[Conversation]>
    @State private var prompt = ChatSessionPrompt()

    init(store: AppStore, open: @escaping (String) -> Void) {
        self.store = store; self.open = open
        _resource = State(initialValue: Resource { try await store.rpc.call("sessions.list", ["archived": .string("archived"), "limit": 200]).array.map(Conversation.init).sorted { $0.updated > $1.updated } })
    }

    var body: some View {
        ResourceList(resource: resource, isEmpty: { $0.isEmpty }, empty: { EmptyState(title: "Nothing archived", symbol: "archivebox", message: "Conversations you archive wait here. They are not deleted.") }) { sessions in
            ForEach(sessions) { session in
                ChatSessionRow(store: store, session: session, showsArchived: false) { open(session.id) }
                    .swipeActions(edge: .leading) { Button { unarchive(session) } label: { Label("Unarchive", systemImage: "tray.and.arrow.up") }.tint(Theme.clay) }
                    .swipeActions(edge: .trailing) { Button(role: .destructive) { prompt.delete = session } label: { Label("Delete", systemImage: "trash") } }
                    .contextMenu {
                        Button("Unarchive", systemImage: "tray.and.arrow.up") { unarchive(session) }
                        Button("Delete", systemImage: "trash", role: .destructive) { prompt.delete = session }
                    }
            }
        }
        .navigationTitle("Archived").navigationBarTitleDisplayMode(.inline)
        .chatSessionPrompts(store: store, prompt: prompt) { _ in Task { await resource.reload() } }
        .onReceive(NotificationCenter.default.publisher(for: .atelierArchivedChanged)) { _ in Task { await resource.reload() } }
    }

    private func unarchive(_ session: Conversation) {
        Task {
            do {
                try await ChatActions.setArchived(store, session.id, false)
                if case .loaded(let list) = resource.state { resource.set(list.filter { $0.id != session.id }) }
                try? await store.refresh()
                store.notify("Brought back")
            } catch { store.error = ChatError.text(error) }
        }
    }
}

extension Notification.Name {
    static let atelierArchivedChanged = Notification.Name("atelier.archivedChanged")
}

/// The computers that run Code sessions (the desktop apps linked to this server), each with whether it is online.
struct CodeDevicesStrip: View {
    let devices: [JSON]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Devices").font(.footnote.weight(.semibold)).foregroundStyle(Theme.inkMuted)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(devices, id: \.self) { device in
                        let online = device["online"].bool
                        HStack(spacing: 9) {
                            Image(systemName: "laptopcomputer").font(.system(size: 16)).foregroundStyle(Theme.ink)
                                .overlay(alignment: .topTrailing) { Circle().fill(online ? Theme.success : Theme.inkMuted.opacity(0.6)).frame(width: 8, height: 8).offset(x: 4, y: -3) }
                            Text(device["name"].string).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(1)
                        }
                        // Something to read, not to press.
                        .padding(.trailing, 14).frame(height: 28)
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("\(device["name"].string), \(online ? "online" : "offline")")
                    }
                }
            }
        }
        .padding(.top, 6)
        .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 4, leading: 18, bottom: 6, trailing: 0))
    }
}

/// The ground of a row in the list: rounded, and the same whether the pointer is on it or its chat is open. The words begin 18
/// points in, as the headings do, and the whole of the row takes a click.
enum ChatRowGround {
    static let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
    /// From the list's edge to the ground, and from there to the words.
    static let margin: CGFloat = 8, words: CGFloat = 10
}
extension View {
    func chatRowGround(open: Bool = false) -> some View {
        listRowBackground(ChatRowGround.shape.fill(open ? Theme.fill : Color.clear).padding(.horizontal, ChatRowGround.margin))
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: ChatRowGround.margin, bottom: 0, trailing: ChatRowGround.margin))
    }

    /// What a chat's row can do wherever chats are listed: swipes to both sides, and the menu.
    @MainActor func chatRowActions(store: AppStore, session: Conversation, prompt: ChatSessionPrompt, open: @escaping (String) -> Void) -> some View {
        swipeActions(edge: .leading) {
            Button { Task { do { try await ChatActions.setPinned(store, session.id, !session.pinned) } catch { store.error = ChatError.text(error) } } } label: { Label(session.pinned ? "Unpin" : "Pin", systemImage: session.pinned ? "pin.slash" : "pin") }.tint(Theme.clay)
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { if session.isGuest && !session.coopEnded { prompt.leave = session } else { prompt.delete = session } } label: { Label(session.isGuest ? "Leave" : "Delete", systemImage: "trash") }
            Button { Task { do { try await ChatActions.setArchived(store, session.id, true) } catch { store.error = ChatError.text(error) } } } label: { Label("Archive", systemImage: "archivebox") }.tint(.gray)
        }
        .contextMenu { ChatSessionActions(store: store, session: session, prompt: prompt) { id in open(id) } }
    }
}

/// On an iPad pulling the list down reads it again and does nothing else: a trackpad pulls it past its top all the time.
private struct PullReloads: ViewModifier {
    let on: Bool
    let reload: @MainActor () async -> Void
    func body(content: Content) -> some View {
        // In a task of its own: the list is drawn anew while it is read, which would end the system's.
        if on { content.refreshable { await Task { await reload() }.value } } else { content }
    }
}

private extension View {
    /// A round glass button, 44 points across, the same for every button that takes it.
    func bubble() -> some View {
        frame(width: 44, height: 44).glassEffect(.regular.interactive(), in: .circle).contentShape(.circle)
    }
}
