import Foundation
import Observation

/// The open terminals, by the session they were opened in. They live here and not in the Terminal window: closing the window
/// (Done, or a tap beside it) leaves the shells running, and opening it again shows them as they are by then. One ends with
/// "Close this terminal", with its session, or when the person signs out.
@MainActor @Observable final class CodeTerminals {
    static let shared = CodeTerminals()

    private struct Shelf { var tabs: [CodeTerminalModel] = []; var active: UUID? }
    private var shelves: [String: Shelf] = [:]
    @ObservationIgnored private var following: ObjectIdentifier?
    @ObservationIgnored private var wasConnected = false

    func tabs(_ session: String) -> [CodeTerminalModel] { shelves[session]?.tabs ?? [] }
    func current(_ session: String) -> CodeTerminalModel? {
        guard let shelf = shelves[session] else { return nil }
        return shelf.tabs.first { $0.id == shelf.active } ?? shelf.tabs.first
    }
    /// How many shells of a session run now.
    func running(_ session: String) -> Int { tabs(session).filter { $0.terminalId != nil }.count }

    func show(_ id: UUID, in session: String) { shelves[session]?.active = id }

    func add(in session: String, workspace: String, directory: String?, store: AppStore) {
        follow(store)
        var shelf = shelves[session] ?? Shelf()
        let tab = CodeTerminalModel(store: store, workspaceId: workspace, directory: directory, title: "Terminal")
        if !shelf.tabs.isEmpty {
            if shelf.tabs.count == 1 { shelf.tabs[0].title = "Terminal 1" }
            // The lowest number that is free: one in the middle may have been closed.
            let taken = Set(shelf.tabs.map(\.title))
            var number = 1
            while taken.contains("Terminal \(number)") { number += 1 }
            tab.title = "Terminal \(number)"
        }
        shelf.tabs.append(tab)
        shelf.active = tab.id
        shelves[session] = shelf
    }

    func close(_ tab: CodeTerminalModel, in session: String) {
        tab.close()
        // Changed as a copy and put back: reading the shelves in the middle of changing them ends the app.
        guard var shelf = shelves[session] else { return }
        shelf.tabs.removeAll { $0.id == tab.id }
        shelf.active = shelf.tabs.last?.id
        shelves[session] = shelf.tabs.isEmpty ? nil : shelf
    }

    /// The session is gone, and its shells with it.
    private func end(_ session: String) {
        shelves.removeValue(forKey: session)?.tabs.forEach { $0.close() }
    }

    /// Before signing out, while the server still listens: every shell ends. Without this they are only forgotten here, and the
    /// server ends them itself after a few minutes.
    func closeAll() async {
        let calls = shelves.values.flatMap(\.tabs).map { tab in Task { await tab.end() } }
        shelves = [:]
        for call in calls { await call.value }
    }

    // MARK: What happens while no window shows them

    private func follow(_ store: AppStore) {
        guard following != ObjectIdentifier(store) else { return }
        following = ObjectIdentifier(store)
        wasConnected = store.connected
        CodeEvents.shared.install(on: store)
        CodeEvents.shared.observe { [weak self] method, value in
            if method == "sessions.removed" { self?.end(value["id"].string) }
        }
        watch(store)
    }

    private func watch(_ store: AppStore) {
        withObservationTracking { _ = (store.signedIn, store.connected) } onChange: { [weak self, weak store] in
            guard let self, let store else { return }
            // Told right before the change: looked at right after it.
            Task { @MainActor in
                self.look(store)
                self.watch(store)
            }
        }
    }

    private func look(_ store: AppStore) {
        // Whoever signs in next must not find them.
        if !store.signedIn { for session in Array(shelves.keys) { end(session) } }
        // The server keeps a shell without its connection for a few minutes only, so each one is taken up again at once.
        else if store.connected, !wasConnected {
            for tab in shelves.values.flatMap(\.tabs) { Task { await tab.reattach() } }
        }
        wasConnected = store.connected
    }
}
