import SwiftUI
import XCTest
@testable import Atelier

/// What tells the server a conversation was seen, so its "finished" dot leaves every device: only what is on the screen.
@MainActor final class SeenTests: XCTestCase {
    private var seen: [String] = []

    private func snapshot(_ status: String) -> JSON {
        ["seq": 1, "session": ["id": "c1", "mode": "chat", "title": "Trip", "status": .string(status)], "messages": []]
    }

    /// The signed-in app as wide as an iPad (list and conversation side by side) or a phone (the list covers it).
    private func show(_ size: UIUserInterfaceSizeClass, onList: Bool = false) throws -> (AppStore, UIWindow) {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let store = AppStore()
        store.rpc.stub = { [weak self] method, params in
            if method == "sessions.markSeen" { self?.seen.append(params["id"]?.string ?? "") }
            return ["ok": true]
        }
        store.signedIn = true; store.connected = true
        store.sessions = [Conversation(raw: ["id": "c1", "mode": "chat", "title": "Trip", "status": "running"])]
        store.selected = "c1"
        store.transcript = Transcript(snapshot: snapshot("running"))
        let host = UIHostingController(rootView: RootView(store: store, onList: onList).environment(\.scenePhase, .active))
        let window = UIWindow(windowScene: scene)
        window.traitOverrides.horizontalSizeClass = size
        window.rootViewController = host
        window.makeKeyAndVisible()
        return (store, window)
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(700)) }

    func testAReplyThatEndsInFrontOfThePersonIsSeen() async throws {
        let (store, window) = try show(.regular)
        defer { window.isHidden = true }
        try await settle()
        XCTAssertEqual(seen, [], "A running reply has nothing to mark yet")
        store.transcript = Transcript(snapshot: snapshot("idle"))
        try await settle()
        XCTAssertEqual(seen, ["c1"])
    }

    func testTheSwitchIsThereBesideTheList() async throws {
        let (store, window) = try show(.regular)
        defer { window.isHidden = true }
        store.newConversation()
        store.sessions.append(Conversation(raw: ["id": "k1", "mode": "code", "title": "Fix", "status": "waiting"]))
        try await settle()
        func find(_ view: UIView) -> [UISegmentedControl] { (view as? UISegmentedControl).map { [$0] } ?? view.subviews.flatMap(find) }
        let control = try XCTUnwrap(find(window).first)
        XCTAssertEqual((0..<control.numberOfSegments).map { control.titleForSegment(at: $0) }, ["Chat", "Code"])
        XCTAssertGreaterThan(control.convert(control.bounds, to: window).width, 100)
    }

    func testOnAPhoneTheListInFrontOfTheConversationKeepsItUnseen() async throws {
        let (store, window) = try show(.compact, onList: true)
        defer { window.isHidden = true }
        try await settle()
        store.transcript = Transcript(snapshot: snapshot("idle"))
        try await settle()
        XCTAssertEqual(seen, [])
    }

    func testAPhoneOpensOnTheConversationAndNotOnTheList() async throws {
        let (store, window) = try show(.compact)
        defer { window.isHidden = true }
        try await settle()
        store.transcript = Transcript(snapshot: snapshot("idle"))
        try await settle()
        XCTAssertEqual(seen, ["c1"])
    }
}
