import SwiftUI
import XCTest
@testable import Atelier

/// What follows a person between their devices, and the comforts around it.
@MainActor final class FollowingTests: XCTestCase {
    private func chat(_ id: String, _ raw: [String: JSON]) -> Conversation {
        Conversation(raw: .object(["id": .string(id), "mode": "chat", "status": "idle", "archivedAt": .null, "temporary": .null, "remindAt": .null].merging(raw) { $1 }))
    }

    // MARK: which chat is next

    func testTheNextChatIsOneThatWaitsThenAFinishedOneTheLongestWaitingFirst() {
        let list = [
            chat("finished", ["finishedUnseen": true, "updatedAt": 1]), chat("later", ["status": "waiting", "updatedAt": 9]), chat("first", ["status": "waiting", "updatedAt": 5]),
            chat("running", ["status": "running", "updatedAt": 0]), chat("away", ["status": "waiting", "archivedAt": 3, "updatedAt": 0]),
        ]
        XCTAssertEqual(Following.next(list, current: nil)?.id, "first")
        XCTAssertEqual(Following.next(list, current: "first")?.id, "later")
        XCTAssertEqual(Following.next(list.filter { $0.status != "waiting" }, current: nil)?.id, "finished")
        XCTAssertNil(Following.next([list[3]], current: nil))
        XCTAssertEqual(Following.needingYou(list), 2)
    }

    // MARK: where a conversation opens

    func testItOpensAtWhatCameAfterTheLastMessageRead() {
        func m(_ id: String, _ role: String) -> JSON { ["id": .string(id), "role": .string(role)] }
        let list = [m("1", "user"), m("2", "assistant"), m("3", "user"), m("4", "assistant")]
        XCTAssertEqual(Following.firstUnread(list, readTo: "2"), "3")
        XCTAssertEqual(Following.firstUnread(list, readTo: "3"), "4")
        XCTAssertNil(Following.firstUnread(list, readTo: "4"))
        XCTAssertNil(Following.firstUnread(list, readTo: nil))
        XCTAssertNil(Following.firstUnread(list, readTo: "gone"))
        XCTAssertNil(Following.firstUnread(Array(list.prefix(3)), readTo: "2"), "Only the person's own message follows")
    }

