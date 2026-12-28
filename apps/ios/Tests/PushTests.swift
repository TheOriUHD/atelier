import CryptoKit
import UserNotifications
import XCTest
@testable import Atelier

/// Notifications with the app closed, the progress on the lock screen, and the share sheet.
@MainActor final class PushTests: XCTestCase {
    /// Made by the server's own `seal` (packages/core/src/personal/phone-push.ts).
    private let sealed = "2KQrYq2/ZNwU1PRtNiJzdWL9+H4VHIghkHNdrdIh5O3kYJFHW2TeRfcuioXgGBuZMpulks5dQT7Mm81zst7nIDWO6Qq35UOALetM2Ey7NCGo5hV50RTrVHwunNmNoluuG2U1GBBQ9b3UcIcD7Z56vu6r28jZuIY5EnBf5Zcpfizi"

    func testItOpensWhatTheServerSealedAndNothingElse() {
        let key = Data(repeating: 7, count: 32)
        XCTAssertEqual(PhoneNotice.open(sealed, key: key), PhoneNotice(title: "Wärmepumpen 🎉", body: "Run: npm test", sessionId: "s1", mode: "code", permission: "p1", reminder: nil))
        XCTAssertNil(PhoneNotice.open(sealed, key: Data(repeating: 8, count: 32)))
        XCTAssertNil(PhoneNotice.open("bm90IHNlYWxlZA==", key: key))
    }

    func testWithTheAppOpenOnlyOtherChatsAndRemindersShow() {
        XCTAssertEqual(Push.shown(id: "x", pushed: true, session: "a", watching: "a"), [])
        XCTAssertEqual(Push.shown(id: "x", pushed: true, session: "a", watching: "b"), [.banner, .list, .sound])
        XCTAssertEqual(Push.shown(id: "reminder:1", pushed: false, session: nil, watching: "b"), [.banner, .list, .sound])
        XCTAssertEqual(Push.shown(id: "timer", pushed: false, session: nil, watching: nil), [])
    }

    func testAllowAndDenyAreTheAnswersOfTheCard() {
        XCTAssertEqual(JSON.object(Push.answer(session: "s", permission: "p", allow: true)), ["sessionId": "s", "interactionId": "p", "answer": ["behavior": "allow"]])
        XCTAssertEqual(Push.answer(session: "s", permission: "p", allow: false)["answer"], ["behavior": "deny"])
    }

    func testADevelopmentCopyIsReachedThroughApplesOtherService() {
        XCTAssertTrue(Push.isSandbox(profile: Data("x<key>aps-environment</key>\n\t\t<string>development</string>".utf8)))
        XCTAssertFalse(Push.isSandbox(profile: Data("x<key>aps-environment</key><string>production</string>".utf8)))
    }

    func testALinkOpensItsChatAndACodeStaysACode() {
        XCTAssertEqual(AtelierLink.chat(in: AtelierLink.chat("abc-1")!), "abc-1")
        XCTAssertNil(AtelierLink.chat(in: URL(string: "atelier://pair?token=1")!))
        XCTAssertNil(AtelierLink.chat(in: URL(string: "atelier://chat")!))
    }

    // MARK: the lock screen

    private func transcript(_ status: String, _ extra: [String: JSON] = [:]) -> Transcript {
        Transcript(snapshot: .object(["session": ["id": "s", "title": "Heat pumps", "status": .string(status), "temporary": .null], "runStartedAt": 1_000_000,
                                      "todos": [["content": "a", "status": "completed"], ["content": "b", "status": "pending"]]].merging(extra) { $1 }))
    }

