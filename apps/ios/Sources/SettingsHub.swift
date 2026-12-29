import SwiftUI
import UIKit

/// What is typed into a page or a window of Settings and not saved yet, so that nothing takes it away without asking.
@MainActor @Observable final class SettingsDrafts {
    private var open: Set<UUID> = []
    var unsaved: Bool { !open.isEmpty }
    func mark(_ id: UUID, _ typed: Bool) {
        if typed { if !open.contains(id) { open.insert(id) } } else if open.contains(id) { open.remove(id) }
    }
    func clear() { open = [] }

    /// Those of the Settings window that is open.
    static weak var shown: SettingsDrafts?
    /// For what closes Settings from outside (a shortcut, a notification that was tapped): asks first when something typed there isn't saved.
    static func leave(_ go: @escaping () -> Void) {
        guard let shown, shown.unsaved else { go(); return }
        ask("What is open in Settings isn't saved.", shown) {
            // Settings itself, whatever lies over it.
            let window = CodePresenter.topController()?.viewIfLoaded?.window?.rootViewController?.presentedViewController
            go()
            Task { [weak window] in
                try? await Task.sleep(for: .milliseconds(700))
                // A window open over Settings can keep it from closing: the two go together then.
                if let window, let under = window.presentingViewController, !window.isBeingDismissed { under.dismiss(animated: true) }
            }
        }
    }

    private static weak var question: UIAlertController?
    private static var next: (() -> Void)?
    /// One question at a time: asked for again while it is open (a shortcut pressed twice), it stays, and its answer counts for the
    /// last thing that was wanted.
    static func ask(_ message: String, _ drafts: SettingsDrafts, _ go: @escaping () -> Void) {
        next = go
        guard question == nil else { return }
        question = Notices.ask("Discard your changes?", message, action: "Discard", cancelled: { Self.question = nil; Self.next = nil }) {
            let go = Self.next
            Self.question = nil; Self.next = nil
            drafts.clear()
            go?()
        }
    }
}

extension EnvironmentValues { @Entry var settingsDrafts: SettingsDrafts? = nil }

/// The mark of one page, which goes when the page does. A page under another one has disappeared, too, and is still there with
/// what is typed in it; the same goes for a row that was scrolled away.
@MainActor private final class DraftMark {
    let id = UUID()
    weak var drafts: SettingsDrafts?
    isolated deinit {
        guard let drafts else { return }
        // Not while the page is being taken down.
        Task { @MainActor [id] in drafts.mark(id, false) }
    }
}

private struct KeepsDraft: ViewModifier {
    let typed: Bool
    @Environment(\.settingsDrafts) private var drafts
    @Environment(\.isPresented) private var presented
    @State private var mark = DraftMark()
    func body(content: Content) -> some View {
        content
            .onAppear { mark.drafts = drafts; drafts?.mark(mark.id, typed) }
            .onChange(of: typed) { _, now in drafts?.mark(mark.id, now) }
            // Gone back from: that is known before the page is let go of.
            .onChange(of: presented) { _, now in drafts?.mark(mark.id, now && typed) }
    }
}
/// A window over a page of Settings: it can't be dragged away while something in it isn't saved, and Settings knows of it.
private struct StaysWhileTyped: ViewModifier {
    let typed: Bool
    let busy: Bool
    @Environment(\.settingsDrafts) private var drafts
    @State private var id = UUID()
    func body(content: Content) -> some View {
        content
            .interactiveDismissDisabled(busy || typed)
            .onAppear { drafts?.mark(id, typed) }
            .onChange(of: typed) { _, now in drafts?.mark(id, now) }
            .onDisappear { drafts?.mark(id, false) }
    }
}
private struct KeepsDraftOf<Value: Equatable>: ViewModifier {
    let value: Value
    @State private var first: Value
    init(value: Value) { self.value = value; _first = State(initialValue: value) }
    func body(content: Content) -> some View { content.modifier(KeepsDraft(typed: value != first)) }
}
private struct HoldsDrafts: ViewModifier {
    @State private var drafts = SettingsDrafts()
    func body(content: Content) -> some View { content.environment(\.settingsDrafts, drafts).modifier(StaysWhileTyped(typed: drafts.unsaved, busy: false)) }
}
private struct StaysWhileChanged<Value: Equatable>: ViewModifier {
    let value: Value
    let busy: Bool
    @State private var first: Value
    init(value: Value, busy: Bool) { self.value = value; self.busy = busy; _first = State(initialValue: value) }
    func body(content: Content) -> some View { content.modifier(StaysWhileTyped(typed: value != first, busy: busy)) }
}

