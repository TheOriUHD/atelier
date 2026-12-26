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