    func testOnlyAChatAtWorkForAMomentGoesOnTheLockScreen() {
        let later = Date(timeIntervalSince1970: 1010)
        let live = LiveTasks.state(transcript("running"), now: later)
        XCTAssertEqual(live?.task.title, "Heat pumps")
        XCTAssertEqual(live?.state, .init(phase: "working", done: 1, total: 2, doing: nil))
        XCTAssertEqual(live?.state.steps, "1 of 2")
        XCTAssertEqual(LiveTasks.state(transcript("waiting"), now: later)?.state.line, "Needs your answer")
        XCTAssertNil(LiveTasks.state(transcript("idle"), now: later))
        XCTAssertNil(LiveTasks.state(transcript("running"), now: Date(timeIntervalSince1970: 1001)))
        XCTAssertNil(LiveTasks.state(transcript("running", ["session": ["id": "s", "status": "running", "temporary": "private"]]), now: later))
    }

    func testAChatStartedHereCountsFromWhenTheServerSaysAndIsNamedByWhatWasAsked() {
        var transcript = Transcript(snapshot: ["session": ["id": "s", "status": "idle"], "seq": 0, "messages": [["id": "m", "role": "user", "parts": [["type": "text", "text": "Compare\nheat pumps"]]]]])
        XCTAssertNil(LiveTasks.state(transcript))
        XCTAssertTrue(transcript.apply(["seq": 1, "event": ["type": "status", "status": "running", "runStartedAt": 1_000_000]]))
        let task = LiveTasks.state(transcript)?.task
        XCTAssertEqual(task?.title, "Compare heat pumps")
        XCTAssertEqual(task?.started, Date(timeIntervalSince1970: 1000))
        XCTAssertTrue(transcript.apply(["seq": 2, "event": ["type": "status", "status": "idle"]]))
        XCTAssertNil(LiveTasks.state(transcript))
    }

