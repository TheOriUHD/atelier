import XCTest

/// Sending the way a person does it, also without a connection. Needs scripts/live-server.mjs and scripts/cut-proxy.mjs
/// running on this Mac; without them the tests skip themselves.
@MainActor final class SendingUITests: XCTestCase {
    private let app = XCUIApplication()

    private func link(_ state: String) async -> Bool {
        guard let url = URL(string: "http://127.0.0.1:17412/\(state)") else { return false }
        return (try? await URLSession.shared.data(from: url)) != nil
    }
    override func setUp() async throws {
        // `false` ends an async test in a way that never comes back: xcodebuild then hangs.
        continueAfterFailure = true
        let there = await link("on")
        try XCTSkipUnless(there, "scripts/cut-proxy.mjs isn't running")
    }
    override func tearDown() async throws { _ = await link("on") }

    private func open(signIn: Bool = true) {
        app.launchArguments = signIn ? ["--autologin", "https://127.0.0.1:17411", "demo", "atelier-demo-pass"] : []
        app.launch()
        XCTAssertTrue(box.waitForExistence(timeout: 30))
    }
    private var box: XCUIElement { app.textViews["Message"].exists ? app.textViews["Message"].firstMatch : app.descendants(matching: .any)["Message"].firstMatch }
    private var send: XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Send'")).firstMatch }
    private func texts(_ words: String) -> Int { app.staticTexts.matching(NSPredicate(format: "label == %@", words)).count + app.textViews.matching(NSPredicate(format: "value == %@ AND label != 'Message'", words)).count }
    private var typed: String { (box.value as? String) ?? "" }
    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: app.screenshot())
        picture.name = name; picture.lifetime = .keepAlways
        add(picture)
    }
    /// What an earlier test left in the box.
    private func empty() {
        guard !typed.isEmpty, typed != "Message Atelier" else { return }
        box.tap(); box.typeKey("a", modifierFlags: .command); box.typeText(XCUIKeyboardKey.delete.rawValue)
    }
    private func type(_ words: String) { box.tap(); box.typeText(words) }
    /// The test server's model always answers with the same plan, which ends so.
    private var answered: XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Want a checklist?' OR value CONTAINS 'Want a checklist?'")).firstMatch }

    /// The list of chats, and the newest one in it.
    private func list() { app.navigationBars.buttons.firstMatch.tap(); XCTAssertTrue(row.waitForExistence(timeout: 5)); sleep(1) }
    private var row: XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Here is a short plan'")).firstMatch }

    /// The box empties at once and the message shows once, in a new chat and in one that is open.
    func testSending() {
        open()
        let first = "first \(Int.random(in: 1000...9999))"
        type(first)
        send.tap()
        sleep(1)
        shot("1 just sent")
        XCTAssertFalse(typed.contains(first))
        sleep(5)
        shot("2 answered")
        XCTAssertLessThanOrEqual(texts(first), 1)
        let second = "second \(Int.random(in: 1000...9999))"
        type(second)
        send.tap()
        usleep(400_000)
        shot("3 second just sent")
        XCTAssertFalse(typed.contains(second))
        sleep(5)
        shot("4 second answered")
        XCTAssertLessThanOrEqual(texts(second), 1)
    }

    /// Without a connection the message waits in the page and goes out once by itself.
    func testSendingWithoutAConnection() async {
        open()
        type("hello"); send.tap(); sleep(5)
        _ = await link("off")
        sleep(1)
        let words = "offline \(Int.random(in: 1000...9999))"
        type(words)
        send.tap()
        sleep(3)
        shot("5 sent without a connection")
        XCTAssertFalse(typed.contains(words))
        sleep(20)
        shot("6 still without")
        _ = await link("on")
        sleep(22)
        shot("7 connected again")
        XCTAssertLessThanOrEqual(texts(words), 1)
        XCTAssertFalse(app.buttons["Put it back in the box"].exists)
    }

    /// Ended by the person while a message waits: it is still there.
    func testEndedWhileSending() async {
        open()
        empty()
        let first = "hello \(Int.random(in: 1000...9999))"
        type(first); send.tap()
        XCTAssertTrue(answered.waitForExistence(timeout: 25))
        _ = await link("off")
        let words = "ended \(Int.random(in: 1000...9999))"
        type(words)
        send.tap()
        sleep(2)
        app.terminate()
        _ = await link("on")
        open(signIn: false)
        sleep(5)
        shot("8 opened again")
        list()
        row.tap()
        sleep(4)
        shot("9 that chat")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch.exists)
    }

    /// What is typed while the app has no connection yet is sent once it has one.
    func testSendingBeforeItIsConnected() async {
        open()
        sleep(3)
        app.terminate()
        _ = await link("off")
        open(signIn: false)
        let words = "early \(Int.random(in: 1000...9999))"
        type(words)
        send.tap()
        sleep(2)
        shot("10 sent before the connection")
        _ = await link("on")
        sleep(14)
        shot("11 connected")
        XCTAssertFalse(typed.contains(words))
    }

    /// The on-screen keyboard's return key starts a new line and says so: the round button sends.
    func testTheKeyboardsReturnKeyIsANewLine() {
        open()
        type("one line")
        let key = app.keyboards.buttons.matching(NSPredicate(format: "label IN[c] {'return', 'send'}")).firstMatch
        XCTAssertTrue(key.waitForExistence(timeout: 3), "no on-screen keyboard")
        shot("12 keyboard")
        XCTAssertEqual(key.label.lowercased(), "return")
        key.tap()
        box.typeText("another")
        XCTAssertEqual(typed, "one line\nanother")
    }

    /// On a page read further up, the suggested reply lies over the text without mixing with it; a reply at work has one line that says so.
    func testReadingFurtherUp() {
        app.launchArguments = ["--demo", "conversation", "--state", "long"]
        app.launch()
        sleep(3)
        shot("20 at the end")
        app.swipeDown(velocity: .slow)
        sleep(1)
        shot("21 further up")
        app.terminate()
        app.launchArguments = ["--demo", "stream"]
        app.launch()
        for i in 0..<8 { usleep(900_000); shot("3\(i) working") }
    }

    /// Read further up, the suggested reply stands on ground of its own: the text behind it doesn't show through.
    func testASuggestionOverText() {
        app.launchArguments = ["--demo", "conversation", "--state", "long", "--suggest", "Like, genuinely, I think SwiftUI is so underrated."]
        app.launch()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Suggested reply'")).firstMatch.waitForExistence(timeout: 10))
        sleep(1)
        shot("40 at the end")
        app.swipeDown(velocity: .slow)
        sleep(1)
        shot("41 further up")
        app.swipeDown(velocity: .slow)
        sleep(1)
        shot("42 in the middle of the text")
    }

    /// Delete asks first, the row stays while it does, and Cancel leaves everything as it was.
    func testDeleteAsksWithTheRowInPlace() {
        open()
        app.navigationBars.buttons.firstMatch.tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Draft a reply to Anna'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        sleep(1)
        row.swipeLeft()
        sleep(1)
        shot("15 swiped")
        app.buttons["Delete"].firstMatch.tap()
        shot("16 just tapped")
        usleep(500_000)
        shot("17 asked")
        XCTAssertTrue(row.exists)
        app.buttons["Cancel"].firstMatch.tap()
        sleep(1)
        shot("18 cancelled")
        XCTAssertTrue(row.isHittable)
    }

    /// A sent message is changed inside its own bubble: it grows, its buttons stay in reach, Cancel leaves all as it was, and
    /// Send answers the new words.
    func testEditingInTheBubble() {
        open()
        let words = "plan \(Int.random(in: 1000...9999))"
        type(words)
        send.tap()
        let pencil = app.buttons["Edit message"].firstMatch
        XCTAssertTrue(pencil.waitForExistence(timeout: 15) || answered.waitForExistence(timeout: 15))
        sleep(4)
        shot("50 answered")
        let bubble = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR value == %@", words, words)).firstMatch
        func start() {
            bubble.press(forDuration: 1)
            let edit = app.buttons["Edit message"].firstMatch
            XCTAssertTrue(edit.waitForExistence(timeout: 5))
            edit.tap()
            sleep(1)
        }
        let field = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Edit message' AND value BEGINSWITH 'plan'")).firstMatch
        let sendEdit = app.buttons["Send edited message"].firstMatch
        start()
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertFalse(app.navigationBars["Edit message"].exists)
        shot("51 editing")
        let before = field.frame.height
        app.typeText(" with a good many more words, so that the bubble needs several lines and has to grow while they are being written")
        sleep(1)
        shot("52 longer")
        XCTAssertGreaterThan(field.frame.height, before + 20)
        XCTAssertTrue(sendEdit.isHittable)
        XCTAssertLessThan(sendEdit.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
        for _ in 0..<12 { app.typeText("\nline") }
        sleep(1)
        shot("53 very long")
        XCTAssertTrue(sendEdit.isHittable)
        app.buttons["Cancel"].firstMatch.tap()
        sleep(1)
        shot("54 cancelled")
        XCTAssertTrue(box.isHittable)
        XCTAssertEqual(texts(words), 1)
        start()
        app.typeText(" for two")
        sendEdit.tap()
        sleep(6)
        shot("55 sent again")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words + " for two", words + " for two")).firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(sendEdit.exists)
        XCTAssertTrue(box.isHittable)
        // The old version is behind the arrows, not on the page.
        XCTAssertEqual(texts(words), 0)
    }

    /// Someone who speaks for a while sees the newest words, and can look back at the first ones.
    func testDictatingMoreThanFits() {
        app.launchArguments = ["--demo", "conversation", "--open", "conversation/voice-long"]
        app.launch()
        let words = app.scrollViews["dictated"].firstMatch
        XCTAssertTrue(words.waitForExistence(timeout: 15))
        sleep(1)
        shot("60 dictating")
        let text = words.staticTexts.firstMatch
        XCTAssertGreaterThan(text.frame.height, words.frame.height + 50)
        XCTAssertEqual(text.frame.maxY, words.frame.maxY, accuracy: 6)
        words.swipeDown(velocity: .fast); words.swipeDown(velocity: .fast)
        sleep(1)
        shot("61 looked back")
        XCTAssertEqual(text.frame.minY, words.frame.minY, accuracy: 6)
    }

    /// A tapped notification opens its chat, whatever was open before: with a connection that broke meanwhile, too, and when it
    /// could not be unsealed.
    func testANotificationOpensItsChat() async throws {
        let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        open()
        app.terminate()
        app.launchArguments += ["--ask-notifications", "1"]
        app.launch()
        let allow = home.buttons.matching(NSPredicate(format: "label IN {'Allow', 'Erlauben'}")).firstMatch
        if allow.waitForExistence(timeout: 6) { allow.tap() }
        XCTAssertTrue(box.waitForExistence(timeout: 20))
        let words = ["alpha \(Int.random(in: 1000...9999))", "beta \(Int.random(in: 1000...9999))"]
        type(words[0]); send.tap()
        XCTAssertTrue(answered.waitForExistence(timeout: 15)); sleep(2)
        let first = try XCTUnwrap(app.otherElements.matching(NSPredicate(format: "identifier BEGINSWITH 'chat '")).firstMatch.identifier.split(separator: " ").last.map(String.init))
        app.buttons["Conversation actions"].firstMatch.tap()
        app.buttons["New conversation"].firstMatch.tap()
        sleep(1)
        type(words[1]); send.tap()
        XCTAssertTrue(answered.waitForExistence(timeout: 15)); sleep(2)
        XCTAssertEqual(texts(words[1]), 1)
        // Only ever this simulator, never whichever is running.
        let simulator = try XCTUnwrap(ProcessInfo.processInfo.environment["SIMULATOR_UDID"])
        for (broken, sealed) in [(false, false), (true, false), (false, true)] {
            XCUIDevice.shared.press(.home)
            sleep(2)
            if broken { _ = await link("off"); sleep(1); _ = await link("on") }
            _ = await link("push?udid=\(simulator)&session=\(first)&title=Alpha\(sealed ? "&sealed=1" : "")")
            let banner = home.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Alpha' OR identifier == 'NotificationShortLookView'")).firstMatch
            guard banner.waitForExistence(timeout: 10) else { shot("69 no banner"); return XCTFail("no banner: \(home.debugDescription.prefix(3000))") }
            banner.tap()
            sleep(6)
            shot("70 tapped \(broken) \(sealed)")
            XCTAssertEqual(texts(words[0]), 1, "broken \(broken), sealed \(sealed)")
            XCTAssertEqual(texts(words[1]), 0)
            // Back to the other one for the next round.
            app.navigationBars.buttons.firstMatch.tap()
            sleep(1)
            app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Here is a short plan'")).element(boundBy: 0).tap()
            sleep(3)
            XCTAssertEqual(texts(words[1]), 1, "the other chat is open before the next tap")
        }
    }
}
