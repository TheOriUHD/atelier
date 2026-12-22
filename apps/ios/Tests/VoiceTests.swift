import XCTest
@testable import Atelier

@MainActor final class VoiceTests: XCTestCase {
    /// Sound arrives in lumps of a tenth of a second; what is drawn moves a little every frame and never backwards.
    func testTheWaveformGlidesThoughSoundArrivesInLumps() {
        let track = VoiceTrack()
        let start = Date(timeIntervalSince1970: 1000)
        for _ in 0..<20 { track.append(0.5) }
        var last = track.head(at: start)
        var arrived = 0
        for frame in 1...600 {
            let time = Double(frame) / 60
            // An uneven microphone: a lump every 0.1 s, some of them late.
            let due = Int((time - (Int(time * 10) % 7 == 0 ? 0.04 : 0)) / 0.1)
            while arrived < due { track.append(0.4); track.append(0.6); arrived += 1 }
            let head = track.head(at: start.addingTimeInterval(time))
            XCTAssertGreaterThanOrEqual(head, last)
            XCTAssertLessThan(head - last, 0.6, "a hop at \(time)")
            XCTAssertLessThanOrEqual(head, Double(track.count))
            last = head
        }
        XCTAssertGreaterThan(last, Double(track.count) - 8)
    }

    func testLoudnessRisesQuicklyAndFallsSlowly() {
        let track = VoiceTrack()
        track.append(1)
        let up = track.level(0)
        track.append(0)
        XCTAssertGreaterThan(up, 0.6)
        XCTAssertGreaterThan(track.level(1), up * 0.6)
        XCTAssertEqual(track.level(5), 0)
    }

    func testRepliesFollowTheAccountsChatFont() {
        let font = ChatFont.shared, before = font.choice
        defer { font.take(before.rawValue) }
        font.take("serif")
        XCTAssertEqual(font.choice, .serif)
        font.take("")
        XCTAssertEqual(font.choice, .sans)
        font.take("dyslexic")
        XCTAssertEqual(font.choice, .dyslexic)
        XCTAssertNotNil(UIFont(name: "OpenDyslexic", size: 17) ?? UIFont(name: "OpenDyslexic-Regular", size: 17))
    }
}
