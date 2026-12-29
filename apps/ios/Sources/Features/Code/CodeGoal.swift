import SwiftUI

// MARK: - /goal: keep working until something is true

/// What `/goal …` asks for.
enum CodeGoal: Equatable {
    case show
    case clear
    case set(String)
    static let maxLength = 4000

    static func parse(_ args: String) -> CodeGoal {
        let text = args.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return .show }
        if ["clear", "off", "stop", "none", "reset", "done"].contains(text.lowercased()) { return .clear }
        return .set(String(text.prefix(maxLength)))
    }

    static func line(_ goal: String) -> String {
        goal.isEmpty ? "No goal is set. Write /goal and what must be true, for example \u{201C}/goal the tests pass\u{201D}." : "Goal: \(goal)"
    }

    static let command = ChatSlashCommand(name: "goal", detail: "Keep working until something is true", hint: "<what must be true> | clear")
    static let rewindCommand = ChatSlashCommand(name: "rewind", detail: "Restore the code or the conversation to an earlier point")

    /// A Code session, or a chat with a folder. Not in a temporary chat, and not in co-op.
    static func offered(_ session: Conversation?) -> Bool {
        guard let session, !session.isTemporary, !session.isShared else { return false }
        return session.mode == "code" || session.workspaceID != nil
    }

    /// The Code commands the `/` menu adds to the ones every conversation has.
    static func commands(_ session: Conversation?) -> [ChatSlashCommand] {
        var list: [ChatSlashCommand] = []
        if offered(session) { list.append(command) }
        if let session, session.mode == "code", !session.isTemporary, !session.isGuest { list.append(rewindCommand) }
        return list
    }

    /// Runs `/goal` or `/rewind`, which was typed as `typed`. Returns whether it was done, or goes on by itself.
    @MainActor static func run(_ name: String, args: String, typed: DraftSync.Content, store: AppStore) async -> Bool {
        switch name {
        case "rewind":
            CodeRewind.open(store)
            return true
        case "goal":
            let session = CodeSession(store: store)
            guard let id = session.id else { return true }
            switch parse(args) {
            case .show: store.notify(line(session.goal))
            case .clear:
                guard await store.attempt({ try await save(nil, session: id, store: store) }) else { return false }
                store.notify("Goal cleared.")
            case .set(let goal):
                // The goal is sent as a message too: the work starts now, not with the next thing the person writes.
                do {
                    try await save(goal, session: id, store: store)
                    try await store.deliver(DraftSync.Content(text: goal), to: id, typed: typed.isBlank ? nil : typed)
                } catch {
                    if store.uncertain.contains(id) { return true }
                    if !(error is CancellationError) { store.error = error.localizedDescription }
                    return false
                }
            }
            return true
        default: return false
        }
    }

    @MainActor static func save(_ goal: String?, session id: String, store: AppStore) async throws {
        do { _ = try await store.rpc.call("chat.goal", ["sessionId": .string(id), "goal": goal.map(JSON.string) ?? .null]) }
        catch is CancellationError { throw CancellationError() }
        catch {
            if ChatError.isUnsupported(error) { throw MobileError.message("This server is too old for goals. Update it first.") }
            throw MobileError.message(CodeFailure.words(error))
        }
        // Shown at once; the server says the same to every device in a moment.
        guard let index = store.sessions.firstIndex(where: { $0.id == id }) else { return }
        store.sessions[index] = Conversation(raw: store.sessions[index].raw.setting("goal", goal.map(JSON.string) ?? .null))
    }
}

extension CodeSession {
    /// What `/goal` set, or empty.
    var goal: String {
        if let summary { return summary.raw["goal"].string }
        return store.head.session["goal"].string
    }
}

/// "Working until: the tests pass", over the message box while a goal is set.
struct CodeGoalBar: View {
    let store: AppStore
    let goal: String
    @State private var whole = false
    @State private var busy = false

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "target").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.clay).padding(.top, 13)
            Button { withAnimation(.snappy(duration: 0.2)) { whole.toggle() } } label: {
                Text("\(Text("Working until: ").foregroundStyle(Theme.inkMuted))\(goal)")
                    .font(.footnote).foregroundStyle(Theme.ink).lineLimit(whole ? 12 : 1).multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint(whole ? "Shows one line" : "Shows all of it")
            Button {
                busy = true
                Task {
                    if let id = store.selected, await store.attempt({ try await CodeGoal.save(nil, session: id, store: store) }) { store.notify("Goal cleared.") }
                    busy = false
                }
            } label: {
                Group { if busy { ProgressView().controlSize(.small) } else { Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.inkMuted) } }
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).pointer(Circle(), on: !busy).disabled(busy).called("Clear the goal")
        }
        .padding(.leading, 14)
        .glassEffect(.regular, in: .rect(cornerRadius: 22, style: .continuous))
    }
}
