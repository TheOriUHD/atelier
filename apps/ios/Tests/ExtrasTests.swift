import XCTest
@testable import Atelier

/// The logic of the pages around a conversation: scheduled work, reply details, read aloud, search, the Decide window.
@MainActor final class ExtrasTests: XCTestCase {
    private func json(_ text: String) -> JSON { try! JSONDecoder().decode(JSON.self, from: Data(text.utf8)) }
    private var berlin: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Europe/Berlin")!; return c }

    // MARK: scheduled

    private func trend(_ values: [String]) -> String? {
        ScheduledText.trend(values)?.map { String(format: "%.1f,%.1f", $0.x, $0.y) }.joined(separator: " ")
    }

    func testATrendIsDrawnForNumbersOnly() {
        XCTAssertEqual(trend(["€89", "€79.50", "€99"]), "0.0,10.2 30.0,18.0 60.0,2.0")
        XCTAssertEqual(trend(["1.299,00 €", "1.199 €", "1.399 €"]), "0.0,10.0 30.0,18.0 60.0,2.0")
        XCTAssertEqual(trend(["5", "5", "5"]), "0.0,10.0 30.0,10.0 60.0,10.0")
        XCTAssertNil(trend(["2 : 1", "2 : 2", "3 : 2"]))
        XCTAssertNil(trend(["€89", "€79"]))
        XCTAssertNil(trend(["open", "closed", "open"]))
    }

