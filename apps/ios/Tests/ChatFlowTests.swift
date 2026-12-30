import SwiftUI
import XCTest
@testable import Atelier

/// How a conversation moves: following the text, words that arrive in pieces, and the suggestion that becomes a message.
@MainActor final class ChatFlowTests: XCTestCase {
    // MARK: following

    func testThePageSettlesAtItsEndWithoutRunningPastIt() {
        var at: CGFloat = 0, speed: CGFloat = 0
        for _ in 0..<180 {
            let before = at
            (at, speed) = ChatPageFollower.step(at, speed, to: 100, after: 1 / 60)
            XCTAssertGreaterThanOrEqual(at, before)
            XCTAssertLessThanOrEqual(at, 100)
        }
        XCTAssertEqual(at, 100, accuracy: 0.5)
    }

    func testItKeepsItsSpeedWhenTheEndMovesOn() {
        var at: CGFloat = 0, speed: CGFloat = 0, end: CGFloat = 24, steps: [CGFloat] = []
        for frame in 1...240 {
            // A line of text every quarter of a second.
            if frame % 15 == 0 { end += 24 }
            let before = at
            (at, speed) = ChatPageFollower.step(at, speed, to: end, after: 1 / 60)
            steps.append(at - before)
        }
        let changes = zip(steps.dropFirst(60), steps.dropFirst(61)).map { abs($0 - $1) }
        XCTAssertLessThan(changes.max() ?? 99, 1.2)
        XCTAssertGreaterThan(steps.dropFirst(60).min() ?? 0, 0.3)
    }

    func testAFlingTowardsTheEndGoesOverIntoFollowing() {
        XCTAssertTrue(ChatPageFollower.reaches(distance: 900, speed: 3000))
        XCTAssertFalse(ChatPageFollower.reaches(distance: 3000, speed: 1000), "it comes to rest on the way, where the person wants to read")
        XCTAssertFalse(ChatPageFollower.reaches(distance: 300, speed: -2000))
        func joins(_ distance: CGFloat, _ speed: CGFloat, home: Bool = false, resting: Bool = false) -> Bool { ChatPageFollower.joins(distance: distance, speed: speed, homeward: home, resting: resting) }
        XCTAssertFalse(joins(900, 3000, home: true), "far away it still glides by itself")
        XCTAssertTrue(joins(100, 3000))
        XCTAssertTrue(joins(-30, 0), "pulled past the end")
        XCTAssertTrue(joins(200, 100, home: true), "the text went on while the page came")
        XCTAssertFalse(joins(200, 100), "a slow drag that ends above the end stays there")
        XCTAssertFalse(joins(200, 0, resting: true))
        XCTAssertFalse(joins(20, 0, resting: true), "close to the end is not at the end")
        XCTAssertTrue(joins(3, 0, resting: true))
        XCTAssertFalse(ChatPageFollower.reaches(distance: 20, speed: 0))
    }

    /// Numbers of a real page: 874 high, 184 of it behind the message box.
    func testWhatTheMessageBoxCoversIsNotTheEnd() {
        let scroll = UIScrollView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.contentSize = CGSize(width: 402, height: 3026); scroll.contentInset.bottom = 184
        func place(_ above: CGFloat) -> ChatPageEnd { scroll.contentOffset.y = 3026 + 184 - 874 - above; return ChatPageEnd(scroll) }
        XCTAssertTrue(place(0).reached)
        XCTAssertFalse(place(20).reached)
        XCTAssertTrue(place(20).near)
        XCTAssertFalse(place(150).near, "the end is still hidden behind the box")
    }

    func testGoingOverKeepsTheSpeedOfTheFling() {
        let speed: CGFloat = 1800, first = ChatPageFollower.step(0, speed, to: speed / ChatPageFollower.pace, after: 1 / 120)
        XCTAssertEqual(first.0 * 120, speed, accuracy: speed * 0.1)
    }

    // MARK: words in pieces

