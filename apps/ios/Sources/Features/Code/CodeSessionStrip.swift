import SwiftUI
import Observation

// MARK: - What a Code session says over the message box
//
// One view with everything Code has to say there: where a move went (with Undo), the goal, how many background tasks run,
// and the offer to keep the files of a session with no folder. The conversation page shows it with a single line.

struct CodeSessionStrip: View {
    let store: AppStore
    @AppStorage("atelier.code.keepFilesDismissed") private var dismissed = ""
    @State private var folders: CodeFolders?

    private var session: CodeSession { CodeSession(store: store) }
    private var running: Int { session.tasks.filter(\.running).count }
    private var busy: Bool { ["running", "waiting"].contains(store.head.status) }
    private var moves: CodeMoves { .shared }

    private var keepsFiles: Bool {
        guard let id = session.id, session.isCode, !busy, session.summary?.isTemporary != true, session.summary?.isGuest != true else { return false }
        guard folders?.workspace?.scratch == true, !dismissed.split(separator: " ").contains(Substring(id)) else { return false }
        return CodeKeepFiles.offers(store.transcript.messages)
    }

    var body: some View {
        VStack(spacing: 8) {
            if let id = session.id {
                if let arrived = moves.arrived, arrived.session == id { movedBar(arrived).transition(.opacity.combined(with: .move(edge: .bottom))) }
                if keepsFiles { keepOffer(id).transition(.opacity) }
                if running > 0 { tasksChip.transition(.opacity) }
                if !session.goal.isEmpty { CodeGoalBar(store: store, goal: session.goal).transition(.opacity.combined(with: .move(edge: .bottom))) }
            }
        }
        .animation(.snappy, value: running)
        .animation(.snappy, value: session.goal)
        .animation(.snappy, value: moves.arrived)
        .animation(.snappy, value: keepsFiles)
        .task(id: "\(session.id ?? "") \(session.workspaceId ?? "")") {
            moves.follow(store)
            guard session.isCode, session.workspaceId != nil else { folders = nil; return }
            let loaded = CodeFolders(store: store)
            await loaded.load()
            if !Task.isCancelled { folders = loaded }
        }
        .task(id: "\(session.id ?? "") \(busy)") { if session.isCode, !busy { await CodeRewind.shared.load(store) } }
        .task(id: "\(session.id ?? "") \(session.summary?.isShared == true)") { await CodeTracks.shared.follow(store) }
        .task(id: moves.arrived) {
            guard moves.arrived != nil else { return }
            try? await Task.sleep(for: .seconds(10))
            if !Task.isCancelled { moves.arrived = nil }
        }
    }

    private var tasksChip: some View {
        HStack {
            Button { CodePanel.tasks.present(store: store) } label: {
                HStack(spacing: 7) {
                    ProgressView().controlSize(.mini)
                    Text(running == 1 ? "1 running task" : "\(running) running tasks").font(.footnote.weight(.medium)).monospacedDigit()
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.inkMuted)
                }
                .foregroundStyle(Theme.inkSecondary).padding(.horizontal, 14).frame(minHeight: 36)
                .background(Theme.fill, in: Capsule()).background(Theme.background, in: Capsule()).frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint("Opens the background tasks")
            Spacer(minLength: 0)
        }.padding(.vertical, -4)
    }

    private func movedBar(_ move: CodeMoves.Arrived) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "folder").foregroundStyle(Theme.clay)
            Text("Moved to \(move.to)").font(.footnote.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 8)
            Button("Undo") { moves.undo(move, store: store) }.font(.footnote.weight(.semibold)).tint(Theme.clay).frame(minWidth: 44, minHeight: 44)
        }
        .padding(.horizontal, 14).glassEffect(.regular, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    private func keepOffer(_ id: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "folder.badge.questionmark").foregroundStyle(Theme.clay).padding(.top, 13)
                Text("This session has no folder. Its files are deleted with it, unless you move them to a folder.")
                    .font(.footnote).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true).padding(.top, 13)
                Spacer(minLength: 0)
                Button { dismissed = CodeKeepFiles.remember(id, in: dismissed) } label: {
                    Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.inkMuted).frame(width: 44, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).pointer(Circle()).called("Not now")
            }
            Button("Move to a folder…") { CodePanel.folder.present(store: store) }.font(.footnote.weight(.semibold)).tint(Theme.clay).frame(minHeight: 40).padding(.leading, 28)
        }
        .padding(.leading, 14).padding(.bottom, 4)
        .glassEffect(.regular, in: .rect(cornerRadius: 22, style: .continuous))
    }
}

/// Whether a session with no folder made something worth keeping (the web's `offersKeepingFiles`).
enum CodeKeepFiles {
    private static let writers: Set<String> = ["Write", "Edit", "MultiEdit", "NotebookEdit", "SaveImage", "SaveVideo", "SaveAudio"]