extension View {
    /// On a page with its own Save: whether something typed there isn't saved.
    func keepsDraft(_ typed: Bool) -> some View { modifier(KeepsDraft(typed: typed)) }
    /// The same for a form that starts filled in: unsaved once it differs from how it started.
    func keepsDraft<Value: Equatable>(of value: Value) -> some View { modifier(KeepsDraftOf(value: value)) }
    /// On a window with pages of its own: dragging it down doesn't throw away what is typed in one of them. Cancel does.
    func holdsDrafts() -> some View { modifier(HoldsDrafts()) }
    /// On a window with one form: dragging it down doesn't throw away what was changed. Cancel does.
    func staysWhileTyped(_ typed: Bool, busy: Bool = false) -> some View { modifier(StaysWhileTyped(typed: typed, busy: busy)) }
    /// The same for a form that starts filled in.
    func staysWhileChanged<Value: Equatable>(_ value: Value, busy: Bool = false) -> some View { modifier(StaysWhileChanged(value: value, busy: busy)) }
}

/// Every page of Settings. The personal ones are for everyone; the admin ones only for admins, and only where the server
/// offers them (the desktop app's own pages for this computer have no counterpart on a phone).
enum SettingsPageID: String, CaseIterable, Identifiable, Hashable {
    // Settings
    case general, account, privacy, memory, usage, code, folders, cloud, yourModels, onDevice, personalConnectors, skills, prompts, plugins, shortcuts, help
    // Admin
    case providers, media, models, decisions, capabilities, adminCode, connectors, secrets, users, limits, server, activity, serverDeveloper
    // Switched on by tapping the version ten times
    case developer

    var id: String { rawValue }
    var isAdmin: Bool {
        switch self {
        case .providers, .media, .models, .decisions, .capabilities, .adminCode, .connectors, .secrets, .users, .limits, .server, .activity, .serverDeveloper: true
        default: false
        }
    }
    var title: String {
        switch self {
        case .general: "General"
        case .account: "Account"
        case .privacy: "Privacy"
        case .memory: "Memory"
        case .usage: "Usage"
        case .code: "Code"
        case .folders: "Folders"
        case .cloud: "Cloud"
        case .yourModels: "Your models"
        case .onDevice: "On-device models"
        case .personalConnectors: "Your connectors"
        case .skills: "Skills"
        case .prompts: "Saved prompts"
        case .shortcuts: "Shortcuts"
        case .help: "Help and feedback"
        case .providers: "Providers"
        case .media: "Media"
        case .models: "Models"
        case .capabilities: "Capabilities"
        case .adminCode: "Code defaults"
        case .connectors: "Connectors"
        case .plugins: "Plugins"
        case .secrets: "Keys and secrets"
        case .users: "Users"
        case .limits: "Limits"
        case .server: "Server"
        case .activity: "Activity"
        case .serverDeveloper: "Developer"
        case .decisions: "Decision models"
        case .developer: "Developer options"
        }
    }
    @MainActor var symbol: String {
        switch self {
        case .general: "gearshape"
        case .account: "person.crop.circle"
        case .privacy: "hand.raised"
        case .memory: "brain"
        case .usage: "chart.bar"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .folders: "folder"
        case .cloud: "cloud"
        case .yourModels: "cpu"
        case .onDevice: UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone.gen3"
        case .personalConnectors: "powerplug"
        case .skills: "text.book.closed"
        case .prompts: "bookmark"
        case .shortcuts: "keyboard"
        case .help: "lifepreserver"
        case .providers: "bolt.horizontal"
        case .media: "photo.on.rectangle"
        case .models: "square.stack.3d.up"
        case .capabilities: "briefcase"
        case .adminCode: "curlybraces.square"
        case .connectors: "powerplug"
        case .plugins: "puzzlepiece.extension"
        case .secrets: "key"
        case .users: "person.2"
        case .limits: "gauge.with.dots.needle.50percent"
        case .server: "server.rack"
        case .activity: "clock.arrow.circlepath"
        case .serverDeveloper: "ladybug"
        case .decisions: "checklist"
        case .developer: "hammer"
        }
    }
    /// Whether this person may open it here.
    @MainActor func available(for store: AppStore) -> Bool {
        if isAdmin && !store.isAdmin { return false }
        switch self {
        case .developer: return DeveloperOptions.shared.enabled
        case .media: return store.offers("imageGeneration")
        case .users: return !store.offers("sharedComputer")
        case .limits: return !store.authStatus["local"].bool && !store.offers("sharedComputer") && store.offers("usageLimits")
        case .activity: return store.offers("auditLog")
        case .yourModels, .personalConnectors: return !store.authStatus["local"].bool && !store.offers("sharedComputer")
        default: return true
        }
    }
}

