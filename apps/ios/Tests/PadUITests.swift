import XCTest

/// On an iPad: a panel opens at its button, a window stands in the middle, Settings shows its list beside the page.
@MainActor final class PadUITests: XCTestCase {
    private let app = XCUIApplication()
    private func shot(_ name: String) {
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
}