    /// What the relay sends (deploy/push/src/index.js).
    func testItReadsTheStateAsAppleDeliversIt() throws {
        let state = try JSONDecoder().decode(LiveTask.ContentState.self, from: Data(#"{"phase":"working","done":2,"total":5,"doing":null}"#.utf8))
        XCTAssertEqual(state.line, "Working")
        XCTAssertEqual(try JSONDecoder().decode(LiveTask.ContentState.self, from: Data(#"{"phase":"working","done":0,"total":0,"doing":"run"}"#.utf8)).line, "Running a command")
    }

    func testOnlyThePhonesKeyOpensWhatItIsDoing() throws {
        let key = Data(repeating: 7, count: 32), words = Data(#"{"step":"Reading loop.ts","task":null}"#.utf8)
        let sealed = try XCTUnwrap(AES.GCM.seal(words, using: SymmetricKey(data: key)).combined).base64EncodedString()
        let state = try JSONDecoder().decode(LiveTask.ContentState.self, from: Data(#"{"phase":"working","done":0,"total":0,"doing":"read","sealed":"\#(sealed)"}"#.utf8))
        XCTAssertEqual(state.words(key: key), .init(step: "Reading loop.ts", task: nil))
        XCTAssertEqual(state.words(key: Data(repeating: 8, count: 32)), .init())
        XCTAssertEqual(LiveTask.ContentState(phase: "working", done: 0, total: 0).words(key: key), .init())
        XCTAssertEqual(LiveTasks.follow("s", token: "ab", key: key, state: .null)["key"]?.string, key.base64EncodedString())
        XCTAssertNil(LiveTasks.follow("s", token: "ab", key: nil, state: .null)["key"])
    }

    func testANotificationSaysItsChatAlsoWhenItCouldNotBeOpened() {
        XCTAssertEqual(Push.chat(["sessionId": "a"], thread: "a"), "a")
        XCTAssertEqual(Push.chat(["aps": ["alert": "x"], "sealed": "…"], thread: "b"), "b")
        XCTAssertNil(Push.chat(["aps": ["alert": "x"]], thread: ""))
        XCTAssertNil(Push.chat([:], thread: "timers"), "one the phone made itself has no chat in its thread")
    }

    /// What was in front of the person for a moment isn't new the next time, though they didn't go to its end.
    func testAChatThatWasLookedAtIsReadWhenLeft() async {
        let store = AppStore()
        var told: [JSON] = []
        store.rpc.stub = { method, params in if method == "reading.set" { told.append(params["messageId"] ?? .null) }; return .null }
        func shown() {
            store.selected = "s"; store.connected = true; store.newFrom = "b"
            store.transcript = Transcript(snapshot: ["session": ["id": "s", "status": "idle"], "messages": [["id": "a", "role": "user"], ["id": "b", "role": "assistant"]]])
        }
        shown(); store.glanced = store.opened + 1
        store.newConversation()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(told, [], "it was only passed by")
        shown(); store.glanced = store.opened
        store.newConversation()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(told, ["b"])
        XCTAssertNil(store.newFrom)
    }

    // MARK: the share sheet

    private func provider(_ name: String, _ data: Data, _ ending: String) throws -> NSItemProvider {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString).\(ending)")
        try data.write(to: url)
        let provider = try XCTUnwrap(NSItemProvider(contentsOf: url)); provider.suggestedName = name
        return provider
    }

    func testWhatIsSharedBecomesOneMessageAlsoAfterAFailedTry() async throws {
        try CredentialStore.save("token", server: "https://share.test"); CredentialStore.setCurrent("https://share.test")
        defer { CredentialStore.remove("https://share.test"); CredentialStore.setCurrent(nil) }
        let model = ShareModel()
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 30)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 20, height: 20)) }
        await model.load([try provider("Plan", Data("%PDF-1.4".utf8), "pdf"), try provider("Photo", picture, "png"), NSItemProvider(object: URL(string: "https://example.com/a")! as NSURL)])
        XCTAssertNil(model.problem)
        XCTAssertEqual(model.items.map(\.name), ["Plan.pdf", "Photo.png", "https://example.com/a"])
        XCTAssertNotNil(model.items[1].preview)
        model.text = "Summarise this"
        var calls: [(String, JSON)] = [], fails = true
        model.rpc.stub = { method, params in
            calls.append((method, .object(params)))
            switch method {
            case "files.upload": return ["blob": .string("b-" + params["name"]!.string)]
            case "prefs.get": return ["models": ["chat": "a/mine"]]
            case "models.list": return [["ref": "a/first"], ["ref": "a/mine"]]
            case "sessions.create": return ["id": "new"]
            default: if fails { fails = false; throw MobileError.message("Lost") }; return ["ok": true]
            }
        }
        let first = await model.send(); XCTAssertFalse(first)
        XCTAssertEqual(model.problem, "Lost")
        let second = await model.send(); XCTAssertTrue(second)
        XCTAssertEqual(calls.map(\.0), ["files.upload", "files.upload", "prefs.get", "models.list", "sessions.create", "chat.send", "chat.send"])
        XCTAssertEqual(calls[4].1["model"], "a/mine", "The person's default model")
        XCTAssertEqual(calls[5].1, calls[6].1, "The same message, so the server takes it once")
        XCTAssertEqual(calls[6].1["parts"], [
            ["type": "document", "blob": "b-Plan.pdf", "mime": "application/pdf", "name": "Plan.pdf"],
            ["type": "image", "blob": "b-Photo.png", "mime": "image/png", "name": "Photo.png"],
            ["type": "text", "text": "Summarise this\n\nhttps://example.com/a"],
        ])
    }

    func testTheShareSheetSaysWhatIsMissing() async throws {
        CredentialStore.setCurrent(nil)
        let model = ShareModel()
        XCTAssertEqual(model.problem, "Open Atelier and sign in first.")
        model.text = "x"; XCTAssertFalse(model.canSend)
        let big = FileManager.default.temporaryDirectory.appending(path: "big.bin")
        try Data(count: ShareModel.fileLimit + 1).write(to: big); defer { try? FileManager.default.removeItem(at: big) }
        XCTAssertThrowsError(try model.add(big, type: .data, name: nil))
    }
}
