import XCTest

/// The app on an iPhone as someone uses it: every screen, and what the fingers do there. Demo data only, so it can run on a
/// person's own phone (`realphone.sh`); not part of the usual run.
@MainActor final class PhoneWalkUITests: XCTestCase {
    private var app = XCUIApplication()

    override func setUp() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "for an iPhone")
        continueAfterFailure = true
    }
    override func tearDown() async throws { XCUIDevice.shared.orientation = .portrait }

    private func shot(_ name: String) {
        #if !targetEnvironment(simulator)
        // These show the photos and files of whoever owns the phone.
        if name.contains("add") || name.contains("files") { return }
        #endif
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name; picture.lifetime = .keepAlways
        add(picture)
    }
    private func open(_ arguments: String) {
        app = XCUIApplication()
        app.launchArguments = arguments.split(separator: " ").map(String.init) + ["-AppleLocale", "en_US", "-AppleLanguages", "(en)"]
        app.launch(); sleep(2)
    }
    private func button(_ start: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch }
    @discardableResult private func tap(_ start: String, _ wait: UInt32 = 1) -> Bool {
        let target = button(start)
        guard target.waitForExistence(timeout: 3), target.isHittable else { shot("MISSING \(start)"); return false }
        target.tap(); sleep(wait); return true
    }
    private var box: XCUIElement { app.textViews["Message"].exists ? app.textViews["Message"].firstMatch : app.descendants(matching: .any)["Message"].firstMatch }
    private func drag(_ from: (CGFloat, CGFloat), _ to: (CGFloat, CGFloat), slow: Bool = false) {
        let a = app.coordinate(withNormalizedOffset: CGVector(dx: from.0, dy: from.1)), b = app.coordinate(withNormalizedOffset: CGVector(dx: to.0, dy: to.1))
        a.press(forDuration: 0.05, thenDragTo: b, withVelocity: slow ? .slow : .fast, thenHoldForDuration: 0)
        sleep(1)
    }

    /// The first minute: the start page, the list, swiping between them, search, a chat.
    func test1FirstMinute() {
        open("--demo launch"); shot("01 start")
        box.tap(); sleep(1); shot("02 start keyboard")
        app.typeText("Plan a weekend in Lisbon\nwith two kids\nand little walking"); sleep(1); shot("03 start typed")
        tap("Add files and more"); shot("04 start add"); app.swipeDown(velocity: .fast); sleep(1)
        open("--demo launch"); tap("Model"); shot("05 start model"); app.swipeDown(velocity: .fast); sleep(1)
        tap("Effort"); shot("06 start effort"); app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap(); sleep(1); shot("07 effort closed")
        tap("Temporary chat"); shot("08 start temporary")
        open("--demo home"); shot("10 list")
        app.swipeUp(); sleep(1); shot("11 list scrolled"); app.swipeDown(); sleep(1)
        drag((0.5, 0.35), (0.5, 0.75), slow: true); shot("12 list pulled down")
        open("--demo home"); let row = app.staticTexts["Trip to Lisbon in March"].firstMatch
        if row.waitForExistence(timeout: 3) {
            row.swipeLeft(); sleep(1); shot("13 row swiped left"); 
            open("--demo home")
            app.staticTexts["Trip to Lisbon in March"].firstMatch.press(forDuration: 1.0); sleep(1); shot("15 row held")
        }
        open("--demo home --open home/search"); shot("16 search")
        open("--demo code"); shot("17 code list")
        open("--demo code --open home/newcode"); shot("18 code start"); app.textViews.firstMatch.tap(); sleep(1); shot("19 code start keyboard"); app.typeText("Fix the flaky test"); sleep(1); shot("19 code start typed")
    }

    /// A chat: scrolling, the keyboard, holding a message, editing it, going back with a swipe, tilting the phone.
    func test2Chat() {
        open("--demo conversation-root"); shot("20 chat")
        app.swipeDown(); sleep(1); shot("21 chat scrolled up"); app.swipeUp(); sleep(1)
        box.tap(); sleep(1); shot("22 chat keyboard")
        app.typeText("And the other three tests?"); sleep(1); shot("23 chat typed")
        app.swipeDown(); sleep(1); shot("24 keyboard swiped away")
        open("--demo conversation-root"); app.swipeDown(); app.swipeDown(); sleep(1)
        let own = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'The health endpoint test'")).firstMatch
        if own.exists { own.press(forDuration: 1.0); sleep(1); shot("25 own message held"); if tap("Edit", 2) { shot("26 editing"); app.typeText(" Please be quick."); sleep(1); shot("27 edited") } } else { shot("MISSING own message") }
        open("--demo conversation-root"); tap("Conversation actions"); shot("28 chat menu"); app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.9)).tap(); sleep(1)
        drag((0.01, 0.5), (0.85, 0.5)); shot("29 swiped back")
        open("--demo conversation-root"); XCUIDevice.shared.orientation = .landscapeLeft; sleep(2); shot("30 chat tilted"); box.tap(); sleep(1); shot("31 chat tilted keyboard"); XCUIDevice.shared.orientation = .portrait; sleep(2); shot("32 upright again")
        for (n, page) in ["usage", "sidechats", "coop", "effort", "artifacts", "voice", "voice-long", "suggestion"].enumerated() { open("--demo conversation-root --open conversation/\(page)"); shot("4\(n) chat \(page)") }
    }

    /// What a chat can show and ask.
    func test3Kinds() {
        for state in ["permission", "question", "plan", "media", "cards", "cards2", "cards3", "tools", "errors", "queued", "long", "rtl", "elicitation", "reply-math", "reply-diagram", "reply-files", "reply-quiz", "reply-text", "reply-visual"] {
            open("--demo conversation-root --state \(state)"); shot("50 \(state)")
            if ["cards", "cards2", "cards3", "long", "question", "plan", "media", "reply-text"].contains(state) { app.swipeDown(); sleep(1); shot("51 \(state) up") }
        }
        open("--demo steps --expand-runs 1"); shot("52 steps")
        open("--demo past-error"); shot("53 error")
    }

    /// The pages beside the chats.
    func test4Pages() {
        for page in ["projects", "project", "artifacts", "scheduled", "images", "archived", "groups", "decide"] { open("--demo home --open home/\(page)"); shot("60 \(page)"); if ["project", "scheduled"].contains(page) { app.swipeUp(); sleep(1); shot("61 \(page) down") } }
        open("--demo home --open home/artifacts --artifact ar-react"); sleep(2); shot("62 artifact")
        open("--demo home --open home/scheduled --sheet schedule"); shot("63 schedule"); app.swipeUp(); sleep(1); shot("64 schedule down")
        open("--demo home --open home/scheduled --sheet practice"); shot("65 practice")
        for page in ["files", "changes", "git", "terminal", "plan", "tasks", "checkpoints", "folder", "stats", "newloop", "ssh-connection", "repos"] { open("--demo conversation-root --open code/\(page)"); shot("66 code \(page == "files" ? "tree" : page)") }
        open("--demo signin"); shot("68 signin")
    }

    private func settings(_ pages: String) {
        open("--demo settings"); shot("70 settings"); app.swipeUp(); sleep(1); shot("71 settings down")
        for page in pages.split(separator: " ") { open("--demo conversation-root --open settings/\(page)"); shot("72 set \(page)"); app.swipeUp(); sleep(1); shot("73 set \(page) down") }
    }
    func test5Settings() { settings("general account privacy memory usage code folders cloud yourModels onDevice personalConnectors skills prompts plugins") }
    func test6Admin() { settings("help providers media models decisions capabilities adminCode connectors secrets users limits server activity") }

    /// Out of a chat with the finger: from the edge, and from the middle of the page.
    func test7Back() {
        for (n, from) in [CGFloat(0.0), 0.3].enumerated() {
            open("--demo home"); app.staticTexts["Trip to Lisbon in March"].firstMatch.tap(); sleep(2); shot("80 opened \(n)")
            drag((from, 0.45), (0.95, 0.45), slow: true); shot("81 back \(n)")
            XCTAssertTrue(app.staticTexts["Projects"].firstMatch.isHittable, "back to the list from \(from)")
        }
    }
    /// Only what was changed: the title, the arrow, the buttons of the message box, the search field, the summary.
    func test8Again() {
        open("--demo conversation-root"); shot("90 chat"); app.swipeDown(); sleep(1); shot("90 chat up")
        open("--demo home"); shot("91 list"); open("--demo home --open home/artifacts"); shot("91 artifacts")
        open("--demo conversation-root --open code/tasks"); shot("92 tasks"); open("--demo conversation-root --open settings/folders"); shot("93 folders")
        open("--demo conversation-root --state notices")
        let line = button("Earlier messages were summarized")
        for _ in 0..<4 where !line.isHittable { app.swipeDown(); sleep(1) }
        shot("94 summarized"); if tap("Earlier messages were summarized") { shot("95 summary"); app.swipeUp(); sleep(1); shot("96 summary down"); tap("Done"); shot("97 closed") }
    }
}
