import XCTest
@testable import Atelier

/// The same sentences as packages/client/src/tools.test.ts and activity.test.ts expect.
@MainActor final class ToolWordsTests: XCTestCase {
    private func call(_ name: String, _ input: JSON = [:]) -> JSON { ["type": "tool_call", "id": .string(UUID().uuidString), "name": .string(name), "input": input] }
    private func text(_ value: String) -> JSON { ["type": "text", "text": .string(value)] }
    private func message(_ id: String, _ role: String, _ parts: [JSON], kind: String = "normal") -> JSON { ["id": .string(id), "role": .string(role), "kind": .string(kind), "parts": .array(parts)] }

    func testARunIsSummedUpInWords() {
        let calls = [call("Read", ["file_path": "/p/a.ts"]), call("Read", ["file_path": "/p/b.ts"]), call("Grep", ["pattern": "x"]), call("Glob", ["pattern": "*"]), call("Bash", ["command": "ls"])]
        XCTAssertEqual(ToolWords.phrases(calls), ["read 2 files", "searched the code 2 times", "ran a command"])
        XCTAssertEqual(ToolWords.sentence(["a", "b", "c", "d"]), "A, b, c, d")
        XCTAssertEqual(ToolWords.sentence(["a", "b", "c", "d", "e"]), "A, b, c and 2 more")
        XCTAssertEqual(ToolWords.phrases([call("mcp__github__list_issues"), call("mcp__github__get_issue")]), ["used GitHub 2 times"])
        XCTAssertEqual(ToolWords.phrases([call("MemorySearch"), call("MemoryView")]), ["looked at memories"])
        XCTAssertEqual(ToolWords.phrases([call("Browser", ["action": "read"]), call("WebFetch")]), ["read 2 pages"])
    }

    func testOneStepSaysWhatCameBack() {
        XCTAssertEqual(ToolWords.words(call("Grep", ["pattern": "foo"]), result: "3 matching lines in 2 files\n\na").meta, "3 matches in 2 files")
        XCTAssertEqual(ToolWords.words(call("Glob", ["pattern": "*.x"]), result: "No files found").meta, "no files")
        XCTAssertEqual(ToolWords.words(call("Read", ["file_path": "/p/src/a.ts"]), result: "    1\tone\n    2\ttwo", root: "/p").meta, "2 lines")
        XCTAssertEqual(ToolWords.words(call("SendMessage", ["to": "parent"])).verb, "Messaged the parent session")
        XCTAssertEqual(ToolWords.running(call("Read", ["file_path": "/p"]), root: "/p"), "Looking through the folder")
    }

    func testCommandsThatEndBadlyHaveFailed() {
        let step = { (output: String) in ToolStep(call: self.call("Bash", ["command": "x"]), result: ["type": "tool_result", "content": [self.text(output)]]) }
        XCTAssertTrue(step("oops\n\nExit code 1.").failed)
        XCTAssertFalse(step("fine\n\nExit code 0.").failed)
        XCTAssertFalse(step("fine").failed)
        XCTAssertEqual(ToolWords.ending("(no output)\n\nExit code 2.").output, "")
    }

    func testAnEditCountsOnlyWhatChanged() {
        let edit = ToolWords.changed(call("Edit", ["old_string": "a\nb\nc", "new_string": "a\nB\nB2\nc"]))
        XCTAssertEqual(edit.added, 2); XCTAssertEqual(edit.removed, 1)
        XCTAssertEqual(ToolWords.changed(call("Write", ["content": "1\n2\n"])).added, 2)
    }

    func testThinkingToolsAndNoticesAreOneRun() {
        let turns = Turn.build([
            message("u", "user", [text("Go")]),
            message("a1", "assistant", [["type": "thinking", "text": "First this.\nThen that."], call("Read", ["file_path": "/a"])]),
            message("n", "user", [["type": "context", "text": "x", "notice": ["kind": "terminal", "title": "Terminal 1", "command": "make", "state": "finished"]]], kind: "context"),
            message("a2", "assistant", [call("Bash", ["command": "ls"]), text("Done")]),
        ])
        XCTAssertEqual(turns.count, 2)
        guard case .work(_, let steps) = turns[1].blocks[0] else { return XCTFail("one run") }
        XCTAssertEqual(steps.count, 4)
        XCTAssertEqual(turns[1].blocks.count, 2)
    }

    func testACheckFoldsTheReplyItReplaced() {
        let turns = Turn.build([
            message("u", "user", [text("Go")]),
            message("a1", "assistant", [text("All done")]),
            message("n", "user", [["type": "context", "text": "x", "notice": ["kind": "continued", "reason": "Tests are missing"]]], kind: "context"),
            message("a2", "assistant", [text("Now it is")]),
        ])
        XCTAssertEqual(turns[1].plainText, "Now it is")
        guard case .work(_, let steps) = turns[1].blocks[0], case .notice(_, _, let report) = steps[0] else { return XCTFail("a step") }
        XCTAssertEqual(report, "All done")
    }

