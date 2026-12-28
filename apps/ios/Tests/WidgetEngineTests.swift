import XCTest
import SwiftUI
@testable import Atelier

final class WidgetEngineTests: XCTestCase {
    private struct Server: WidgetServer {
        let answers: @Sendable (String, [String: JSON]) throws -> JSON
        var gone = false
        var signedOut: Bool { gone }
        var account: String?
        func call(_ method: String, _ params: [String: JSON], timeout: Double) async throws -> JSON { try answers(method, params) }
    }
    private static nonisolated let code = """
    widget({ hosts: ["a.example"], refresh: 5, state: { n: 0 }, async load(ctx) { return { said: await ask("hi") } },
      actions: { add(ctx, by) { ctx.state.n += by; }, fail() { throw new Error("no") } }, times: (ctx) => [ctx.now + 60000],
      view: (ctx) => VStack(Text("n " + ctx.state.n), Button({ do: "add", with: 2 }, Text("Add"))) })
    """
    private nonisolated static func engine(_ code: String = code) async throws -> WidgetEngine { try await WidgetEngine(code: code) { prompt, _ in "said \(prompt)" } }
    private nonisolated static func context(_ state: JSON = [:]) -> JSON { ["state": state, "data": nil, "now": .number(Date.now.timeIntervalSince1970 * 1000), "size": "small"] }

    func testDrawsLoadsAndTakesTaps() async throws {
        let widget = try await Self.engine()
        XCTAssertEqual(widget.hosts, ["a.example"]); XCTAssertEqual(widget.refresh, 15); XCTAssertTrue(widget.loads)
        let drawing = try await widget.view(Self.context(["n": 3]))
        XCTAssertEqual(drawing.tree["c"].array.first?["p"]["text"].string, "n 3"); XCTAssertEqual(drawing.times.count, 1)
        let data = try await widget.load(Self.context())
        XCTAssertEqual(data["said"].string, "said hi")
        let end = try await widget.act(Self.context(["n": 1]), "add", with: 2)
        XCTAssertEqual(end.state["n"].int, 3)
        do { _ = try await widget.act(Self.context(), "fail", with: .null); XCTFail() } catch { XCTAssertEqual(error.localizedDescription, "no") }
    }

