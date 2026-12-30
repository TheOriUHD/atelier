import AppIntents
import Foundation
import WidgetKit

/// The person's widgets on this device: each one's script, what was tapped in it and its last data, so that it works
/// without the server; and how it is brought in line with their other devices when the server can be reached.
struct KeptWidget: Codable, Sendable {
    var id: String
    var title: String
    var version = 0
    var code: String
    var state: JSON = .null
    var stateAt = 0.0
    /// Tapped here, and the server doesn't know yet.
    var unsent = false
    var feed: JSON = .null
    var feedAt = 0.0
    var data: JSON = .null
    var dataAt = 0.0
    /// The version the data was loaded by.
    var dataVersion = 0
    var error: String?
}

/// How a widget reaches the person's server: on the iPhone and iPad by itself, on a Mac through the open app.
protocol WidgetServer: Sendable {
    /// False only when it is certain that nobody is signed in: what is kept is theirs then, and goes.
    var signedOut: Bool { get async }
    /// Something that is another for every sign-in; nil when it can't be told right now.
    var account: String? { get async }
    func call(_ method: String, _ params: [String: JSON], timeout: Double) async throws -> JSON
}

actor WidgetShelf {
    static let shared = WidgetShelf(server: WidgetLink())
    private let server: WidgetServer
    private let folder: URL

    init(server: WidgetServer, folder: URL? = nil) {
        self.server = server
        self.folder = folder ?? URL.applicationSupportDirectory.appending(path: "Widgets", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: self.folder, withIntermediateDirectories: true)
    }

    var signedOut: Bool { get async { await server.signedOut } }

    private func file(_ id: String) -> URL { folder.appending(path: id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" } + ".json") }
    func kept(_ id: String) -> KeptWidget? { (try? Data(contentsOf: file(id))).flatMap { try? JSONDecoder().decode(KeptWidget.self, from: $0) } }
    private func keep(_ widget: KeptWidget) { try? JSONEncoder().encode(widget).write(to: file(widget.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    private func all() -> [KeptWidget] {
        ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []).compactMap { (try? Data(contentsOf: $0)).flatMap { try? JSONDecoder().decode(KeptWidget.self, from: $0) } }
    }
    private func forgetIfSignedOut() async -> Bool {
        let account = await server.account, mark = folder.appending(path: "account")
        let same = account == nil || (try? String(contentsOf: mark, encoding: .utf8)) == account
        // What another sign-in kept isn't for this one, either.
        let out = await server.signedOut
        guard out || !same else { return false }
        defer { if !out, let account { try? Data(account.utf8).write(to: mark, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) } }
        for file in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] { try? FileManager.default.removeItem(at: file) }
        return out
    }

    /// What can be chosen: the server's list, or what is kept here when it can't be reached.
    func list() async -> [(id: String, title: String)] {
        if await forgetIfSignedOut() { return [] }
        if let found = try? await server.call("widgets.list", [:], timeout: 8) { return found.array.map { ($0["id"].string, $0["title"].string) } }
        return all().map { ($0.id, $0.title) }
    }

    /// Takes the server's copy, after telling it what was tapped here.
    private func synced(_ id: String) async -> KeptWidget? {
        if await forgetIfSignedOut() { return nil }
        let before = kept(id)
        var params: [String: JSON] = ["id": .string(id)]
        if let before, before.unsent { params["state"] = .string(before.state.text); params["stateAt"] = .number(before.stateAt) }
        let copy: JSON
        do { copy = try await server.call("widgets.sync", params, timeout: 8) } catch {
            // Deleted there: what is left of it here goes, too. A server that can't be reached is another matter.
            guard (error as? MobileError)?.appCode == "not_found" else { return before }
            try? FileManager.default.removeItem(at: file(id))
            return nil
        }
        let json = Self.json
        // A tap may have come while the answer was on its way.
        var widget = kept(id) ?? KeptWidget(id: id, title: copy["title"].string, code: copy["code"].string)
        let tapped = widget.unsent && widget.stateAt != before?.stateAt
        widget.title = copy["title"].string; widget.version = copy["version"].int; widget.code = copy["code"].string
        widget.feed = json(copy["feed"]); widget.feedAt = copy["feedAt"].double
        if !tapped { widget.state = json(copy["state"]); widget.stateAt = copy["stateAt"].double; widget.unsent = false }
        keep(widget)
        return widget
    }

    /// What the server keeps as text.
    static func json(_ value: JSON) -> JSON { value.stringOrNil.flatMap { try? JSONDecoder().decode(JSON.self, from: Data($0.utf8)) } ?? .null }

    static func context(_ widget: KeptWidget, size: String, width: Double, height: Double, at date: Date = .now) -> JSON {
        .object(["state": widget.state == .null ? .object([:]) : widget.state, "data": widget.data, "feed": widget.feed, "size": .string(size), "width": .number(width), "height": .number(height), "now": .number((date.timeIntervalSince1970 * 1000).rounded()), "locale": .string(Locale.current.identifier(.bcp47)), "timeZone": .string(TimeZone.current.identifier), "error": widget.error.map { .string($0) } ?? .null])
    }

    func engine(_ widget: KeptWidget) async throws -> WidgetEngine {
        let server = server, id = widget.id
        return try await WidgetEngine(code: widget.code) { prompt, system in
            var params: [String: JSON] = ["id": .string(id), "prompt": .string(prompt)]
            if let system { params["system"] = .string(system) }
            return try await server.call("widgets.ask", params, timeout: 18)["text"].string
        }
    }

    /// The widget as it should be drawn now, with new data when what it has is old.
    func ready(_ id: String, size: String, width: Double, height: Double) async -> (widget: KeptWidget, engine: WidgetEngine?)? {
        if await forgetIfSignedOut() { return nil }
        guard var widget = await synced(id) else { return nil }
        let made: WidgetEngine
        do { made = try await engine(widget) } catch { widget.error = error.localizedDescription; return (widget, nil) }
        let age = Date.now.timeIntervalSince1970 * 1000 - widget.dataAt
        if made.loads, age > (made.refresh - 1) * 60_000 || widget.dataVersion != widget.version {
            var fresh: JSON?, problem: String?
            do { fresh = try await made.load(Self.context(widget, size: size, width: width, height: height)) } catch { problem = error.localizedDescription }
            if let now = kept(id) { widget = now }
            if let fresh { widget.data = fresh; widget.dataAt = Date.now.timeIntervalSince1970 * 1000; widget.dataVersion = widget.version }
            widget.error = problem
            keep(widget)
        }
        return (widget, made)
    }

    /// A tap on the Home Screen or the desktop.
    func tap(_ id: String, action: String, argument: JSON, size: String = "small") async throws {
        guard var widget = kept(id) else { return }
        let result = try await engine(widget).act(Self.context(widget, size: size, width: 158, height: 158), action, with: argument)
        widget = kept(id) ?? widget
        widget.state = result.state; widget.stateAt = (Date.now.timeIntervalSince1970 * 1000).rounded(); widget.unsent = true
        if result.reload { widget.dataAt = 0 }
        keep(widget)
    }
}

/// A button in a widget.
struct WidgetTap: AppIntent {
    static let title: LocalizedStringResource = "Use a widget"
    static let isDiscoverable = false
    @Parameter(title: "Widget") var widget: String
    @Parameter(title: "Action") var action: String
    @Parameter(title: "Value") var argument: String
    init() {}
    init(widget: String, action: String, argument: String) { self.widget = widget; self.action = action; self.argument = argument }
    func perform() async throws -> some IntentResult {
        try? await WidgetShelf.shared.tap(widget, action: action, argument: (try? JSONDecoder().decode(JSON.self, from: Data(argument.utf8))) ?? .null)
        // Two sizes of one widget show the same count.
        WidgetCenter.shared.reloadTimelines(ofKind: MadeWidgets.kind)
        return .result()
    }
}

enum MadeWidgets { static let kind = "made" }
