import SwiftUI

// What the pages around a conversation share: getting to one from anywhere, and the project in a conversation's title.

extension Notification.Name {
    static let atelierShowPage = Notification.Name("atelier.showPage")
}

/// Opens one of the sidebar's pages from a view that doesn't hold the route.
@MainActor enum ChatPages {
    static func show(_ route: ChatRoute) { NotificationCenter.default.post(name: .atelierShowPage, object: nil, userInfo: ["route": route]) }
    /// The new-chat page with the temporary switch on.
    static func newTemporaryChat(_ store: AppStore) {
        Task {
            await ChatNav.leaveTemporary(store)
            let hub = ChatHub.of(store)
            hub.newOptions.reset()
            hub.newOptions.temporary = true
            hub.openError = nil
            store.newConversation()
            store.project = nil
        }
    }
    static func show(project id: String) { NotificationCenter.default.post(name: .atelierShowPage, object: nil, userInfo: ["route": ChatRoute.projects, "project": id]) }
}

/// The small line under a conversation's title: its project, then its model.
@MainActor enum ChatHeader {
    static func subtitle(_ store: AppStore, model: String) -> String {
        guard store.selected != nil else { return "" }
        return line(project: projectName(store, ChatNav.session(store)?.projectID), model: model)
    }
    static func line(project: String?, model: String) -> String { [project ?? "", model].filter { !$0.isEmpty }.joined(separator: " · ") }
    static func projectName(_ store: AppStore, _ id: String?) -> String? {
        id.flatMap { id in store.projects.first { $0["id"].string == id }?["name"].stringOrNil }
    }
}

/// Who a shared conversation is shared with, as the web's `coopLabel` says it.
enum ChatCoopLabel {
    static func hint(_ session: Conversation) -> String? {
        let coop = session.raw["coop"]
        guard coop != .null else { return nil }
        if coop["role"].string == "host" {
            if let knock = knocking(session) { return "\(knock) wants to join" }
            let others = max(0, coop["participants"].int - 1)
            return others == 0 ? "Co-op, nobody joined yet" : "Co-op with \(others) \(others == 1 ? "other" : "others")"
        }
        let host = session.coopHost.isEmpty ? "the host" : session.coopHost
        let place = place(session, host: host)
        return coop["ended"].bool ? "Co-op ended, \(place)" : "Co-op \(place)"
    }
    /// "on Ada’s computer" for a session that runs on another Atelier, "with Ada" for one on this server.
    static func place(_ session: Conversation, host: String? = nil) -> String {
        let coop = session.raw["coop"], host = host ?? session.coopHost
        return coop["mirror"].bool || session.id.hasPrefix("coop_") ? "on \(host)’s \(coop["hostedOn"].string == "server" ? "server" : "computer")" : "with \(host)"
    }
    /// Someone at the door of a session this person hosts.
    static func knocking(_ session: Conversation) -> String? {
        guard session.coopRole == "host", let first = session.raw["coop"]["knocking"].array.first else { return nil }
        return first["name"].string.isEmpty ? "Someone" : first["name"].string
    }
}

// MARK: - Latest artifacts, under the box of a new conversation on an iPad

/// The last three artifacts, drawn small, and the way to all of them. Nothing until there is one; people with few
/// conversations see the starters there instead.
struct ChatRecentArtifacts: View {
    let store: AppStore
    @State private var items: [JSON] = []
    @State private var content: JSON?
    @State private var opening: String?
    @Environment(\.keyboardHeight) private var keyboard

    private var offered: Bool { !ChatHub.of(store).newOptions.temporary && store.sessions.count { $0.mode == "chat" && !$0.archived } >= 5 }

    var body: some View {
        // Not a Group: with nothing in it yet, its task would never run.
        VStack(spacing: 0) {
            if offered, !items.isEmpty, keyboard == 0 {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("Recent artifacts").font(.footnote).foregroundStyle(Theme.inkMuted)
                        Spacer()
                        Button("View all") { ChatPages.show(.artifacts) }.font(.footnote.weight(.medium)).foregroundStyle(Theme.inkSecondary).buttonStyle(.plain).frame(minHeight: 32).contentShape(Rectangle()).hoverEffect(.highlight)
                    }.padding(.horizontal, 4)
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(items, id: \.self) { tile($0) }
                        // One or two keep the size they would have in a full row.
                        ForEach(items.count..<max(3, items.count), id: \.self) { _ in Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
                    }
                }
                .frame(maxWidth: Theme.readingWidth - 24).padding(.horizontal, 20).transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.25), value: items.isEmpty)
        .task(id: store.connected) {
            guard store.connected, let page = try? await store.rpc.call("artifacts.listAll", ["limit": 3]) else { return }
            items = Array(page["items"].array.prefix(3))
        }
        .sheet(isPresented: Binding(get: { content != nil }, set: { if !$0 { content = nil } })) { ArtifactView(artifact: content ?? .null, store: store) }
    }

    private func tile(_ artifact: JSON) -> some View {
        let title = artifact["title"].string.isEmpty ? "Untitled" : artifact["title"].string
        return Button { open(artifact) } label: {
            VStack(alignment: .leading, spacing: 7) {
                ChatArtifactThumbnail(store: store, artifact: artifact).frame(height: 96)
                    .overlay { if opening == artifact["id"].string { ProgressView() } }
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(title).foregroundStyle(Theme.inkSecondary).lineLimit(1)
                    Spacer(minLength: 0)
                    if let date = artifact["updatedAt"].date { Text(min(date, .now.addingTimeInterval(-1)), format: .relative(presentation: .numeric, unitsStyle: .narrow)).foregroundStyle(Theme.inkMuted).lineLimit(1).fixedSize() }
                }.font(.footnote).padding(.horizontal, 4)
            }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).frame(maxWidth: .infinity).disabled(opening != nil)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(title), \(ChatArtifactKind.label(artifact["type"].string))").accessibilityAddTraits(.isButton)
    }

    private func open(_ artifact: JSON) {
        opening = artifact["id"].string
        Task {
            defer { opening = nil }
            do { content = try await store.rpc.call("artifacts.get", ["id": artifact["id"]]) } catch { store.error = ChatError.text(error) }
        }
    }
}

