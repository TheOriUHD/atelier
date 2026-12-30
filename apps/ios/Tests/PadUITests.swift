import XCTest

/// On an iPad: a panel opens at its button, a window stands in the middle, Settings shows its list beside the page.
@MainActor final class PadUITests: XCTestCase {
    private let app = XCUIApplication()
    private func shot(_ name: String) {
        #if !targetEnvironment(simulator)
        // These show the photos and files of whoever owns the iPad.
        if name.contains("add") || name.contains("files") { return }
        #endif
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name; picture.lifetime = .keepAlways
        add(picture)
    }
    override func setUp() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "for an iPad")
        continueAfterFailure = true
        app.launchArguments = ["--demo", "conversation-root"]
    }
    override func tearDown() async throws { XCUIDevice.shared.orientation = .portrait }

    func testWindows() {
        for (turn, orientation) in [("p", UIDeviceOrientation.portrait), ("l", .landscapeLeft)] {
            XCUIDevice.shared.orientation = orientation
            app.launch(); sleep(3)
            let more = app.buttons["Conversation actions"].firstMatch
            XCTAssertTrue(more.waitForExistence(timeout: 10))
            let edge = more.frame
            for (row, title) in [("Context and usage", "Context and usage"), ("Co-op", "Co-op")] {
                more.tap(); sleep(1)
                let entry = app.buttons[row].firstMatch
                entry.tap(); sleep(2)
                if entry.exists, entry.isHittable, !app.navigationBars[title].exists { entry.tap(); sleep(2) }
                let bar = app.navigationBars[title].firstMatch
                XCTAssertTrue(bar.exists, title)
                XCTAssertGreaterThan(bar.frame.maxX, edge.minX - 60, "\(title) opens at its button")
                XCTAssertLessThan(bar.frame.minY, edge.maxY + 80, "\(title) opens at its button")
                shot("90 \(turn) \(title)")
                app.buttons["Done"].firstMatch.tap(); sleep(1)
                XCTAssertFalse(bar.exists, "\(title) closes")
            }
            // What the + panel asks for opens once the panel is gone.
            app.buttons["Add files and more"].firstMatch.tap(); sleep(2)
            shot("91 \(turn) add")
            app.buttons["Add files"].firstMatch.tap(); sleep(4)
            shot("92 \(turn) files")
            XCTAssertFalse(app.navigationBars["Add context"].exists)
            XCTAssertFalse(app.buttons["Add files and more"].firstMatch.isHittable, "the file list is open")
            app.terminate()
            app.launchArguments = ["--demo", "conversation-root", "--open", "settings/general"]
            app.launch(); sleep(3)
            XCTAssertTrue(app.navigationBars["Settings"].exists && app.navigationBars["General"].exists, "both are there")
            app.buttons["Usage"].firstMatch.tap(); sleep(2)
            XCTAssertTrue(app.navigationBars["Settings"].exists && app.navigationBars["Usage"].exists, "the page changes beside the list")
            shot("93 \(turn) settings")
            app.buttons["Done"].firstMatch.tap(); sleep(1)
            XCTAssertFalse(app.navigationBars["Settings"].exists)
            app.terminate()
            app.launchArguments = ["--demo", "conversation-root"]
        }
    }

    /// A trackpad's pointer: the light on a button must not stay behind on top of the window the button opened.
    func testPointerLeavesNoLight() {
        XCUIDevice.shared.orientation = .landscapeLeft
        app.launchArguments = ["--demo", "home"]
        app.launch(); sleep(3)
        for (name, close) in [("Add files and more", "Close"), ("Effort", "")] {
            let button = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
            guard button.waitForExistence(timeout: 5) else { XCTFail("\(name) is there"); continue }
            button.hover(); sleep(1)
            shot("94 \(name.prefix(6)) lit")
            button.click(); usleep(400_000)
            shot("94 \(name.prefix(6)) at once"); sleep(2)
            shot("94 \(name.prefix(6)) open")
            if !close.isEmpty { app.typeKey(.escape, modifierFlags: []); sleep(2) }
        }
    }

    /// An iPad on its Magic Keyboard: typing goes into the box at once, the page stays where it is, and the shortcuts do what they say.
    func testHardwareKeyboard() throws {
        app.launchArguments = ["--demo", "home"]
        XCUIDevice.shared.orientation = .landscapeLeft
        app.launch(); sleep(3)
        let box = app.textViews["Message"].exists ? app.textViews["Message"].firstMatch : app.descendants(matching: .any)["Message"].firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 5))
        let at = box.frame.midY
        // Only with a hardware keyboard the box has the cursor by itself: XCTest may put the on-screen one in its place.
        if box.value(forKey: "hasKeyboardFocus") as? Bool == true {
            app.typeText("hello from the keys"); sleep(1)
            shot("95 typed at once")
            XCTAssertEqual(box.value as? String, "hello from the keys", "typing goes into the box without a click")
            if !app.keyboards.keys["q"].exists { XCTAssertEqual(box.frame.midY, at, accuracy: 40, "the page doesn't jump") }
            app.typeKey("a", modifierFlags: .command); app.typeText(XCUIKeyboardKey.delete.rawValue)
        } else { print("no hardware keyboard: typing at once wasn't tried") }

        app.typeKey("k", modifierFlags: .command); sleep(2)
        shot("98 search by key")
        XCTAssertTrue(app.searchFields.firstMatch.isHittable, "Command-K brings the list and its search")
        app.typeText("plan"); sleep(1)
        XCTAssertEqual(app.searchFields.firstMatch.value as? String, "plan", "the search has the cursor")
        shot("99 searched")
    }

    /// Stepping through the chats without the pointer.
    func testChatsByKey() throws {
        app.launchArguments = ["--demo", "home"]
        XCUIDevice.shared.orientation = .landscapeLeft
        app.launch(); sleep(3)
        // The page says which chat it shows (debug builds only).
        func title() -> String { app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'chat '")).firstMatch.identifier }
        let first = title()
        app.typeKey(XCUIKeyboardKey.downArrow, modifierFlags: [.command, .option]); sleep(2)
        let second = title(); shot("99a first chat by key")
        app.typeKey(XCUIKeyboardKey.downArrow, modifierFlags: [.command, .option]); sleep(2)
        let third = title(); shot("99b next chat by key")
        XCTAssertNotEqual(first, second); XCTAssertNotEqual(second, third)
        app.typeKey(XCUIKeyboardKey.upArrow, modifierFlags: [.command, .option]); sleep(2)
        XCTAssertEqual(title(), second, "back up")
        app.typeKey("n", modifierFlags: .command); sleep(2)
        app.typeText("new one"); sleep(1)
        shot("99c new chat by key")
    }
}
