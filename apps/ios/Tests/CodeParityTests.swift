import XCTest
@testable import Atelier

// What Code sessions and Customize got to match the desktop: goals, moves with their files, the transcript view, stats, PDF
// pages, computer-use cards and connectors of one's own.

final class CodeGoalTests: XCTestCase {
    private func session(_ raw: JSON) -> Conversation { Conversation(raw: raw) }

    func testWhatGoalAsksFor() {
        XCTAssertEqual(CodeGoal.parse("  "), .show)
        for word in ["clear", "Off", "STOP", "none", "reset", "done"] { XCTAssertEqual(CodeGoal.parse(word), .clear, word) }
        XCTAssertEqual(CodeGoal.parse(" the tests pass "), .set("the tests pass"))
        XCTAssertEqual(CodeGoal.parse("clear the table"), .set("clear the table"), "only the word alone clears")
        XCTAssertEqual(CodeGoal.parse(String(repeating: "a", count: 5000)), .set(String(repeating: "a", count: 4000)))
        XCTAssertEqual(CodeGoal.line("x"), "Goal: x")
    }

    func testWhereItIsOffered() {
        XCTAssertTrue(CodeGoal.offered(session(["id": "a", "mode": "code"])))
        XCTAssertTrue(CodeGoal.offered(session(["id": "a", "mode": "chat", "workspaceId": "w1"])))
        XCTAssertFalse(CodeGoal.offered(session(["id": "a", "mode": "chat"])))
        XCTAssertFalse(CodeGoal.offered(session(["id": "a", "mode": "code", "temporary": "private"])))
        XCTAssertFalse(CodeGoal.offered(session(["id": "a", "mode": "code", "coop": ["role": "host"]])))
        XCTAssertFalse(CodeGoal.offered(nil))
        XCTAssertEqual(CodeGoal.commands(session(["id": "a", "mode": "code"])).map(\.name), ["goal", "rewind"])
        XCTAssertEqual(CodeGoal.commands(session(["id": "a", "mode": "chat", "workspaceId": "w1"])).map(\.name), ["goal"])
        XCTAssertEqual(CodeGoal.commands(nil).map(\.name), [])
    }

    @MainActor func testAGoalIsSavedShownAndCleared() async throws {
        let store = AppStore()
        var asked: [JSON] = []
        store.rpc.stub = { method, params in
            if method == "chat.goal" { asked.append(.object(params)) }
            return ["ok": true]
        }
        store.sessions = [session(["id": "s1", "mode": "code"])]
        store.selected = "s1"
        try await CodeGoal.save("the tests pass", session: "s1", store: store)
        XCTAssertEqual(CodeSession(store: store).goal, "the tests pass")
        try await CodeGoal.save(nil, session: "s1", store: store)
        XCTAssertEqual(CodeSession(store: store).goal, "")
        XCTAssertEqual(asked, [["sessionId": "s1", "goal": "the tests pass"], ["sessionId": "s1", "goal": nil]])
    }
}

final class TranscriptDetailTests: XCTestCase {
    func testThePickBeatsThePreference() {
        XCTAssertEqual(TranscriptDetail.resolve(picked: nil, preference: nil, isCode: true), .normal)
        XCTAssertEqual(TranscriptDetail.resolve(picked: nil, preference: "verbose", isCode: true), .verbose)
        XCTAssertEqual(TranscriptDetail.resolve(picked: .thinking, preference: "verbose", isCode: true), .thinking)
        XCTAssertEqual(TranscriptDetail.resolve(picked: nil, preference: "something-new", isCode: true), .normal)
        XCTAssertEqual(TranscriptDetail.resolve(picked: .verbose, preference: "verbose", isCode: false), .normal, "chats have one view")
    }
}

