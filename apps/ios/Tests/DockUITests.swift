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