    /// The files one assistant message wrote or changed.
    static func changed(_ message: JSON) -> Set<String> {
        guard message["role"].string == "assistant" else { return [] }
        return Set(message["parts"].array.filter { $0["type"].string == "tool_call" && writers.contains($0["name"].string) }.map { part in
            let path = part["input"]["file_path"].string
            return path.isEmpty ? part["id"].string : path
        })
    }

    /// After the first reply that made files, and after any that made five or more.
    static func offers(_ messages: [JSON]) -> Bool {
        // One reply is every assistant message up to the person's next one.
        var turns: [Set<String>] = []
        var open = false
        for message in messages {
            switch message["role"].string {
            case "assistant":
                if !open { turns.append([]); open = true }
                turns[turns.count - 1].formUnion(changed(message))
            case "user" where message["kind"].string == "normal" || message["kind"].string.isEmpty: open = false
            default: break
            }
        }
        guard let last = turns.last, !last.isEmpty else { return false }
        return last.count >= 5 || turns.dropLast().allSatisfy(\.isEmpty)
    }

    /// The sessions it was waved away in; the oldest go once there are many.
    static func remember(_ id: String, in list: String) -> String { (list.split(separator: " ").map(String.init).filter { $0 != id } + [id]).suffix(50).joined(separator: " ") }
}

// MARK: - Moving a session to another folder

/// A move that waits for the reply to end, and the one that just happened (so it can be undone).
@MainActor @Observable final class CodeMoves {
    static let shared = CodeMoves()
    struct Waiting: Equatable { let session: String; let from: String; let to: CodeWorkspace; let files: Bool }
    struct Arrived: Equatable, Sendable { let session: String; let from: String; let to: String; let files: Bool }

    private(set) var waiting: Waiting?
    var arrived: Arrived?

    /// Moves the session on screen. `files`: what is in the old folder goes along.
    func move(_ store: AppStore, from: CodeWorkspace, to: CodeWorkspace, files: Bool) async throws {
        guard let id = store.selected else { return }
        var params: [String: JSON] = ["id": .string(id), "workspaceId": .string(to.id)]
        if files { params["files"] = true }
        let result = try await codeCall(store, "sessions.move", params)
        let move = Waiting(session: id, from: from.id, to: to, files: files || from.scratch)
        if result["pending"].bool { waiting = move; return }
        waiting = nil
        try? await store.refresh()
        arrive(move)
    }

    /// Called whenever the open session's folder changes: a move that waited has now happened.
    func follow(_ store: AppStore) {
        guard let move = waiting, move.session == store.selected, CodeSession(store: store).workspaceId == move.to.id else { return }
        waiting = nil
        arrive(move)
    }

    func stay(_ store: AppStore, in folder: CodeWorkspace) async throws {
        guard let id = store.selected else { return }
        _ = try await codeCall(store, "sessions.move", ["id": .string(id), "workspaceId": .string(folder.id)])
        waiting = nil
    }

    func undo(_ move: Arrived, store: AppStore) {
        arrived = nil
        Task {
            await store.attempt {
                var params: [String: JSON] = ["id": .string(move.session), "workspaceId": .string(move.from)]
                if move.files { params["files"] = true }
                let result = try await codeCall(store, "sessions.move", params)
                store.notify(result["pending"].bool ? "It moves back when this reply ends." : "Moved back")
                try? await store.refresh()
            }
        }
    }

    private func arrive(_ move: Waiting) { arrived = Arrived(session: move.session, from: move.from, to: move.to.label, files: move.files) }
}

// MARK: - Rewind to here

/// The messages the session can go back to, and opening the Rewind panel at one of them.
@MainActor @Observable final class CodeRewind {
    static let shared = CodeRewind()
    private var points: [String: Set<String>] = [:]

    func load(_ store: AppStore) async {
        guard let id = store.selected, CodeSession(store: store).isCode else { return }
        // A server without checkpoints has none to offer.
        guard let list = try? await store.rpc.call("checkpoints.list", ["sessionId": .string(id)]) else { return }
        points[id] = Set(list.array.map { $0["messageId"].string })
    }

    /// Whether "Rewind to here" makes sense on this message: a Code session's, with a checkpoint, and not for a guest.
    static func offered(_ store: AppStore, message: String) -> Bool {
        let session = CodeSession(store: store)
        guard let id = session.id, session.isCode, session.summary?.isGuest != true else { return false }
        return shared.points[id]?.contains(message) == true
    }

    /// `/rewind`, or "Rewind to here" with the message already chosen.
    static func open(_ store: AppStore, message: String? = nil) {
        CodePresenter.present(CodeCheckpointsPanel(store: store, initial: message), detents: [.large()])
    }
}

/// "Rewind to here", for the menu of a person's message. Nothing where there is no checkpoint.
struct CodeRewindButton: View {
    let store: AppStore
    let messageID: String
    var body: some View {
        if CodeRewind.offered(store, message: messageID) {
            Button("Rewind to here", systemImage: "clock.arrow.circlepath") { CodeRewind.open(store, message: messageID) }
        }
    }
}