final class CodeKeepFilesTests: XCTestCase {
    private func user(_ id: String) -> JSON { ["id": .string(id), "role": "user", "kind": "normal", "parts": [["type": "text", "text": "x"]]] }
    private func writes(_ paths: [String], tool: String = "Write") -> JSON {
        ["role": "assistant", "kind": "normal", "parts": .array(paths.map { ["type": "tool_call", "id": .string("c" + $0), "name": .string(tool), "input": ["file_path": .string($0)]] })]
    }

    func testTheFirstReplyThatMadesFilesOffers() {
        XCTAssertFalse(CodeKeepFiles.offers([]))
        XCTAssertFalse(CodeKeepFiles.offers([user("u1"), writes(["a"], tool: "Read")]))
        XCTAssertTrue(CodeKeepFiles.offers([user("u1"), writes(["a"])]))
        XCTAssertTrue(CodeKeepFiles.offers([user("u1"), writes(["a"]), writes([])]), "one reply can be several messages")
        XCTAssertFalse(CodeKeepFiles.offers([user("u1"), writes(["a"]), user("u2"), writes(["b"])]), "a later small change does not ask again")
        XCTAssertTrue(CodeKeepFiles.offers([user("u1"), writes(["a"]), user("u2"), writes(["1", "2", "3", "4", "5"])]))
        XCTAssertFalse(CodeKeepFiles.offers([user("u1"), writes(["a"]), user("u2"), writes(["1", "1", "1", "1", "1"])]), "the same file counts once")
    }

    func testNotNowIsRememberedPerSession() {
        let list = CodeKeepFiles.remember("b", in: CodeKeepFiles.remember("a", in: ""))
        XCTAssertEqual(list, "a b")
        XCTAssertEqual(CodeKeepFiles.remember("a", in: list), "b a")
        XCTAssertEqual((0..<80).reduce("") { CodeKeepFiles.remember("s\($1)", in: $0) }.split(separator: " ").count, 50)
    }
}

@MainActor final class CodeMoveTests: XCTestCase {
    private func folder(_ id: String, scratch: Bool = false) -> CodeWorkspace { CodeWorkspace(["id": .string(id), "kind": "local", "name": .string(id), "root": .string("/r/\(id)"), "available": true, "scratch": .bool(scratch)]) }
    private func store(pending: Bool, calls: @escaping (JSON) -> Void) -> AppStore {
        let store = AppStore()
        store.rpc.stub = { method, params in
            if method == "sessions.move" { calls(.object(params)); return ["pending": .bool(pending)] }
            if method == "sessions.list" { return [["id": "s1", "mode": "code", "workspaceId": "new"]] }
            return []
        }
        store.sessions = [Conversation(raw: ["id": "s1", "mode": "code", "workspaceId": "old"])]
        store.selected = "s1"
        return store
    }

    func testFilesGoAlongAndUndoBringsThemBack() async throws {
        var calls: [JSON] = []
        let store = store(pending: false) { calls.append($0) }
        let moves = CodeMoves()
        try await moves.move(store, from: folder("old"), to: folder("new"), files: true)
        XCTAssertEqual(moves.arrived, .init(session: "s1", from: "old", to: "new", files: true))
        moves.undo(try XCTUnwrap(moves.arrived), store: store)
        XCTAssertNil(moves.arrived)
        for _ in 0..<50 where calls.count < 2 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(calls, [["id": "s1", "workspaceId": "new", "files": true], ["id": "s1", "workspaceId": "old", "files": true]])
    }

    func testOnlyTheSessionAsksForNoFiles() async throws {
        var calls: [JSON] = []
        let store = store(pending: false) { calls.append($0) }
        let moves = CodeMoves()
        try await moves.move(store, from: folder("old"), to: folder("new"), files: false)
        XCTAssertEqual(calls, [["id": "s1", "workspaceId": "new"]])
        XCTAssertEqual(moves.arrived?.files, false)
        try await moves.move(store, from: folder("old", scratch: true), to: folder("new"), files: false)
        XCTAssertEqual(moves.arrived?.files, true, "a session with no folder always takes its files, so Undo does too")
    }