    private func store() -> AppStore {
        let store = AppStore()
        store.selected = "s"
        store.transcript = Transcript(snapshot: ["session": ["id": "s", "status": "running"], "seq": 1, "messages": [["id": "a", "role": "assistant", "parts": []]], "pending": .null, "outbox": []])
        return store
    }
    private func event(_ seq: Int, _ event: JSON) -> JSON { ["sessionId": "s", "seq": .number(Double(seq)), "event": event] }
    private func word(_ seq: Int, _ text: String) -> JSON { event(seq, ["type": "delta", "messageId": "a", "index": 0, "kind": "text", "text": .string(text)]) }
    private func text(_ store: AppStore) -> String { store.transcript.messages.last?["parts"].array.first?["text"].string ?? "" }

    func testWordsAreCollectedAndEverythingElseShowsAtOnceInOrder() async throws {
        let store = store()
        store.rpc.event?("session.event", word(2, "one "))
        store.rpc.event?("session.event", word(3, "two "))
        XCTAssertEqual(text(store), "")
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertEqual(text(store), "one two ")
        store.rpc.event?("session.event", word(4, "three"))
        store.rpc.event?("session.event", event(5, ["type": "status", "status": "idle"]))
        XCTAssertEqual(text(store), "one two three")
        XCTAssertEqual(store.head.status, "idle")
    }

    func testWordsOfAnotherConversationAreDropped() {
        let store = store()
        store.rpc.event?("session.event", word(2, "one"))
        store.selected = "other"
        store.showArrived()
        XCTAssertEqual(text(store), "")
    }

    func testTheHeadStandsStillWhileWordsArrive() {
        let store = store(), before = store.head
        store.rpc.event?("session.event", word(2, "one"))
        store.showArrived()
        XCTAssertEqual(text(store), "one")
        XCTAssertEqual(store.head, before)
        XCTAssertFalse(store.head.blank)
    }

    // MARK: the suggestion