    func testSaysWhatIsWrong() async {
        do { _ = try await Self.engine("widget({ view: 3 })"); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("view(ctx)")) }
        do { _ = try await Self.engine("nope("); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("SyntaxError")) }
        do { _ = try await Self.engine("widget({ view: () => { while (true) {} } })").view(Self.context()); XCTFail() } catch { XCTAssertTrue(error.localizedDescription.contains("never finished")) }
    }

    func testReadsOnlyTheHostsItNames() {
        XCTAssertNotNil(WidgetWeb.allowed("https://A.example/x?y=1", hosts: ["a.example"]))
        for address in ["http://a.example/", "https://b.example/", "https://a.example:8443/", "https://me:pw@a.example/", "https://a.example.evil.com/", "file:///etc/hosts"] { XCTAssertNil(WidgetWeb.allowed(address, hosts: ["a.example"]), address) }
    }

    func testATapStaysUntilTheServerHasIt() async throws {
        final class Box: @unchecked Sendable { var online = false; var state: String?; var at = 0.0 }
        let box = Box(), folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let answers: @Sendable (String, [String: JSON]) throws -> JSON = { method, params in
            if method == "widgets.ask" { return ["text": "ok"] }
            guard box.online else { throw MobileError.message("offline") }
            if let at = params["stateAt"]?.double, at > box.at { box.at = at; box.state = params["state"]?.string }
            return ["id": "w", "title": "W", "version": 1, "code": .string(Self.code), "state": box.state.map { .string($0) } ?? .null, "stateAt": .number(box.at), "feed": nil, "feedAt": 0]
        }
        box.online = true
        let shelf = WidgetShelf(server: Server(answers: answers), folder: folder)
        let first = await shelf.ready("w", size: "small", width: 158, height: 158)
        XCTAssertEqual(first?.widget.data["said"].string, "ok")
        box.online = false
        try await shelf.tap("w", action: "add", argument: 2); try await shelf.tap("w", action: "add", argument: 2)
        let offline = await shelf.ready("w", size: "small", width: 158, height: 158)
        XCTAssertEqual(offline?.widget.state["n"].int, 4); XCTAssertEqual(offline?.widget.unsent, true)
        box.online = true
        let back = await shelf.ready("w", size: "small", width: 158, height: 158)
        XCTAssertEqual(back?.widget.unsent, false); XCTAssertEqual(box.state, "{\"n\":4}")
        // Signed out: nothing of the person's stays.
        let left = WidgetShelf(server: Server(answers: answers, gone: true), folder: folder)
        let gone = await left.ready("w", size: "small", width: 158, height: 158), kept = await left.kept("w")
        XCTAssertNil(gone); XCTAssertNil(kept)
    }

    /// What the widget's own page says of the conversation while it is worked on.
    @MainActor func testSaysHowTheChangeIsGoing() {
        func talk(_ status: String, _ messages: [JSON], pending: JSON = .null) -> Transcript { Transcript(snapshot: ["session": ["status": .string(status)], "messages": .array(messages), "pending": pending]) }
        func said(_ id: String, _ text: String) -> JSON { ["id": .string(id), "role": "assistant", "parts": [["type": "text", "text": .string(text)]]] }
        let old = said("a1", "Here it is."), ask: JSON = ["id": "u2", "role": "user", "parts": [["type": "text", "text": "Green"]]]
        let writes: JSON = ["id": "a2", "role": "assistant", "parts": [["type": "tool_call", "name": "artifact"]]]
        XCTAssertNil(WidgetBench.says(talk("idle", [old]), here: true, after: nil), "what was said before the page was used is not an answer")
        XCTAssertNil(WidgetBench.says(talk("idle", [old]), here: true, after: "a1"))
        XCTAssertEqual(WidgetBench.says(talk("running", [old, ask]), here: true, after: "a1"), .works("Thinking"))
        XCTAssertEqual(WidgetBench.says(talk("running", [old, ask, writes]), here: true, after: "a1"), .works("Working on the widget"))
        XCTAssertEqual(WidgetBench.says(talk("waiting", [old, ask], pending: ["kind": "question"]), here: true, after: "a1"), .asks)
        XCTAssertEqual(WidgetBench.says(talk("idle", [old, ask, writes, said("a3", "It is **green** now.")]), here: true, after: "a1"), .answered("It is green now."))
        XCTAssertNil(WidgetBench.says(talk("running", [old]), here: false, after: "a1"), "another conversation is open")
    }

    /// Of several changes in one reply, only the last shows the widget; the version is read from the tool's first line.
    @MainActor func testOneCardForAReplyThatCorrectedItself() {
        func step(_ id: String, _ name: String, failed: Bool = false) -> ToolStep { ToolStep(call: ["id": .string(id), "name": "artifact", "input": ["identifier": .string(name)]], result: ["isError": .bool(failed), "content": []]) }
        let first = step("1", "water"), other = step("2", "steps"), second = step("3", "water"), broken = step("4", "steps", failed: true)
        let blocks = [first, other, second, broken].map { TurnBlock.artifact($0.id, $0) }
        XCTAssertTrue(ArtifactCard.superseded("1", first, in: blocks)); XCTAssertFalse(ArtifactCard.superseded("3", second, in: blocks))
        XCTAssertFalse(ArtifactCard.superseded("2", other, in: blocks), "a change that failed made nothing")
        XCTAssertEqual(ArtifactCard.version("Updated artifact \"water\" (version 2).\n\nTried in every size: it works and fits."), 2)
        XCTAssertEqual(ArtifactCard.version("Created artifact \"water\" (version 1)."), 1)
    }

    func testEveryIconHasASymbol() {
        XCTAssertGreaterThan(WidgetIcons.symbols.count, 100)
        for (name, symbol) in WidgetIcons.symbols { XCTAssertNotNil(UIImage(systemName: symbol), "\(name): \(symbol)") }
    }

    /// The guide's own example, drawn: pictures to look at in the results, and proof that nothing stops the drawing.
    @MainActor func testDrawsTheGuidesExample() async throws {
        let guide = try String(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/core/prompts/strings/widget-guide.md"), encoding: .utf8)
        let code = try XCTUnwrap(guide.components(separatedBy: "## Example\n```js\n").last?.components(separatedBy: "```").first)
        let made = try await Self.engine(code)
        for (size, width, height) in [("small", 158.0, 158.0), ("medium", 338, 158), ("large", 338, 354), ("rectangular", 160, 72), ("circular", 72, 72)] {
            var ctx = Self.context(["glasses": 3, "day": "2026-03-09"]).setting("size", .string(size)).setting("today", "2026-03-09")
            ctx = ctx.setting("width", .number(width)).setting("height", .number(height))
            let tree = try await made.view(ctx).tree
            if size == "circular" { XCTAssertEqual(tree["p"]["value"].double, 0.375); XCTAssertEqual(tree["c"].array.count, 1) }
            let picture = ImageRenderer(content: WidgetCanvas(tree: tree, size: size, tap: { _, _ in }).frame(width: width, height: height).background { WidgetGround(tree: tree) })
            picture.scale = 3
            let image = try XCTUnwrap(picture.uiImage)
            XCTAssertEqual(image.size.width, width)
            try image.pngData()?.write(to: URL(filePath: "/tmp/atelier-widget-\(size).png"))
        }
    }

    /// What one account's widgets keep on the phone isn't there for the next account, nor once the widget is deleted.
    func testAWidgetKeepsNothingForAnotherAccount() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let copy: JSON = ["id": "w", "title": "Mine", "version": 1, "code": .string(Self.code), "state": .null, "stateAt": 0, "feed": .null, "feedAt": 0]
        let away: @Sendable (String, [String: JSON]) throws -> JSON = { _, _ in throw URLError(.timedOut) }
        func shelf(_ account: String, _ answers: @escaping @Sendable (String, [String: JSON]) throws -> JSON) -> WidgetShelf { WidgetShelf(server: Server(answers: answers, account: account), folder: folder) }
        let mine = shelf("a") { method, _ in method == "widgets.sync" ? copy : .null }
        _ = await mine.ready("w", size: "small", width: 100, height: 100)
        let still = await shelf("a", away).kept("w"); XCTAssertNotNil(still)
        _ = await shelf("b", away).list()
        let other = await shelf("b", away).kept("w"); XCTAssertNil(other)
        _ = await shelf("b") { method, _ in method == "widgets.sync" ? copy : .null }.ready("w", size: "small", width: 100, height: 100)
        let deleted = shelf("b") { _, _ in throw MobileError.rpc(code: -32000, appCode: "not_found", message: "gone", fix: nil) }
        _ = await deleted.ready("w", size: "small", width: 100, height: 100)
        let left = await deleted.kept("w"); XCTAssertNil(left)
    }
}
