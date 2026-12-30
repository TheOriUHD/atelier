import ActivityKit
import Foundation

/// A running chat on the lock screen. Its name stays on this device; what changes comes through Apple and says nothing of the
/// chat (`LiveProgressState` in packages/protocol/src/personal.ts); the words of it are sealed, and opened here.
struct LiveTask: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var phase: String
        var done: Int
        var total: Int
        var doing: String?
        /// `Words`, sealed with this phone's key. None from an older server.
        var sealed: String?

        /// What it does or asks right now, and which item of its list that belongs to.
        struct Words: Codable, Equatable {
            var step: String?
            var task: String?
        }
        /// Opened with the phone's key; empty when there is nothing to open, or it can't be.
        func words(key: Data? = PhoneKey.read()) -> Words {
            guard let sealed, let key, let words = PhoneKey.open(Words.self, sealed, key: key) else { return Words() }
            return words
        }

        var isOver: Bool { phase == "done" || phase == "failed" }
        var line: String {
            switch phase {
            case "waiting": "Needs your answer"
            case "done": "Finished"
            case "failed": "Stopped before it was done"
            default:
                switch doing {
                case "think": "Thinking"
                case "write": "Writing"
                case "run": "Running a command"
                case "read": "Reading files"
                case "edit": "Changing files"
                case "search": "Searching"
                case "web": "Searching the web"
                case "agent": "Running an agent"
                case "draw": "Making a picture or sound"
                default: "Working"
                }
            }
        }
        /// The general kind of work, for the smallest places.
        var doingSymbol: String {
            switch doing {
            case "think": "brain"
            case "write": "text.alignleft"
            case "run": "terminal"
            case "read": "doc.text"
            case "edit": "pencil"
            case "search": "magnifyingglass"
            case "web": "globe"
            case "agent": "person.2"
            case "draw": "paintbrush"
            default: "ellipsis"
            }
        }
        /// "3 of 7", when it works through a list.
        var steps: String? { total > 1 ? "\(min(done, total)) of \(total)" : nil }
    }

    var session: String
    var title: String
    var started: Date

    /// Opens the chat (`AtelierLink`).
    var link: URL? { AtelierLink.chat(session) }
}

/// `atelier://chat/<id>`: a chat, from the lock screen.
enum AtelierLink {
    static func chat(_ id: String) -> URL? { URL(string: "atelier://chat/\(id)") }
    static func chat(in url: URL) -> String? {
        guard url.scheme == "atelier", url.host() == "chat" else { return nil }
        let id = url.lastPathComponent
        return id.isEmpty || id == "/" ? nil : id
    }
}
