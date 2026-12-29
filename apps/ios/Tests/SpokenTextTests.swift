import XCTest
@testable import Atelier

/// The same cases as packages/client/src/spoken-text.test.ts.
final class SpokenTextTests: XCTestCase {
    private func hear(_ start: SpokenText, _ heard: String...) -> SpokenText { var s = start; heard.forEach { s.hear($0) }; return s }
    private func edit(_ start: SpokenText, _ text: String) -> SpokenText { var s = start; s.edit(text); return s }

    func testWordsGoWhereTheCursorWas() {
        let s = hear(SpokenText("Note: end", at: 5..<5), "Hello wor", "Hello world.")
        XCTAssertEqual(s.text, "Note: Hello world. end"); XCTAssertEqual(s.live, "Hello world.")
        XCTAssertEqual(hear(SpokenText("Hi"), "there", "").text, "Hi")
        XCTAssertEqual(hear(SpokenText("Line one\n"), "line two").text, "Line one\nline two")
    }

    func testAnEditSettlesOnceTheySpeakOn() {
        var s = edit(hear(SpokenText(""), "I like green tee"), "I like black tea")
        XCTAssertEqual(s.live, "I like black tea")
        s = hear(s, "I like green tea.", "I like green tea.")
        XCTAssertEqual(s.text, "I like black tea")
        s = hear(s, "I like green tea. And cof", "I like green tea, and coffee")
        XCTAssertEqual(s.text, "I like black tea, and coffee"); XCTAssertEqual(s.live, ", and coffee")
        s = hear(edit(s, "We like black tea, and coffee"), "I like green tea, and coffee too")
        XCTAssertEqual(s.text, "We like black tea, and coffee too"); XCTAssertEqual(s.live, "too")
    }

    func testOnlyNewWordsMoveTheCursor() {
        var s = edit(hear(SpokenText(""), "one two"), "One two")
        XCTAssertFalse(s.hear("one two.")); XCTAssertTrue(s.hear("one two three"))
        var plain = hear(SpokenText(""), "one two")
        XCTAssertFalse(plain.hear("One, two."))
    }

    func testAHalfWordIsFinishedUnlessItWasChanged() {
        let s = hear(SpokenText(""), "Say hello to the wor")
        XCTAssertEqual(hear(edit(s, "say hello to the wor"), "Say hello to the world today").text, "say hello to the world today")
        XCTAssertEqual(hear(edit(s, "Say hello to the team"), "Say hello to the world today").text, "Say hello to the team today")
        XCTAssertEqual(hear(edit(hear(SpokenText(""), "no I can"), "No I can"), "no I can't go").text, "No I can't go")
    }

    func testWhereItGoesOn() {
        XCTAssertEqual(hear(edit(hear(SpokenText(""), "one"), "one, typed"), "one two").text, "one, typed two")
        let middle = hear(SpokenText("Dear Ada, bye", at: 9..<9), "thank you")
        XCTAssertEqual(middle.text, "Dear Ada, thank you bye")
        XCTAssertEqual(hear(edit(middle, "Dear Ben, thank you bye"), "thank you very much").text, "Dear Ben, thank you very much bye")
        let typed = edit(SpokenText(""), "typed")
        XCTAssertEqual(typed.live, ""); XCTAssertEqual(hear(typed, "spoken").text, "typed spoken"); XCTAssertEqual(hear(typed, "spoken").dropped, "typed")
        XCTAssertEqual(hear(edit(hear(SpokenText(""), "wrong start"), ""), "wrong start again", "wrong start again please").text, "again please")
        XCTAssertEqual(hear(edit(hear(SpokenText(""), "你好"), "您好"), "你好世界").text, "您好世界")
    }

    func testDroppingTakesOnlyTheGreyWords() {
        XCTAssertEqual(hear(SpokenText("Keep"), "not this").dropped, "Keep")
        XCTAssertEqual(hear(SpokenText("one two", at: 0..<3), "three").dropped, "one two")
        let s = hear(edit(hear(SpokenText(""), "one two"), "One two"), "one two three")
        XCTAssertEqual(s.dropped, "One two"); XCTAssertEqual(edit(s, "one two three").dropped, "one two")
    }

    func testTheSettledPartIsFoundInALongReword() {
        let start = String(repeating: "so the first thing is the garden it needs water twice a week and the roses want cutting before march ", count: 12)
        let long = Array(start + "then call the plumber about the tap in room 78 because it drips at night")
        let reworded = start + "Then, call the plumber about the tap in room seventy-eight, because it drips at night."
        XCTAssertEqual(SpokenText.settledEnd(Array(reworded), long), reworded.count - 1)
        XCTAssertEqual(SpokenText.settledEnd(Array(reworded + " New words"), long), reworded.count - 1)
        XCTAssertEqual(hear(edit(hear(SpokenText(""), "very"), "Very"), "very very very").text, "Very very very")
    }

    /// A long dictation: each update must stay far below a frame.
    func testItIsQuick() {
        let long = (0..<1500).map { "word\($0)" }.joined(separator: " ")
        var s = edit(hear(SpokenText(""), long), "X " + long)
        let began = Date()
        for n in 0..<20 { s.hear(long + " more \(n)") }
        XCTAssertLessThan(Date().timeIntervalSince(began) / 20, 0.03)
    }
}
