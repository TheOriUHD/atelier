import SwiftUI

// Search from the sidebar: chats, Code sessions, projects, artifacts, and the few things the sidebar can do, as the web's
// command palette has them (packages/ui/src/app/command-palette.tsx).

/// What a search found, in the order the groups are shown.
struct ChatSearchFound: Equatable {
    var chats: [Conversation] = []
    var code: [Conversation] = []
    var projects: [JSON] = []
    var artifacts: [JSON] = []
    var isEmpty: Bool { chats.isEmpty && code.isEmpty && projects.isEmpty && artifacts.isEmpty }

    static func == (a: Self, b: Self) -> Bool {
        a.chats.map(\.raw) == b.chats.map(\.raw) && a.code.map(\.raw) == b.code.map(\.raw) && a.projects == b.projects && a.artifacts == b.artifacts
    }

    /// The server found `sessions` by title and by what was said; projects and artifacts are matched by name.
    static func sort(_ query: String, sessions: [Conversation], projects: [JSON], artifacts: [JSON], mode: HomeMode) -> Self {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let listed = sessions.filter { !$0.isTemporary }.sorted { $0.updated > $1.updated }
        // The list the person is in shows more of its own.
        return Self(
            chats: Array(listed.filter { $0.mode != "code" }.prefix(mode == .chat ? 30 : 8)),
            code: Array(listed.filter { $0.mode == "code" }.prefix(mode == .code ? 30 : 8)),
            projects: Array(projects.filter { $0["name"].string.localizedCaseInsensitiveContains(text) }.prefix(5)),
            artifacts: Array(artifacts.filter { $0["title"].string.localizedCaseInsensitiveContains(text) }.prefix(6))
        )
    }
}

/// Searches every conversation, by title and by what was said in it (the server does the looking).
@MainActor @Observable final class ChatSearchModel {
    private(set) var found = ChatSearchFound()
    var state: State = .idle
    enum State: Equatable { case idle, loading, loaded, failed(String) }
    @ObservationIgnored private var task: Task<Void, Never>?
    /// The artifacts' titles, read once for each time search is open.
    @ObservationIgnored private var artifacts: [JSON]?

    func schedule(_ query: String, store: AppStore, mode: HomeMode) {
        task?.cancel()
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { found = ChatSearchFound(); state = .idle; artifacts = nil; return }
        state = .loading
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            do {
                let list = try await store.rpc.call("sessions.list", ["query": .string(text), "archived": .string("all"), "limit": 60])
                guard !Task.isCancelled else { return }
                let sessions = list.array.map(Conversation.init)
                self?.found = .sort(text, sessions: sessions, projects: store.projects, artifacts: self?.artifacts ?? [], mode: mode)
                if self?.artifacts == nil {
                    let all = (try? await store.rpc.call("artifacts.listAll", ["limit": 200]))?["items"].array
                    guard !Task.isCancelled else { return }
                    if let all { self?.artifacts = all; self?.found = .sort(text, sessions: sessions, projects: store.projects, artifacts: all, mode: mode) }
                }
                self?.state = .loaded
            } catch is CancellationError { return } catch { if !Task.isCancelled { self?.state = .failed(ChatError.text(error)) } }
        }
    }
}

extension Notification.Name {
    static let atelierSearch = Notification.Name("atelier.search")
}

/// Something the sidebar can do, found by its name.
struct ChatSearchAction: Identifiable {
    let title: String, symbol: String
    let run: () -> Void
    var id: String { title }

    /// Every word typed begins a word of the name: "new temp" finds "New temporary chat".
    static func matches(_ title: String, _ query: String) -> Bool {
        func words(_ text: String) -> [String] { text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init) }
        let typed = words(query), own = words(title)
        return !typed.isEmpty && typed.allSatisfy { word in own.contains { $0.hasPrefix(word) } }
    }
}

/// A row that isn't a conversation: an action, a project, an artifact.
struct ChatSearchRow: View {
    let symbol: String
    let title: String
    var detail = ""
    var busy = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Theme.inkSecondary).frame(width: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if busy { ProgressView().controlSize(.small) }
            }.padding(.vertical, 9).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).hoverEffect(.highlight)
        .listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 0, leading: 18, bottom: 0, trailing: 18))
    }
}