    func testStatesAndTimesReadInWords() {
        let now = Date(timeIntervalSince1970: 1_800_000_000), ms = 1_800_000_000_000.0
        XCTAssertEqual(ScheduledText.moment(ms + 5 * 60_000, now: now), "in 5 min")
        XCTAssertEqual(ScheduledText.moment(ms + 1000, now: now), "in a moment")
        XCTAssertEqual(ScheduledText.moment(ms, now: now), "just now")
        XCTAssertEqual(ScheduledText.moment(ms - 5 * 60_000, now: now), "5 min ago")
        XCTAssertTrue(ScheduledText.moment(ms + 24 * 3_600_000, now: now, calendar: berlin).hasPrefix("tomorrow "))
        XCTAssertTrue(ScheduledText.moment(ms - 24 * 3_600_000, now: now, calendar: berlin).hasPrefix("yesterday "))
        XCTAssertEqual(ScheduledText.state(json(#"{"status":"active","lastResult":"running"}"#)), "Running now")
        XCTAssertEqual(ScheduledText.state(json(#"{"status":"paused"}"#)), "Paused")
        XCTAssertEqual(ScheduledText.state(json(#"{"status":"done","lastResult":"failed","lastError":"No model"}"#)), "Failed")
        XCTAssertEqual(ScheduledText.failure(json(#"{"lastResult":"failed","lastError":"No model"}"#)), "No model")
        XCTAssertNil(ScheduledText.failure(json(#"{"lastResult":"done","lastError":"No model"}"#)))
        // A kind of time this version doesn't know says nothing rather than something raw.
        XCTAssertEqual(ScheduledText.when(json(#"{"type":"lunar"}"#)), "")
        XCTAssertTrue(ScheduledText.when(json(#"{"type":"weekly","days":[7],"time":"08:00"}"#)).hasPrefix("Every Sunday at "))
        XCTAssertTrue(ScheduledText.when(json(#"{"type":"weekly","days":[3,1],"time":"08:00"}"#)).hasPrefix("Mon, Wed at "))
        XCTAssertEqual(ScheduledText.when(json(#"{"type":"interval","minutes":90}"#)), "Every 90 minutes")
    }

    func testTheEditorSendsWhatWasChosen() {
        var form = ScheduledForm(calendar: berlin)
        XCTAssertFalse(form.ready)
        form.title = " Call "
        XCTAssertTrue(form.ready, "a reminder needs no more than a title")
        XCTAssertEqual(form.draft(calendar: berlin)["prompt"], "Call")
        form.kind = "watch"
        XCTAssertEqual(form.repeats, .interval, "a watch looks again and again")
        XCTAssertFalse(form.ready, "and has to be told what to look at")
        form.minutes = 5; form.kind = "task"
        XCTAssertEqual(form.minutes, 15, "a task asks a model each time")
        XCTAssertFalse(form.intervals.contains(5))
        form.repeats = .weekly; form.days = []; form.prompt = "x"
        XCTAssertFalse(form.ready)
    }

    func testAnUnchangedTimeStaysOutOfAChange() {
        let item = json(#"{"id":"a","kind":"reminder","title":"Call","prompt":"Call","notify":true,"when":{"type":"once","date":"2026-12-24","time":"18:30"}}"#)
        var form = ScheduledForm(item, calendar: berlin)
        XCTAssertEqual(form.prompt, "", "a reminder's prompt that is its title isn't shown twice")
        XCTAssertEqual(form.when(berlin), item["when"])
        form.title = "Call Ben"
        XCTAssertEqual(form.draft(changing: item, calendar: berlin)["when"], .null)
        form.repeats = .daily
        XCTAssertEqual(form.draft(changing: item, calendar: berlin)["when"], json(#"{"type":"weekly","days":[1,2,3,4,5,6,7],"time":"18:30"}"#))
        let daily = json(#"{"kind":"task","title":"T","prompt":"P","when":{"type":"weekly","days":[1,2,3,4,5,6,7],"time":"07:00"}}"#)
        XCTAssertEqual(ScheduledForm(daily, calendar: berlin).repeats, .daily)
        for idea in ScheduledIdea.all { XCTAssertEqual(ScheduledForm(idea.draft, calendar: berlin).when(berlin), idea.draft["when"], idea.label) }
    }

    func testANewOneStartsAtTheNextFullHour() {
        let now = Date(timeIntervalSince1970: 1_800_000_000 + 25 * 60)
        let at = ScheduledForm(now: now, calendar: berlin).at
        XCTAssertEqual(berlin.component(.minute, from: at), 0)
        XCTAssertGreaterThan(at, now)
        XCTAssertLessThanOrEqual(at, now.addingTimeInterval(3600))
    }

    func testPracticeSaysWhatIsDue() {
        XCTAssertEqual(PracticeHub.line(due: 1, total: 9, nextAt: 0), "1 question due")
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(PracticeHub.line(due: 0, total: 9, nextAt: 1_800_000_000_000 + 600_000, now: now), "9 questions, next in 10 min")
    }

    // MARK: reply details

    func testReplyDetailsAreMeasuredAcrossTheSteps() {
        let messages = json(#"""
        [{"role":"assistant","createdAt":1000,"usage":{"durationMs":3000,"firstTokenMs":1200,"input":4000,"promptPerSecond":2000,"output":100,"tokensPerSecond":50},"parts":[{"type":"tool_call"},{"type":"tool_call"}]},
         {"role":"tool","createdAt":5000,"parts":[]},
         {"role":"assistant","createdAt":8000,"usage":{"durationMs":4000,"firstTokenMs":300,"input":0,"output":300,"tokensPerSecond":100},"parts":[{"type":"text"}]}]
        """#).array
        let stats = ReplyStats(messages)
        XCTAssertEqual(stats.worked, 11000); XCTAssertEqual(stats.firstOutput, 1200); XCTAssertEqual(stats.reading, 2000)
        XCTAssertEqual(stats.writing ?? 0, 80, accuracy: 0.001); XCTAssertEqual(stats.toolCalls, 2)
        XCTAssertEqual(stats.rows.map(\.label), ["Worked", "First output", "Reading", "Writing", "Steps"])
        XCTAssertEqual(stats.rows.last?.value, "2 tool calls")
        XCTAssertTrue(ReplyStats([json(#"{"role":"assistant","createdAt":1,"parts":[]}"#)]).rows.isEmpty)
        XCTAssertEqual([42, 2300, 41_000, 125_000, 120_000].map(ReplyStats.duration), ["42 ms", "2.3 s", "41 s", "2 min 5 s", "2 min"])
    }

    // MARK: read aloud

    func testAReplyIsSpokenWithoutItsMarkup() {
        let text = SpeakableText.of("""
        # The plan

        Use **bold ideas** and [a link](https://example.com/a) with `inline code` in my_file_name.

        ```js
        const secret = 1;
        ```

        - First point
        - Second point

        | Name | Price |
        | --- | ---: |
        | Tea | 3 |

        ---
        See https://example.com/b
        """)
        for part in ["The plan.", "Use bold ideas and a link with inline code in my_file_name.", "First point. Second point."] { XCTAssertTrue(text.contains(part), "\(part) in: \(text)") }
        for part in ["secret", "```", "**", "https", "---", "#", "|"] { XCTAssertFalse(text.contains(part), "\(part) in: \(text)") }
        XCTAssertEqual(SpeakableText.of("Here:\n```js\nlet x"), "Here:", "a block that is still open")
    }

    func testTheVoiceSpeaksTheRepliesLanguage() {
        XCTAssertEqual(SpeakableText.language(of: "Das ist eine kurze Antwort auf Deutsch, damit die Stimme passt.", fallback: "en-US"), "de")
        XCTAssertEqual(SpeakableText.language(of: "42", fallback: "en-US"), "en-US")
        let voices = [SpeakableText.Voice(id: "joke", language: "de-DE", quality: 3, novelty: true), .init(id: "at", language: "de-AT"), .init(id: "de", language: "de-DE"), .init(id: "good", language: "de-DE", quality: 2), .init(id: "us", language: "en-US")]
        XCTAssertEqual(SpeakableText.pick(voices, language: "de", region: "US")?.id, "good")
        XCTAssertEqual(SpeakableText.pick(voices, language: "de", region: "AT")?.id, "at")
        XCTAssertNil(SpeakableText.pick(voices, language: "fr", region: nil))
    }

    // MARK: search and the list

    private func session(_ id: String, mode: String = "chat", updated: Int = 1, _ more: String = "") -> Conversation {
        Conversation(raw: json(#"{"id":"\#(id)","title":"\#(id)","mode":"\#(mode)","status":"idle","updatedAt":\#(updated)\#(more)}"#))
    }

    func testSearchKeepsEachKindApart() {
        let found = ChatSearchFound.sort(" plan ", sessions: [session("a", updated: 1), session("b", updated: 2), session("c", mode: "code"), session("t", #","temporary":{"kind":"private"}"#)],
                                         projects: [json(#"{"id":"p","name":"Launch plan"}"#), json(#"{"id":"q","name":"Home"}"#)], artifacts: [json(#"{"id":"x","title":"The Plan"}"#), json(#"{"id":"y","title":"Notes"}"#)], mode: .chat)
        XCTAssertEqual(found.chats.map(\.id), ["b", "a"]); XCTAssertEqual(found.code.map(\.id), ["c"])
        XCTAssertEqual(found.projects.map { $0["id"].string }, ["p"]); XCTAssertEqual(found.artifacts.map { $0["id"].string }, ["x"])
        XCTAssertTrue(ChatSearchAction.matches("New temporary chat", "new temp")); XCTAssertFalse(ChatSearchAction.matches("New temporary chat", "plan")); XCTAssertFalse(ChatSearchAction.matches("Settings", " "))
    }

    func testSessionsAreShownByWhereTheyWork() {
        let places = [json(#"{"id":"w1","kind":"local"}"#), json(#"{"id":"w2","kind":"local","deviceId":"d1"}"#), json(#"{"id":"w3","kind":"codespace"}"#), json(#"{"id":"w4","kind":"ssh"}"#)]
        XCTAssertEqual(places.map(ChatEnvironment.of), [.local, .remote, .cloud, .ssh])
        XCTAssertFalse(ChatEnvironment.shows(session("s", #","workspaceId":"w1""#), workspaces: places, shown: [.ssh]))
        XCTAssertTrue(ChatEnvironment.shows(session("s", #","workspaceId":"gone""#), workspaces: places, shown: [.local]))
        XCTAssertEqual(ChatEnvironment.hint([.ssh]), "SSH"); XCTAssertEqual(ChatEnvironment.hint([.ssh, .cloud]), "2 selected"); XCTAssertEqual(ChatEnvironment.hint(ChatEnvironment.allCases), "All")
    }

    func testCoopSaysWhoAndWhere() {
        func hint(_ coop: String, id: String = "a") -> String? { ChatCoopLabel.hint(session(id, #","coop":\#(coop)"#)) }
        XCTAssertNil(ChatCoopLabel.hint(session("a")))
        XCTAssertEqual(hint(#"{"role":"host","participants":1}"#), "Co-op, nobody joined yet")
        XCTAssertEqual(hint(#"{"role":"host","participants":2}"#), "Co-op with 1 other")
        XCTAssertEqual(hint(#"{"role":"host","participants":1,"knocking":[{"name":"Ben"}]}"#), "Ben wants to join")
        XCTAssertEqual(hint(#"{"role":"editor","hostName":"Ada"}"#), "Co-op with Ada")
        XCTAssertEqual(hint(#"{"role":"editor","hostName":"Ada","ended":true}"#, id: "coop_1"), "Co-op ended, on Ada’s computer")
        XCTAssertEqual(ChatHeader.line(project: "Launch", model: "Opus"), "Launch · Opus"); XCTAssertEqual(ChatHeader.line(project: nil, model: "Opus"), "Opus")
    }

    // MARK: Decide

    func testDecideChecksTheFormLikeTheServer() {
        var form = DecideForm()
        XCTAssertEqual(form.problems.state, "Write or paste what to decide about.")
        form.state = "Text"; form.questions[0].instructions = " Reply? "
        XCTAssertTrue(form.problems.isEmpty)
        form.questions[0].become(.choice)
        let id = form.questions[0].id
        XCTAssertEqual(form.problems.options[id], "A choice needs at least two options.")
        form.questions[0].options[0].value = "A"; form.questions[0].options[1].value = "A"
        XCTAssertEqual(form.problems.options[id], "Two options have the same name.")
        form.questions[0].options[1].value = ""; form.questions[0].options[1].description = "why"
        XCTAssertEqual(form.problems.options[id], "Give every option with a description a name too.")
        form.questions[0].options[1].value = "B"; form.questions[0].options.append(DecideOption())
        XCTAssertTrue(form.problems.isEmpty, "an empty row isn't an option")
        XCTAssertEqual(JSON.object(form.input(source: "s")), json(#"{"state":"Text","source":"s","questions":[{"name":"q1","type":"choice","instructions":"Reply?","options":[{"value":"A"},{"value":"B","description":"why"}]}]}"#))
        XCTAssertEqual([0, 0.001, 0.5, 0.999, 1, .nan].map(DecideForm.percent), ["0%", "<1%", "50%", ">99%", "100%", "0%"])
    }
}