    func testASuggestionPutAwayStaysAwayAndAnotherOneShows() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "ChatFlowTests"))
        defer { defaults.removePersistentDomain(forName: "ChatFlowTests") }
        ChatSuggestions.putAway("And then?", in: "a", defaults: defaults)
        XCTAssertTrue(ChatSuggestions.isPutAway("And then?", in: "a", defaults: defaults))
        XCTAssertFalse(ChatSuggestions.isPutAway("And then?", in: "b", defaults: defaults))
        XCTAssertFalse(ChatSuggestions.isPutAway("Why?", in: "a", defaults: defaults))
    }

    func testABoldWordInASuggestionIsDrawnBoldAndSentWithoutItsStars() {
        let text = "Make a short plan for the **week**"
        XCTAssertEqual(ChatSuggestions.plain(text), "Make a short plan for the week")
        let styled = ChatSuggestions.styled(text)
        XCTAssertEqual(String(styled.characters), "Make a short plan for the week")
        XCTAssertEqual(styled.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }.map { String(styled[$0.range].characters) }, ["week"])
        for other in ["check src/**/*.ts and **/*.js", "fix __init__.py", "Yes"] {
            XCTAssertEqual(ChatSuggestions.plain(other), other)
            XCTAssertEqual(String(ChatSuggestions.styled(other).characters), other)
        }
    }

    func testOnlyTheNewMessageIsTheOneOnItsWay() {
        let flight = ChatFlight()
        XCTAssertFalse(flight.carries("Yes"))
        flight.begin("Yes", from: .zero, known: ["old"])
        XCTAssertTrue(flight.carries("Yes"))
        XCTAssertTrue(flight.carries("Yes", id: "new"))
        XCTAssertFalse(flight.carries("Yes", id: "old"))
        XCTAssertFalse(flight.carries("No", id: "new"))
        flight.end()
        XCTAssertFalse(flight.carries("Yes"))
    }

    func testAMessageOnItsWayWaitsForItsPlaceToComeIntoView() {
        let pill = CGRect(x: 50, y: 700, width: 300, height: 32), below = CGRect(x: 150, y: 1400, width: 230, height: 66), above = CGRect(x: 150, y: 600, width: 230, height: 66)
        XCTAssertEqual(ChatFlightLayer.target(nil, from: pill, homing: true), pill)
        XCTAssertEqual(ChatFlightLayer.target(below, from: pill, homing: true).maxY, pill.maxY)
        XCTAssertEqual(ChatFlightLayer.target(above, from: pill, homing: true), above)
        XCTAssertEqual(ChatFlightLayer.target(below, from: pill, homing: false), below, "scrolled away by the person, it goes along")
    }

    func testASuggestionThatCannotGoOutLeavesTheDraftAlone() async {
        let store = store()
        store.draft = "my own words"
        do { try await store.send("Suggested"); XCTFail("There is no server to send it to") } catch {}
        XCTAssertEqual(store.draft, "my own words")
    }

    // MARK: the box belongs to its chat

    private final class Server {
        var calls: [(method: String, params: [String: JSON])] = []
        /// What happens during a call; nil answers as a server would.
        var during: (String, [String: JSON]) throws -> JSON? = { _, _ in nil }
        func count(_ method: String) -> Int { calls.count { $0.method == method } }
    }
    private static let broken = MobileError.message("Connection interrupted. An action may have reached the server; refresh before retrying.")
    private func signedIn(_ server: Server, address: String = "https://\(UUID().uuidString).test") -> AppStore {
        UserDefaults.standard.set(address, forKey: "server")
        let store = AppStore()
        store.rpc.stub = { method, params in
            server.calls.append((method, params))
            if let answer = try server.during(method, params) { return answer }
            switch method {
            case "sessions.subscribe": return ["seq": 1, "session": ["id": params["id"] ?? .null, "mode": "chat", "status": "idle", "temporary": .null], "messages": [], "outbox": []]
            case "sessions.create": return ["id": "made"]
            default: return .null
            }
        }
        store.signedIn = true; store.connected = true; store.selectedModel = "m"
        return store
    }
    override func tearDown() async throws { UserDefaults.standard.removeObject(forKey: "server") }
    private let hooks = ChatSend.Hooks(newConversation: {}, openModelPicker: {}, openSideChats: {}, notify: { _ in })

    func testWhatIsTypedWhileTheOpenChatLoadsAgainStays() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        store.draft = "I was"
        server.during = { method, _ in if method == "sessions.subscribe" { store.draft = "I was typing" }; return nil }
        try await store.open("a")
        XCTAssertEqual(store.draft, "I was typing")
    }

    func testEveryChatKeepsItsOwnWordsHoweverQuicklyOneGoesThroughThem() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("b"); store.draft = "for b"; store.saveDraft()
        try await store.open("a"); store.draft = "for a"; store.saveDraft()
        // B doesn't load: its own words are there all the same, and nothing of A's.
        server.during = { method, _ in if method == "sessions.subscribe" { XCTAssertEqual(store.draft, "for b"); throw Self.broken }; return nil }
        try? await store.open("b")
        XCTAssertEqual(store.selected, "b")
        server.during = { _, _ in nil }
        try await store.open("c")
        XCTAssertEqual(store.draft, "")
        try await store.open("b"); XCTAssertEqual(store.draft, "for b")
        try await store.open("a"); XCTAssertEqual(store.draft, "for a")
    }

    func testAChatIsOpenedAlsoWithoutAConnection() async {
        let server = Server(), store = signedIn(server)
        try? await store.open("a")
        server.during = { _, _ in throw MobileError.message(Connection.notConnected) }
        store.connected = false
        await ChatNav.open(store, "b")
        XCTAssertEqual(store.selected, "b", "not the chat from before")
        XCTAssertFalse(ChatNav.loaded(store))
        XCTAssertNil(ChatHub.of(store).openError, "it is on its way")
    }

    func testTheFirstMessageSurvivesAConnectionThatBreaksRightAfterTheChatWasMade() async throws {
        let server = Server(), store = signedIn(server), hub = ChatHub.of(store)
        store.draft = "a long question"
        store.attachments = [["type": "image", "blob": "sha"]]
        server.during = { method, _ in if ["sessions.subscribe", "chat.send"].contains(method) { throw Self.broken }; return nil }
        let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertFalse(sent)
        XCTAssertEqual(store.selected, "made")
        XCTAssertTrue(store.content.isEmpty, "it is in the page, not in the box")
        XCTAssertEqual(hub.onItsWay?.text, "a long question")
        XCTAssertEqual(hub.onItsWay?.parts.count, 1)
        XCTAssertTrue(store.uncertainDelivery)
        server.during = { _, _ in nil }
        try await store.reconcileSend()
        XCTAssertEqual(server.count("sessions.create"), 1)
        XCTAssertTrue(store.content.isEmpty); XCTAssertNil(store.onItsWay); XCTAssertFalse(store.uncertainDelivery)
    }

    func testAMessageLeavesTheBoxAtOnce() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        store.draft = "Hello"
        server.during = { method, _ in
            if method == "chat.send" { XCTAssertEqual(store.draft, ""); XCTAssertEqual(store.onItsWay?.text, "Hello"); store.draft = "one more thing" }
            return nil
        }
        try await store.send()
        XCTAssertEqual(store.draft, "one more thing"); XCTAssertNil(store.onItsWay)
        XCTAssertEqual(DraftSync.Content(text: "Hullo there").without(.init(text: "Hello")).text, "Hullo there", "changed words are the person's again")
    }

    func testTheFirstMessageLeavesTheBoxBeforeThereIsAChat() async throws {
        let server = Server(), store = signedIn(server), hub = ChatHub.of(store)
        store.draft = "Hello"
        server.during = { method, _ in
            if method == "sessions.create" { XCTAssertEqual(store.draft, ""); XCTAssertEqual(store.onItsWay?.text, "Hello"); store.draft = "and" }
            return nil
        }
        let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertTrue(sent)
        XCTAssertEqual(store.selected, "made"); XCTAssertEqual(store.draft, "and", "typed since, it goes along")
        XCTAssertNil(store.held["new"])
        store.newConversation()
        XCTAssertTrue(store.content.isEmpty)
    }

    func testAChatTheServerDoesNotMakeGivesTheMessageBack() async {
        let server = Server(), store = signedIn(server), hub = ChatHub.of(store)
        store.draft = "Hello"
        server.during = { method, _ in
            if method == "sessions.create" { store.draft = "and"; throw MobileError.rpc(code: -32000, appCode: "invalid", message: "No such model.", fix: nil) }
            return nil
        }
        let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertFalse(sent)
        XCTAssertEqual(store.draft, "Hello\nand"); XCTAssertNotNil(store.error); XCTAssertNil(store.onItsWay)
    }

    func testWhatIsOnItsWayOutlivesTheApp() async throws {
        let address = "https://\(UUID().uuidString.lowercased()).test"
        let server = Server(), first = signedIn(server, address: address)
        try await first.open("a")
        server.during = { method, _ in if method == "chat.send" { throw Self.broken }; return nil }
        first.draft = "Hello"
        try? await first.send()
        first.draft = "next"; first.saveDraft()
        first.newConversation()
        first.connected = false
        first.draft = "a new one"
        await ChatSend.submit(store: first, hub: ChatHub.of(first), hooks: hooks)
        XCTAssertEqual(first.draft, "")

        let second = signedIn(Server(), address: address)
        second.newConversation()
        XCTAssertEqual(second.draft, "a new one", "no chat was made for it: it is in the box again")
        try await second.open("a")
        XCTAssertEqual(second.draft, "next"); XCTAssertEqual(second.onItsWay?.text, "Hello")
        XCTAssertTrue(second.asksAboutDelivery, "from before the app was started, it doesn't go out unasked")
        second.takeBack()
        XCTAssertEqual(second.draft, "Hello\nnext"); XCTAssertNil(second.onItsWay); XCTAssertFalse(second.uncertainDelivery)
    }

    func testARefusedMessageGoesBackToItsOwnChat() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        store.draft = "for a"
        server.during = { method, _ in
            guard method == "chat.send" else { return nil }
            store.newConversation(); store.draft = "elsewhere"
            throw MobileError.rpc(code: -32000, appCode: "invalid", message: "No.", fix: nil)
        }
        try? await store.send()
        XCTAssertEqual(store.draft, "elsewhere")
        server.during = { _, _ in nil }
        try await store.open("a")
        XCTAssertEqual(store.draft, "for a")
    }

    func testACommandThatFailsIsInTheBoxAgain() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        store.sessions = [Conversation(raw: ["id": "a", "mode": "chat", "status": "idle", "temporary": .null])]
        store.draft = "/compact the plan"
        server.during = { method, _ in
            if method == "chat.compact" { XCTAssertEqual(store.draft, "") }
            throw MobileError.rpc(code: -32000, appCode: "invalid", message: "Nothing to compact.", fix: nil)
        }
        let ran = await ChatSend.submit(store: store, hub: ChatHub.of(store), hooks: hooks)
        XCTAssertFalse(ran); XCTAssertEqual(store.draft, "/compact the plan")
    }

    func testAMessageGoesInLineAlsoWhileAtelierAsksSomething() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        for status in ["running", "waiting"] {
            store.transcript.snapshot = store.transcript.snapshot.setting("session", store.transcript.snapshot["session"].setting("status", .string(status)))
            store.draft = "use the other folder"
            try await store.send()
        }
        XCTAssertEqual(server.count("chat.queue"), 2); XCTAssertEqual(server.count("chat.send"), 0)
    }

    func testAReplyThisDeviceHasNotHeardOfPutsTheMessageInLine() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        server.during = { method, _ in if method == "chat.send" { throw MobileError.rpc(code: -32603, appCode: "", message: "Internal error", fix: nil) }; return nil }
        store.draft = "Hello"
        try await store.send()
        XCTAssertEqual(server.count("chat.queue"), 1); XCTAssertEqual(store.draft, "")
    }

    func testARefusedMessageComesWithoutALock() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        server.during = { method, _ in if method == "chat.send" { throw MobileError.rpc(code: -32000, appCode: "not_found", message: "That attachment no longer exists. Attach it again.", fix: nil) }; return nil }
        store.draft = "look"; store.attachments = [["type": "image", "blob": "gone"]]
        do { try await store.send(); XCTFail("it was refused") } catch {}
        XCTAssertEqual(store.draft, "look"); XCTAssertFalse(store.uncertainDelivery)
        store.attachments = []
        server.during = { _, _ in nil }
        try await store.send()
        XCTAssertEqual(store.draft, "")
    }

    func testAfterABreakTheMessageGoesAgainAndTheBoxStaysThePersons() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        server.during = { method, _ in if method == "chat.send" { throw Self.broken }; return nil }
        store.draft = "Hello"
        try? await store.send()
        XCTAssertTrue(store.uncertainDelivery)
        XCTAssertEqual(store.draft, ""); XCTAssertEqual(store.onItsWay?.text, "Hello")
        store.draft = "and this"
        server.during = { _, _ in nil }
        try await store.reconcileSend()
        XCTAssertEqual(store.draft, "and this"); XCTAssertFalse(store.uncertainDelivery)
        let sends = server.calls.filter { $0.method == "chat.send" }.map(\.params)
        XCTAssertEqual(sends.count, 2)
        XCTAssertEqual(sends[0]["clientMutationId"], sends[1]["clientMutationId"], "the server takes it once")
    }

    func testAMessageRefusedAfterABreakIsBackBeforeWhatWasTyped() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        server.during = { method, _ in if method == "chat.send" { throw Self.broken }; return nil }
        store.draft = "Hello"
        try? await store.send()
        store.draft = "and this"
        server.during = { method, _ in if method == "chat.send" { throw MobileError.rpc(code: -32000, appCode: "invalid", message: "No.", fix: nil) }; return nil }
        try? await store.reconcileSend()
        XCTAssertEqual(store.draft, "Hello\nand this"); XCTAssertFalse(store.uncertainDelivery); XCTAssertNil(store.onItsWay)
    }

    func testAMessageSentWithoutAConnectionIsInThePage() async throws {
        let server = Server(), store = signedIn(server), hub = ChatHub.of(store)
        try await store.open("a")
        store.connected = false
        store.draft = "Hello"
        let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertFalse(sent)
        XCTAssertEqual(server.count("chat.send"), 0)
        XCTAssertEqual(store.draft, ""); XCTAssertEqual(hub.onItsWay?.text, "Hello"); XCTAssertNil(store.error); XCTAssertNil(hub.waiting)
        store.connected = true
        try await store.reconcileSend()
        XCTAssertEqual(server.count("chat.send"), 1); XCTAssertNil(store.onItsWay)
    }

    func testAMessageInLineIsSentAgainOnlyWhenItIsNotThere() {
        let send = PendingSend(session: "a", parts: [.text("yes")], mutation: UUID().uuidString, queued: true, known: ["m1", "w1"])
        func snapshot(_ messages: [JSON], _ outbox: [JSON]) -> JSON { ["messages": .array(messages), "outbox": .array(outbox)] }
        let old: JSON = ["id": "m1", "role": "user", "parts": [["type": "text", "text": "yes"]]], new = old.setting("id", "m2")
        XCTAssertFalse(send.arrived(in: snapshot([old], [])), "the same word from before")
        XCTAssertTrue(send.arrived(in: snapshot([old, new], [])))
        XCTAssertTrue(send.arrived(in: snapshot([old], [["id": "w2", "parts": .array(send.parts)]])))
        XCTAssertFalse(send.arrived(in: snapshot([old], [["id": "w1", "parts": .array(send.parts)]])))
    }

    func testAMessageOnItsWayIsKeptAlsoAsEarlierVersionsWroteIt() {
        let mutation = UUID().uuidString
        let send = PendingSend(session: "a", parts: [.text("Hi")], mutation: mutation, queued: true, known: ["m"], typed: .init(text: "/goal Hi"))
        var read = PendingSend(record: send.record, session: "a")
        XCTAssertEqual(read?.fromHere, false)
        read?.fromHere = true
        XCTAssertEqual(read, send)
        XCTAssertNil(PendingSend(record: send.record, session: "b"))
        XCTAssertEqual(read?.returned.text, "/goal Hi", "as it was typed")
        let old = PendingSend(record: ["session": "a", "parts": [["type": "text", "text": "Hi"]], "mutation": .string(mutation)], session: "a")
        XCTAssertEqual(old?.returned.text, "Hi")
    }

    func testAFileGoesToTheBoxItWasAddedTo() async throws {
        let server = Server(), store = signedIn(server), file: JSON = ["type": "image", "blob": "sha", "mime": "image/png", "name": "a.png"]
        try await store.open("a")
        try await store.open("b")
        store.attach(file, to: "session:a")
        XCTAssertEqual(store.attachments, [])
        try await store.open("a")
        XCTAssertEqual(store.attachments, [file])
    }

    func testASendTappedTooEarlyCounts() async {
        let server = Server(), store = signedIn(server), hub = ChatHub.of(store)
        store.connected = false
        store.draft = "Hello"
        let sent = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertFalse(sent)
        XCTAssertNil(store.error)
        XCTAssertEqual(hub.waitingStep, .wait)
        XCTAssertEqual(store.draft, ""); XCTAssertEqual(hub.onItsWay?.text, "Hello")
        hub.wait(for: nil)
        XCTAssertEqual(store.draft, "Hello", "called off")
        await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        store.connected = true
        XCTAssertEqual(hub.waitingStep, .go)
        hub.waiting = nil
        let again = await ChatSend.submit(store: store, hub: hub, hooks: hooks)
        XCTAssertTrue(again)
        XCTAssertEqual(server.count("chat.send"), 1); XCTAssertTrue(store.content.isEmpty)
    }

    func testWhatAWaitingMessageDoes() {
        func step(_ shown: String = "new", uploading: Bool = false, failed: Bool = false, ready: Bool = true) -> ChatWaiting.Step { ChatWaiting.step(box: "new", shown: shown, uploading: uploading, failed: failed, ready: ready) }
        XCTAssertEqual(step(), .go)
        XCTAssertEqual(step(uploading: true), .wait)
        XCTAssertEqual(step(ready: false), .wait)
        XCTAssertEqual(step("session:b"), .elsewhere, "it isn't sent into the chat that is open now")
        XCTAssertEqual(step(failed: true), .stay)
        XCTAssertTrue(ChatWaiting.isDoubleTap(.now)); XCTAssertFalse(ChatWaiting.isDoubleTap(.now - 1))
    }

    func testStopGivesBackWhatWaitedInLine() async throws {
        let server = Server(), store = signedIn(server)
        try await store.open("a")
        let waiting: JSON = ["id": "w", "parts": [["type": "text", "text": "then this"]]]
        store.transcript.snapshot = store.transcript.snapshot.setting("outbox", [waiting])
        store.draft = "mine"
        try await ChatActions.stop(store)
        XCTAssertEqual(store.draft, "mine\nthen this")
        let theirs = waiting.setting("author", "p2")
        XCTAssertTrue(ChatActions.handedBack([theirs], coop: ["me": "p1", "role": "host"]).isEmpty)
        XCTAssertEqual(ChatActions.handedBack([waiting, theirs], coop: ["me": "p1", "role": "host"]).text, "then this")
    }

    func testASessionIsMadeOnceAndItsMessageWaitsInIt() async {
        let server = Server(), store = signedIn(server)
        store.connected = false
        server.during = { _, _ in throw MobileError.message(Connection.notConnected) }
        await CodeStart.send(.init(text: "Fix the build"), session: "k1", store: store)
        XCTAssertEqual(store.selected, "k1"); XCTAssertEqual(store.draft, "")
        XCTAssertEqual(store.onItsWay?.text, "Fix the build"); XCTAssertTrue(store.uncertainDelivery); XCTAssertNil(ChatHub.of(store).waiting)
        let draft = CodeStartDraft()
        draft.text = "Fix the build and"
        draft.clear(.init(text: "Fix the build"))
        XCTAssertEqual(draft.text, "and")
    }

    func testWhatWasTypedForANewChatIsThereAfterTheAppWasEnded() throws {
        let address = "https://\(UUID().uuidString.lowercased()).test"
        try CredentialStore.save("token", server: address)
        defer { CredentialStore.remove(address) }
        let first = signedIn(Server(), address: address)
        first.draft = "typed in a tunnel"; first.saveDraft()
        let second = AppStore()
        XCTAssertTrue(second.signedIn)
        XCTAssertEqual(second.draft, "typed in a tunnel")
    }

    // MARK: the reminder

    func testItOffersToTellYouOnlyUntilTheAnswerIsBeingWritten() {
        func turn(_ role: Turn.Role, _ blocks: [TurnBlock]) -> Turn { Turn(id: "t", role: role, blocks: blocks, source: .null, lastMessageID: "t") }
        XCTAssertFalse(ConversationView.writing(nil, .null))
        XCTAssertFalse(ConversationView.writing(turn(.user, [.text("b", "Hi")]), ["phase": "thinking"]))
        XCTAssertFalse(ConversationView.writing(turn(.assistant, [.work("w", [])]), .null))
        XCTAssertTrue(ConversationView.writing(turn(.assistant, [.work("w", []), .text("b", "So")]), .null))
        XCTAssertFalse(ConversationView.writing(turn(.assistant, [.text("b", "Let me look")]), ["phase": "thinking"]))
    }

    // MARK: opening

    func testComingBackAfterAWhileStartsAnew() {
        let now = Date.now
        XCTAssertFalse(RootView.startsAnew(left: now - 60, now: now))
        XCTAssertTrue(RootView.startsAnew(left: now - 6 * 60, now: now))
    }
}
