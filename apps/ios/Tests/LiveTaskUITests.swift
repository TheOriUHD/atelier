import XCTest

/// Pictures of the progress in the Dynamic Island and on the lock screen, with words sealed as a server seals them.
@MainActor final class LiveTaskUITests: XCTestCase {
    func testPictures() {
        continueAfterFailure = true
        let app = XCUIApplication(), home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        func shot(_ name: String) { let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); picture.name = name; picture.lifetime = .keepAlways; add(picture) }
        app.launchArguments = ["-liveTaskDemo"]
        app.launch()
        sleep(4)
        XCUIDevice.shared.press(.home)
        sleep(3)
        shot("compact")
        let island = home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.03))
        island.press(forDuration: 1.2)
        sleep(2)
        shot("expanded")
        XCUIDevice.shared.press(.home)
        sleep(1)
        home.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.0)).press(forDuration: 0.1, thenDragTo: home.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.9)))
        sleep(2)
        shot("lock")
        let step = home.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Finding out why the backup stops'")).firstMatch
        XCTAssertTrue(step.waitForExistence(timeout: 5))
    }
}