    func testOnlyTheLastCardOfTheSameThingsStays() {
        func show(_ id: String, _ kind: String, _ name: String, _ url: String) -> JSON { ["type": "tool_call", "id": .string(id), "name": "Show", "input": ["kind": .string(kind), "items": [["name": .string(name), "url": .string(url)]]]] }
        let turns = Turn.build([
            message("u", "user", [text("Which one?")]),
            message("a1", "assistant", [text("Take the Pro."), show("s1", "products", "Pro", "https://shop.example/pro")]),
            message("a2", "assistant", [text("It arrives today.")]),
            message("n", "user", [["type": "context", "text": "x", "notice": ["kind": "continued", "reason": "Look at its page"]]], kind: "context"),
            message("a3", "assistant", [text("Still the Pro."), show("s2", "products", "Pro 13", "https://shop.example/pro?th=1"), show("s3", "places", "Pro", "")]),
            message("a4", "assistant", [text("Checked.")]),
        ])
        let kinds = turns[1].blocks.map { switch $0 { case .work: "work"; case .text: "text"; case .shown(_, let step): step.call["id"].string; default: "other" } }
        XCTAssertEqual(kinds, ["work", "text", "s2", "s3", "text"])
        guard case .work(_, let steps) = turns[1].blocks[0], steps.count == 2, case .notice(_, _, let report) = steps[1] else { return XCTFail("the card and the check are steps") }
        XCTAssertEqual(report, "Take the Pro.\n\nIt arrives today.")
    }

    private func error(_ id: String) -> JSON { message(id, "assistant", []).setting("error", ["code": "provider_error", "message": "The provider gave up"]) }
    private func shape(_ turns: [Turn]) -> [String] {
        turns.filter { $0.role == .assistant }.flatMap(\.blocks).map {
            switch $0 {
            case .work(_, let steps): steps.map { if case .error = $0 { "error" } else { "step" } }.joined(separator: "+")
            case .failure: "red"
            default: "other"
            }
        }
    }

    func testAnErrorFoldsOnceTheChatWentOn() {
        let ran = message("a1", "assistant", [call("Bash", ["command": "ls"])]), asked = message("u", "user", [text("Go")]), more = message("u2", "user", [text("continue")])
        XCTAssertEqual(shape(Turn.build([asked, ran, error("a2")])), ["step", "red"], "still the last thing")
        XCTAssertEqual(shape(Turn.build([asked, ran, error("a2"), more])), ["step+error"])
        XCTAssertEqual(shape(Turn.build([asked, ran, error("a2"), message("a3", "assistant", [call("Read", ["file_path": "/a"])])])), ["step+error+step"])
        XCTAssertEqual(shape(Turn.build([asked, error("a1"), error("a2")])), ["error", "red"], "only the first is in the past")
    }

    func testAStepSaysWhatItIsFor() {
        let read = call("Read", ["file_path": "/a/cart.ts", "step_purpose": "\"Checking how the cart\n rounds prices.\""])
        XCTAssertEqual(StepLine.of(read), "Checking how the cart rounds prices")
        XCTAssertEqual(ToolWords.running(read), "Checking how the cart rounds prices")
        XCTAssertNotEqual(ToolWords.running(read, asking: true), "Checking how the cart rounds prices", "a question to the person comes first")
        XCTAssertEqual(StepLine.of(call("Bash", ["command": "ls", "description": "List the files"])), "List the files")
        XCTAssertNil(StepLine.of(call("Read", ["file_path": "/a", "step_purpose": " … "])))
        XCTAssertEqual(StepLine.of(call("Read", ["step_purpose": .string(String(repeating: "a", count: 300))]))?.count, 120)
        XCTAssertEqual(StepLine.bare(call("Bash", ["command": "ls", "description": "List", "step_purpose": "x"]))["input"], ["command": "ls"])
        let two = ["1", "2", "3"].map { id in call("Read", ["step_purpose": id == "3" ? "Naming them" : "Looking at the pictures"]).setting("id", .string(id)) }
        XCTAssertEqual(StepLine.rows(two), ["1": "Looking at the pictures", "3": "Naming them"])
    }

    func testABlockedCallSaysWhy() {
        XCTAssertEqual(ToolWords.autoBlockReason("Auto mode blocked this action: [Force push]: rewrites main on the remote. Don't reach the same result another way. Take a safer approach."), "rewrites main on the remote.")
        XCTAssertNil(ToolWords.autoBlockReason("Exit code 1."))
    }

    func testMemoriesAreRead() {
        let step = ToolStep(call: call("MemorySearch"), result: ["type": "tool_result", "isError": false, "content": [text("2 memories\n- id: m1 | people | Beans\n  Likes beans\n- id: m2 | work | Job")]])
        XCTAssertEqual(MemoryStepView.hits(step), [.init(id: "m1", title: "Beans", detail: "Likes beans"), .init(id: "m2", title: "Job", detail: "")])
    }

    func testPhasesSayMoreTheLongerTheyTake() {
        XCTAssertEqual(RunPhase.text("loading", seconds: 3), "Loading the model")
        XCTAssertEqual(RunPhase.text("loading", seconds: 25), "Still loading the model, a large one takes a while")
        XCTAssertNil(RunPhase.text("", seconds: 3))
        XCTAssertEqual(RunPhase.tokens(3240), "3.2k"); XCTAssertEqual(RunPhase.tokens(200_000), "200k")
    }

    func testAFinishedReplyIsSettled() {
        XCTAssertTrue(ConversationView.finishedReply([message("a", "assistant", [])], ["a": "end"]))
        XCTAssertFalse(ConversationView.finishedReply([message("a", "assistant", [])], ["a": "tool_use"]))
        XCTAssertFalse(ConversationView.finishedReply([message("a", "assistant", []), message("u", "user", [])], ["a": "end"]))
    }
}