struct SettingsView: View {
    @Bindable var store: AppStore
    /// The page to open on, as a deep link from elsewhere in the app.
    var start: SettingsPageID?
    @Environment(\.dismiss) private var dismiss
    @State private var path: [SettingsPageID] = []
    @State private var signOut = false
    @State private var query = Launch.value("--query") ?? ""
    @State private var searching = false
    @State private var drafts = SettingsDrafts()
    /// On an iPad: goes up with every choice in the list, so that the page starts afresh, also when it was open already.
    @State private var visit = 0

    init(store: AppStore, start: SettingsPageID? = nil) {
        self.store = store
        let launched = Launch.route("settings").flatMap(SettingsPageID.init(rawValue:))
        self.start = start ?? launched
        _path = State(initialValue: (start ?? launched).map { [$0] } ?? [])
    }

    private var personal: [SettingsPageID] { SettingsPageID.allCases.filter { !$0.isAdmin && $0 != .developer && $0.available(for: store) } }
    private var admin: [SettingsPageID] { SettingsPageID.allCases.filter { $0.isAdmin && $0.available(for: store) } }

    @Environment(\.wideWindow) private var wide
    private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
    /// On an iPad: the page beside the list.
    private var chosen: SettingsPageID { path.first ?? .general }

    var body: some View {
        Group {
            if pad {
                // Side by side, as in the system's own Settings. A split view would fold up here: a sheet counts as narrow.
                // In a narrow window one of the two shows. The page stays the same view, so resizing the window keeps what is
                // open and typed in it.
                HStack(spacing: 0) {
                    if wide || path.isEmpty {
                        // Done is here and not on the page: it stays while the page goes deeper, and the page's own buttons have the room.
                        NavigationStack { list.toolbar { ToolbarItem(placement: .cancellationAction) { done } } }.frame(width: wide ? 300 : nil)
                    }
                    if wide { Divider().ignoresSafeArea() }
                    if wide || !path.isEmpty {
                        NavigationStack {
                            destination(chosen).toolbar {
                                if !wide {
                                    ToolbarItem(placement: .topBarLeading) { Button("Settings", systemImage: "chevron.left") { leave { path = [] } } }
                                    ToolbarItem(placement: .confirmationAction) { done }
                                }
                            }
                        }.id("\(chosen.rawValue) \(visit)").frame(maxWidth: .infinity)
                    }
                }
                .presentationSizing(.page)
                // The page beside the list counts as chosen, so it is the one that stays when the window gets narrow.
                .onAppear { if wide, path.isEmpty { path = [.general] } }
                .onChange(of: wide) { _, now in if now, path.isEmpty { path = [.general] } }
            } else {
                NavigationStack(path: $path) {
                    list
                        .navigationDestination(for: SettingsPageID.self) { destination($0) }
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                }
            }
        }
        .environment(\.settingsDrafts, drafts)
        .onAppear { SettingsDrafts.shown = drafts }
        .onDisappear { if SettingsDrafts.shown === drafts { SettingsDrafts.shown = nil } }
        .interactiveDismissDisabled(drafts.unsaved)
        .alert("Sign out of this server?", isPresented: $signOut) {
            Button("Cancel", role: .cancel) {}
            Button("Sign out", role: .destructive) { store.perform { try await store.logout(); dismiss() } }
        }
        .tint(Theme.clay)
        .toasts(store)
    }

    private var done: some View { Button("Done") { leave { dismiss() } } }

    /// Opens a page from the list of an iPad. A search ends with it: the list comes back and shows where the page is.
    private func choose(_ page: SettingsPageID) {
        leave { path = [page]; visit += 1; searching = false; query = "" }
    }

    /// Goes on at once, or asks first when something typed on the page isn't saved.
    private func leave(_ go: @escaping () -> Void) {
        guard drafts.unsaved else { go(); return }
        SettingsDrafts.ask("What you typed on this page isn't saved.", drafts, go)
    }