    func testAWaitingMoveArrivesWhenTheFolderChanges() async throws {
        let store = store(pending: true) { _ in }
        let moves = CodeMoves()
        try await moves.move(store, from: folder("old"), to: folder("new"), files: true)
        XCTAssertNil(moves.arrived)
        moves.follow(store)
        XCTAssertNotNil(moves.waiting)
        store.sessions = [Conversation(raw: ["id": "s1", "mode": "code", "workspaceId": "new"])]
        moves.follow(store)
        XCTAssertNil(moves.waiting)
        XCTAssertEqual(moves.arrived?.to, "new")
    }

    func testTheQuestion() {
        XCTAssertEqual(CodeMoveWords.question(from: "a", to: "b", tasks: 0), "Everything in a moves into b, so the conversation goes on with its files. Only the session leaves them where they are.")
        XCTAssertTrue(CodeMoveWords.question(from: "a", to: "b", tasks: 2).hasSuffix("Background tasks still running stay in a."))
    }
}

final class CodeStatsTests: XCTestCase {
    func testTheBookComparison() {
        XCTAssertNil(CodeStats.comparison(0))
        XCTAssertEqual(CodeStats.comparison(11_500), "You've used about 50% of The Little Prince in tokens.")
        XCTAssertEqual(CodeStats.comparison(130_000), "You've used about as many tokens as The Hobbit.")
        XCTAssertEqual(CodeStats.comparison(530_000_000), "You've used ~10× more tokens than the Encyclopædia Britannica.")
        XCTAssertTrue(CodeStats.comparison(9_240_000)?.hasSuffix("× more tokens than the whole Harry Potter series.") == true)
    }

    func testTheWeeksEndTodayAndStartOnSunday() throws {
        let zone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let today = Date(timeIntervalSince1970: 1_797_940_800) // Tuesday, 2026-12-22
        let columns = CodeStats.columns([.init(day: "2026-12-22", sessions: 1, messages: 10), .init(day: "2026-12-20", sessions: 1, messages: 1)], today: today, timeZone: zone)
        XCTAssertEqual(columns.count, 26)
        XCTAssertTrue(columns.dropLast().allSatisfy { $0.count == 7 })
        XCTAssertEqual(columns.last?.map(\.level), [1, 0, 4], "Sunday, Monday and today")
    }

    func testTheOffsetIsAsABrowserCountsIt() throws {
        let berlin = try XCTUnwrap(TimeZone(secondsFromGMT: 3600))
        XCTAssertEqual(CodeStats.params(.week, timeZone: berlin), ["mode": "code", "days": 7, "timezoneOffset": -60])
        XCTAssertEqual(CodeStats.params(.all, timeZone: berlin)["days"], .null)
    }
}

final class CodePdfTests: XCTestCase {
    func testTenPagesAtATime() {
        XCTAssertEqual(CodePdfPages.next(shown: 10, total: 23), 11...20)
        XCTAssertEqual(CodePdfPages.next(shown: 20, total: 23), 21...23)
        XCTAssertNil(CodePdfPages.next(shown: 23, total: 23))
        XCTAssertEqual(CodePdfPages.label(11...20, of: 23), "Show pages 11\u{2013}20 of 23")
        XCTAssertEqual(CodePdfPages.label(11...11, of: 11), "Show page 11 of 11")
    }
}

final class CodeAgentFactsTests: XCTestCase {
    private func transcript(_ parts: [JSON], status: String = "running", results: [JSON] = []) -> Transcript {
        Transcript(snapshot: ["session": ["status": .string(status)], "messages": [["id": "a", "role": "assistant", "parts": .array(parts), "usage": ["input": 1000, "cacheRead": 10_000, "output": 1000]], ["id": "t", "role": "tool", "parts": .array(results)]]])
    }