    // MARK: Remind me

    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Europe/Berlin")!; return c }
    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))! }

    /// The same cases as packages/protocol/src/remind-times.test.ts.
    func testTheTimesOfferedAreTheOnesOfTheOtherApps() {
        func ids(_ date: Date) -> [String] { RemindTime.offered(now: date, calendar: calendar).map(\.id) }
        // Tuesday, December 22.
        let tuesday = RemindTime.offered(now: at(22, 10, 2), calendar: calendar)
        XCTAssertEqual(tuesday.map(\.at), [at(22, 13, 5), at(22, 19), at(23, 9), at(28, 9)])
        XCTAssertEqual(ids(at(22, 18)), ["hours", "tomorrow", "week"])
        XCTAssertEqual(RemindTime.offered(now: at(22, 2), calendar: calendar).first { $0.id == "tomorrow" }?.at, at(22, 9), "In the small hours tomorrow is after the night's sleep")
        XCTAssertEqual(ids(at(27, 10)), ["hours", "tonight", "tomorrow"], "On a Sunday next week is tomorrow")
        XCTAssertEqual(RemindTime.offered(now: at(28, 10), calendar: calendar).last?.at, calendar.date(from: DateComponents(year: 2027, month: 1, day: 4, hour: 9)))
    }

    // MARK: drafts

    private final class Server { var there: [JSON] = []; var saved: [JSON] = []; var known = true }
    private func signedIn(_ server: Server, _ owner: String = UUID().uuidString) -> AppStore {
        UserDefaults.standard.set("https://\(owner).test", forKey: "server")
        let store = AppStore()
        store.rpc.stub = { method, params in
            switch method {
            case "drafts.list": if !server.known { throw MobileError.rpc(code: -32601, appCode: "", message: "Unknown", fix: nil) }; return .array(server.there)
            case "drafts.save": server.saved.append(.object(params)); return ["at": 1]
            default: return .null
            }
        }
        store.signedIn = true; store.connected = true
        return store
    }
    override func tearDown() async throws { UserDefaults.standard.removeObject(forKey: "server") }

    func testADraftIsToldAfterAPauseAndAtOnceWhenItIsGone() async throws {
        let server = Server(), store = signedIn(server)
        store.draft = "he"; store.saveDraft()
        store.draft = "hello"; store.saveDraft()
        XCTAssertEqual(server.saved.count, 0)
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(server.saved.map { $0["text"].string }, ["hello"])
        XCTAssertEqual(server.saved[0]["key"].string, "new")
        store.saveDraft()
        store.draft = ""; store.saveDraft()
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(server.saved.map { $0["text"].string }, ["hello", ""], "Saving the same again is no news")
    }

    func testWhatWasTypedElsewhereShowsButNotOverWhatIsBeingTypedHere() async throws {
        let server = Server(), store = signedIn(server)
        store.rpc.event?("drafts.changed", ["key": "new", "text": "from the desktop", "attachments": [], "at": 5, "origin": "desktop"])
        XCTAssertEqual(store.draft, "from the desktop")
        store.draft = "from here"; store.saveDraft()
        store.rpc.event?("drafts.changed", ["key": "new", "text": "late", "attachments": [], "at": 6, "origin": "desktop"])
        XCTAssertEqual(store.draft, "from here")
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(server.saved.map { $0["text"].string }, ["from here"], "What came from there isn't sent back")
    }

    func testAnAttachedFileComesOverWithEverythingTheOtherAppsKnowOfIt() async throws {
        let server = Server(), store = signedIn(server)
        let file: JSON = ["id": "f1", "name": "Plan.pdf", "mime": "application/pdf", "size": 1200, "blob": "sha1", "kind": "upload", "tokens": .null, "createdAt": 3]
        store.rpc.event?("drafts.changed", ["key": "new", "text": "", "attachments": [["key": "k", "name": "Plan.pdf", "mime": "application/pdf", "size": 1200, "file": file]], "at": 5, "origin": "desktop"])
        XCTAssertEqual(store.attachments, [["type": "document", "blob": "sha1", "mime": "application/pdf", "name": "Plan.pdf"]])
        store.draft = "read this"; store.saveDraft()
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(server.saved.last?["attachments"].array.first?["file"], file)
    }

    func testConnectingTakesWhatChangedAndSendsWhatNeverGotThere() async throws {
        let server = Server(), owner = UUID().uuidString, first = signedIn(server, owner)
        first.saveDraft("fix the build", key: "new:code")
        // It ends before the pause is over; the next start finds it.
        first.rpc.stub = { _, _ in throw MobileError.message("offline") }
        try await Task.sleep(for: .milliseconds(1000))
        server.there = [["key": "new", "text": "from the desktop", "attachments": [], "at": 5]]
        let store = signedIn(server, owner)
        await store.drafts.start()
        XCTAssertEqual(store.draft, "from the desktop")
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(server.saved.map { $0["key"].string }, ["new:code"])
        // Sent on the desktop meanwhile.
        server.there = [["key": "new:code", "text": "fix the build", "attachments": [], "at": 6]]
        await store.drafts.start()
        XCTAssertEqual(store.draft, "")
    }

    func testAnOlderServerKeepsDraftsOnTheDevice() async throws {
        let server = Server(), store = signedIn(server)
        server.known = false
        await store.drafts.start()
        store.draft = "hello"; store.saveDraft()
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(server.saved.count, 0)
        XCTAssertEqual(store.draft, "hello")
    }

    // MARK: Find in chat

    private func turns() -> [Turn] {
        Turn.build([
            ["id": "1", "role": "user", "parts": [["type": "text", "text": "How far is the moon?"]]],
            ["id": "2", "role": "assistant", "parts": [["type": "text", "text": "# The Moon\n\nThe **Moo**n is far.\n\n- one moon\n- none\n\n```\nlet moon = 1\n```\n\n| Name | Is |\n|---|---|\n| Moon | round |"]]],
        ])
    }

    func testItFindsTheWordsWhateverTheirCaseAlsoAcrossBoldOnes() {
        let find = ChatFind()
        find.open = true; find.query = "moon"
        find.read(turns())
        XCTAssertEqual(find.spots.map(\.line), [0, 0, 1, 2, 4, 5])
        XCTAssertEqual(find.index, 5, "It starts at the newest")
        find.step(-1); XCTAssertEqual(find.index, 4)
        find.step(1); find.step(1); XCTAssertEqual(find.index, 0)
        find.query = " "; find.search(); XCTAssertEqual(find.spots, [])
    }

    func testAMatchLightsUpWhereItStands() {
        let find = ChatFind()
        find.open = true; find.query = "moon"
        find.read(turns())
        let block = find.spots[2].block
        let lit = find.light(MarkdownInline.attributed("The **Moo**n is far."), block: block, line: 1)
        XCTAssertEqual(lit.runs.filter { $0.backgroundColor != nil }.map { String(lit[$0.range].characters) }.joined(), "Moon")
        find.close()
        XCTAssertNil(find.light("moon", block: block, line: 1).runs.first?.backgroundColor)
    }

    // MARK: saved prompts

    func testAPromptIsNamedByItsFirstWordsAndIsInTheSlashList() {
        XCTAssertEqual(SavedPrompts.name(for: "Review this pull request for bugs, then tell me what to fix first.\nThanks"), "Review this pull request for")
        XCTAssertEqual(SavedPrompts.name(for: "Translate:"), "Translate")
        let store = AppStore(), hub = ChatHub.of(store)
        hub.savedPrompts = [["id": "p", "name": "Typos", "text": "Check this for typos"]]
        let found = ChatSlash.filter(ChatSend.commands(session: nil, mode: "chat", hub: hub), query: "typ")
        XCTAssertEqual(found.map(\.text), ["Check this for typos"])
    }
}