    /// On an iPad the chosen page is in sight in the list, also one far down.
    private var list: some View {
        ScrollViewReader { proxy in
            rows.onAppear { if wide, chosen != .general { Task { proxy.scrollTo(chosen, anchor: .center) } } }
        }
    }

    private var rows: some View {
            List {
                if !query.trimmingCharacters(in: .whitespaces).isEmpty { SettingsSearchResults(store: store, query: query, choose: pad ? choose : nil) } else {
                Section {
                    HStack(spacing: 14) {
                        Avatar(name: store.userName, size: 54)
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) {
                                Text(store.userName.isEmpty ? "Your account" : store.userName).font(.system(.title3, weight: .medium))
                                if store.isAdmin { StatusBadge(text: "Admin", tone: .clay) }
                            }
                            Text(URL(string: store.address)?.host ?? store.address).font(.footnote).foregroundStyle(Theme.inkMuted)
                        }
                    }.padding(.vertical, 6)
                }
                Section { ForEach(personal) { page in row(page) } }
                if !admin.isEmpty {
                    Section {
                        ForEach(admin) { page in row(page) }
                    } header: { Text("Admin") } footer: { Text("Changes here apply to everyone on this server.") }
                }
                if SettingsPageID.developer.available(for: store) {
                    Section { row(.developer) }
                }
                Section {
                    // Ten quick taps turn on the developer options.
                    LabeledContent("Atelier for iPhone and iPad", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                        .contentShape(Rectangle())
                        .onTapGesture { if let message = DeveloperOptions.shared.tapVersion() { store.notify(message) } }
                    LabeledContent("Server", value: store.info["version"].string)
                }
                Section { Button("Sign out", role: .destructive) { signOut = true } }
                }
            }
            .searchable(text: $query, isPresented: $searching, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search settings")
            .scrollContentBackground(.hidden)
            .background(Theme.sunken)
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func row(_ page: SettingsPageID) -> some View {
        if pad {
            Button { choose(page) } label: {
                HStack(spacing: 8) {
                    NavRow(symbol: page.symbol, title: page.title)
                    if !wide { Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.inkMuted).accessibilityHidden(true) }
                }
            }
            .id(page)
            .listRowBackground(wide && page == chosen ? Theme.clay.opacity(0.18) : nil)
            .accessibilityAddTraits(wide && page == chosen ? .isSelected : [])
        } else {
            NavigationLink(value: page) { NavRow(symbol: page.symbol, title: page.title) }
        }
    }

    @ViewBuilder private func destination(_ page: SettingsPageID) -> some View {
        switch page {
        case .general: GeneralSettings(store: store)
        case .account: AccountSettings(store: store)
        case .privacy: PrivacySettings(store: store)
        case .memory: MemorySettings(store: store)
        case .usage: UsageSettings(store: store)
        case .code: CodeSettings(store: store)
        case .folders: FoldersSettings(store: store)
        case .cloud: CloudSettings(store: store)
        case .yourModels: PersonalModelsSettings(store: store)
        case .onDevice: OnDeviceModelsSettings(store: store)
        case .personalConnectors: ConnectorsSettings(store: store, admin: false)
        case .skills: SkillsSettings(store: store)
        case .prompts: SavedPromptsSettings(store: store)
        case .shortcuts: ShortcutsSettings(store: store)
        case .help: HelpSettings(store: store)
        case .providers: ProvidersSettings(store: store)
        case .media: MediaSettings(store: store)
        case .models: ModelsSettings(store: store)
        case .capabilities: CapabilitiesSettings(store: store)
        case .adminCode: AdminCodeSettings(store: store)
        case .connectors: ConnectorsSettings(store: store, admin: true)
        case .plugins: PluginsSettings(store: store)
        case .secrets: SecretsSettings(store: store)
        case .users: UsersSettings(store: store)
        case .limits: LimitsSettings(store: store)
        case .server: ServerSettings(store: store)
        case .activity: ActivitySettings(store: store)
        case .serverDeveloper: ServerDeveloperSettings(store: store)
        case .decisions: DecisionsSettings(store: store)
        case .developer: DeveloperSettings(store: store)
        }
    }
}

extension Notification.Name {
    /// Posted with `userInfo["page"]` (a `SettingsPageID.rawValue`) to open Settings on a page from anywhere in the app.
    static let atelierOpenSettings = Notification.Name("atelier.openSettings")
}

@MainActor func openSettings(_ page: SettingsPageID) {
    NotificationCenter.default.post(name: .atelierOpenSettings, object: nil, userInfo: ["page": page.rawValue])
}
