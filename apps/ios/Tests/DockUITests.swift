import XCTest

/// How a conversation ends at the message box: nothing of it shows around or under the box, whatever stands above it.
@MainActor final class DockUITests: XCTestCase {
    func testTheChatGoesBehindTheBox() {
        continueAfterFailure = true
        for (name, demo, open) in [("plain", "conversation", ""), ("suggestion", "conversation", "conversation/suggestion"), ("effort", "conversation", "conversation/effort"), ("voice", "conversation", "conversation/voice")] {
            let app = XCUIApplication()
            app.launchArguments = ["--demo", demo] + (open.isEmpty ? [] : ["--open", open])
            app.launch()
            sleep(4)
            let page = app.windows.firstMatch
            let from = page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)), to = page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62))
            from.press(forDuration: 0.05, thenDragTo: to)
            sleep(2)
            let picture = XCTAttachment(screenshot: app.screenshot())
            picture.name = "80 dock \(name)"; picture.lifetime = .keepAlways
            add(picture)
            XCTAssertLessThan(Self.spread(app.screenshot().image), 14, "something of the chat shows under the box: \(name)")
        }
    }

    /// On a phone they come up as sheets.
    func testWindowsOnAPhone() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "for a phone")
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launchArguments = ["--demo", "conversation-root"]
        app.launch()
        let more = app.buttons["Conversation actions"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 20))
        for title in ["Context and usage", "Side chats", "Co-op"] {
            more.tap(); sleep(1)
            let row = app.buttons[title].firstMatch
            row.tap(); sleep(1)
            // On a busy computer a tap is lost while the menu still opens: then the menu is still there.
            if row.exists, row.isHittable, !app.navigationBars[title].exists { row.tap() }
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 6), title)
            sleep(1)
            app.buttons["Done"].firstMatch.tap(); sleep(1)
            XCTAssertFalse(app.navigationBars[title].exists, "\(title) closes")
        }
        app.buttons["Add files and more"].firstMatch.tap(); sleep(2)
        app.buttons["Add files"].firstMatch.tap(); sleep(4)
        XCTAssertFalse(app.navigationBars["Add context"].exists)
        XCTAssertFalse(app.buttons["Add files and more"].firstMatch.isHittable, "the file list is open")
    }

    /// Steps say what they are for, and an error the chat went on from is one of them.
    func testStepsAndAPastError() {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launchArguments = ["--demo", "past-error"]
        app.launch(); sleep(4)
        let line = app.buttons.matching(NSPredicate(format: "label ENDSWITH 'an error occurred'")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 10))
        func shot(_ name: String) { let picture = XCTAttachment(screenshot: app.screenshot()); picture.name = name; picture.lifetime = .keepAlways; add(picture) }
        shot("81 folded")
        line.tap(); sleep(1)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Making the test wait for the port'")).firstMatch.exists)
        app.buttons["An error occurred"].firstMatch.tap(); sleep(1)
        XCTAssertTrue(app.staticTexts["The model provider is overloaded. Try again in a moment."].exists)
        shot("82 opened")
    }

    /// How much the ground under the box differs from place to place (0 to 255), left of the home indicator.
    private static func spread(_ image: UIImage) -> Int {
        guard let whole = image.cgImage else { return 255 }
        let scale = CGFloat(whole.height) / image.size.height
        let strip = CGRect(x: 0, y: CGFloat(whole.height) - 24 * scale, width: CGFloat(whole.width) * 0.3, height: 22 * scale)
        guard let part = whole.cropping(to: strip) else { return 255 }
        var bytes = [UInt8](repeating: 0, count: part.width * part.height)
        guard let context = CGContext(data: &bytes, width: part.width, height: part.height, bitsPerComponent: 8, bytesPerRow: part.width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0) else { return 255 }
        context.draw(part, in: CGRect(x: 0, y: 0, width: part.width, height: part.height))
        return Int(bytes.max() ?? 255) - Int(bytes.min() ?? 0)
    }
}