    func testWhatItIsDoing() {
        let read: JSON = ["type": "tool_call", "id": "c1", "name": "Read", "input": ["file_path": "/r/a.ts"]]
        XCTAssertTrue(CodeAgentFacts.activity(transcript([read])).contains("a.ts"))
        XCTAssertEqual(CodeAgentFacts.activity(transcript([read], results: [["type": "tool_result", "callId": "c1", "content": []]])), "Working")
        XCTAssertEqual(CodeAgentFacts.activity(transcript([["type": "thinking", "text": "x"]])), "Thinking")
        XCTAssertEqual(CodeAgentFacts.activity(transcript([read], status: "waiting")), "Waiting for your approval")
        XCTAssertEqual(CodeAgentFacts.line(transcript([read]), model: "Opus"), "Opus · 12K tokens · 1 tool use")
    }
}

final class ComputerActionWordsTests: XCTestCase {
    func testStepsAreWords() {
        let input: JSON = ["actions": [
            ["action": "left_click", "summary": "Clicks Save"], ["action": "left_click"], ["action": "type", "text": "hello", "replace": true],
            ["action": "type", "text": "hi", "summary": "Fills in the name"], ["action": "key", "text": "cmd+s"], ["action": "warp_drive"],
        ]]
        XCTAssertEqual(ComputerActionWords.steps(input), [
            "Clicks Save", "Click", "Type \u{201C}hello\u{201D}, replacing what the field holds", "Fills in the name (types \u{201C}hi\u{201D})", "Press cmd+s", "Another action on the screen",
        ])
        XCTAssertEqual(ComputerActionWords.steps(.null), [])
    }
}

final class CodeTrackTests: XCTestCase {
    func testStatusesAreWordsOrNothing() {
        XCTAssertEqual(["working", "done", "merged", "closed", "paused"].map { CodeTrack(["status": .string($0)]).statusWord }, ["Working…", "Ready to merge", "Merged", "Closed", nil])
    }
}

@MainActor final class PersonalPresetTests: XCTestCase {
    func testATokenGoesInAsItIs() throws {
        let linear = try XCTUnwrap(CustomizePreset.named("linear"))
        let token = CustomizePresetEntry.personal(linear, name: "linear", token: " lin_1 ", fields: [:], signIn: false)
        XCTAssertEqual(token["headers"]?["Authorization"], "Bearer lin_1")
        XCTAssertEqual(token["env"], [:])
        XCTAssertNil(token["preset"], "the server's own shape has none")
        let signIn = CustomizePresetEntry.personal(linear, name: "linear", token: "", fields: [:], signIn: true)
        XCTAssertEqual(signIn["auth"], "oauth")
        XCTAssertEqual(signIn["url"], "https://mcp.linear.app/mcp")
        let brave = CustomizePresetEntry.personal(try XCTUnwrap(CustomizePreset.named("brave-search")), name: "b", token: "k", fields: [:], signIn: false)
        XCTAssertEqual(brave["env"], ["BRAVE_API_KEY": "k"])
        XCTAssertEqual(brave["headers"], [:])
    }

    func testRobloxStudioNeedsAComputerThatHasIt() throws {
        let roblox = try XCTUnwrap(CustomizePreset.named("roblox-studio"))
        XCTAssertEqual(roblox.unavailable(runsPrograms: false, platform: nil), "Only in the desktop app: it runs a program on your computer.")
        XCTAssertEqual(roblox.unavailable(runsPrograms: true, platform: "linux"), "Roblox Studio is only on macOS and Windows.")
        XCTAssertNil(roblox.unavailable(runsPrograms: true, platform: "darwin"))
        XCTAssertNil(CustomizePresetEntry.errors(roblox, token: "", fields: [:], oauth: false).token, "it asks for no token")
        let built = CustomizePresetEntry.token(roblox, name: "roblox", token: "", fields: ["platform": "win32"])
        XCTAssertTrue(built.secrets.isEmpty)
        XCTAssertEqual(built.entry["command"], "${LOCALAPPDATA}\\Roblox\\mcp.bat")
    }
}