/// What an artifact looks like, small: pages and pictures drawn, text as its first lines.
struct ChatArtifactThumbnail: View {
    let store: AppStore
    let artifact: JSON
    @State private var text: String?
    private var type: String { artifact["type"].string }

    var body: some View {
        GeometryReader { space in
            if let text {
                if type == "html" || type == "svg" {
                    // Four times the size, shrunk to a quarter: the page lays out as on a wide screen.
                    IsolatedHTML(content: type == "svg" ? "<div style=\"display:flex;justify-content:center\">\(text)</div>" : text, scripts: type == "html")
                        .frame(width: space.size.width * 4, height: space.size.height * 4).scaleEffect(0.25, anchor: .topLeading)
                } else {
                    Text(type == "markdown" ? Self.plain(text) : String(text.prefix(700))).font(.system(size: 9, design: type == "markdown" ? .default : .monospaced)).foregroundStyle(Theme.inkSecondary).lineSpacing(1.5)
                        .padding(.horizontal, 12).padding(.top, 10).frame(width: space.size.width, height: space.size.height, alignment: .topLeading)
                }
            }
        }
        .background(Theme.fill).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .allowsHitTesting(false).accessibilityHidden(true)
        .task(id: "\(artifact["id"].string) \(artifact["version"].int)") {
            text = (try? await store.rpc.call("artifacts.get", ["id": artifact["id"], "version": artifact["version"]]))?["content"]["content"].string
        }
    }

    /// The first lines without their Markdown marks, which are only noise at this size.
    static func plain(_ markdown: String) -> String {
        String(markdown.prefix(700)).replacingOccurrences(of: "(?m)^\\s{0,3}#{1,6}\\s+|\\*\\*|`", with: "", options: .regularExpression)
    }
}

// MARK: - The sidebar's own parts

/// Where a Code session works, as the web's `environmentOf` says it. No folder is this computer's: every one that is a
/// device of the person's is reached through Remote Control.
enum ChatEnvironment: String, CaseIterable, Identifiable {
    case local, cloud, remote, ssh
    var id: String { rawValue }
    var title: String { switch self { case .local: "Local"; case .cloud: "Cloud"; case .remote: "Remote Control"; case .ssh: "SSH" } }

    static func of(_ workspace: JSON?) -> Self {
        guard let workspace else { return .local }
        if workspace["kind"].string == "codespace" { return .cloud }
        if !workspace["deviceId"].string.isEmpty { return .remote }
        return workspace["kind"].string == "ssh" ? .ssh : .local
    }
    static func shows(_ session: Conversation, workspaces: [JSON], shown: [Self]) -> Bool {
        shown.count >= allCases.count || shown.contains(of(session.workspaceID.flatMap { id in workspaces.first { $0["id"].string == id } }))
    }
    static func hint(_ shown: [Self]) -> String { shown.count >= allCases.count ? "All" : shown.count == 1 ? shown[0].title : "\(shown.count) selected" }
}

extension ChatHub {
    /// "active", "archived" or "all": which Code sessions the list shows.
    var sidebarStatus: String { ["archived", "all"].contains(prefs["sidebar"]["status"].string) ? prefs["sidebar"]["status"].string : "active" }
    var sidebarEnvironments: [ChatEnvironment] {
        let chosen = prefs["sidebar"]["environments"].array.compactMap { ChatEnvironment(rawValue: $0.string) }
        return chosen.isEmpty ? ChatEnvironment.allCases : chosen
    }
}

enum ChatPinned: Identifiable {
    case project(JSON), session(Conversation)
    var id: String { switch self { case .project(let p): "project:\(p["id"].string)"; case .session(let s): s.id } }
    var at: Date { switch self { case .project(let p): p["pinnedAt"].date ?? .distantPast; case .session(let s): s.pinnedAt ?? .distantPast } }
}

struct ChatReportSheet: View {
    let store: AppStore
    let kind: PersonalReportKind
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            PersonalReportPage(store: store, kind: kind).toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }.tint(Theme.clay)
    }
}
