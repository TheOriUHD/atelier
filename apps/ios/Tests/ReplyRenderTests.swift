import XCTest
@testable import Atelier

/// How a reply's content is read before it is drawn: Markdown, sources, files, pictures, formulas and artifacts.
@MainActor final class ReplyRenderTests: XCTestCase {
    private func kinds(_ text: String) -> [String] {
        MarkdownBlock.parse(text).map {
            switch $0 {
            case .heading(let n, let t): "h\(n):\(t)"
            case .paragraph(let t): "p:\(t)"
            case .list(let items): "l:" + items.map { "\($0.depth)\($0.marker)\($0.text)" }.joined(separator: "|")
            case .quote(let t): "q:\(t)"
            case .code(let l, let t): "c[\(l)]:\(t)"
            case .table(let h, let r, _): "t:\(h.joined(separator: ",")):" + r.map { $0.joined(separator: ",") }.joined(separator: ";")
            case .pictures(let p): "i:" + p.map(\.source).joined(separator: ",")
            case .math(let t): "m:\(t)"
            case .rule: "r"
            }
        }
    }

    // MARK: Markdown

    func testFencesOfEveryKind() {
        XCTAssertEqual(kinds("````md\n```js\n1\n```\n````"), ["c[md]:```js\n1\n```"])
        XCTAssertEqual(kinds("~~~sh\nls\n~~~"), ["c[sh]:ls"])
        XCTAssertEqual(kinds("```\nstill being written"), ["c[]:still being written"])
        XCTAssertTrue(kinds("1. Run it\n   ```sh\n   ls -la\n   ```\n2. Look").contains("c[sh]:ls -la"))
    }

    func testHeadings() {
        XCTAssertEqual(kinds("Title\n===\n\nPart\n---\n\n### Three ###"), ["h1:Title", "h2:Part", "h3:Three"])
        XCTAssertEqual(kinds("a\n\n---\n\nb"), ["p:a", "r", "p:b"])
    }

    func testTables() {
        XCTAssertEqual(kinds("a | b\n--- | ---\n1 | 2\n3 |"), ["t:a,b:1,2;3,"])
        XCTAssertEqual(kinds("| a |\n|---|\n| x \\| y |"), ["t:a:x | y"])
        guard case .table(_, _, let sides)? = MarkdownBlock.parse("|a|b|c|\n|:-|:-:|-:|\n|1|2|3|").first else { return XCTFail("no table") }
        XCTAssertEqual(sides, [.leading, .center, .trailing])
        XCTAssertEqual(kinds("this | that is not a table"), ["p:this | that is not a table"])
    }

    func testAYearIsNotAList() { XCTAssertEqual(kinds("It came out in\n2024. That was late.").count, 1) }

    func testPicturesLeaveTheirParagraph() {
        XCTAssertEqual(kinds("Look:\n\n![a](x.png) ![b](y.png)\n\nDone"), ["p:Look:", "i:x.png,y.png", "p:Done"])
        XCTAssertTrue(kinds("Look ![a](atelier-image:img_a1a1a1a1)").contains("i:atelier-image:img_a1a1a1a1"))
    }

    func testMathBlocks() {
        XCTAssertEqual(kinds("$$x^2$$"), ["m:x^2"])
        XCTAssertEqual(kinds("\\[\nx\n\\]"), ["m:x"])
        XCTAssertEqual(kinds("```math\nx\n```"), ["m:x"])
    }

    func testMoneyIsNotMath() {
        XCTAssertTrue(MathText.formulas(in: "It costs $5 and $6 today").isEmpty)
        XCTAssertEqual(MathText.formulas(in: "Then $x + 1$ and \\(y\\)"), ["x + 1", "y"])
    }

    // MARK: sources

    func testSourceChips() {
        XCTAssertTrue(ReplySources.isSource("sony.de", "https://www.sony.de/alpha"))
        XCTAssertTrue(ReplySources.isSource("CineD", "https://www.cined.com/x"))
        XCTAssertFalse(ReplySources.isSource("the docs", "https://example.com/docs"))
        XCTAssertFalse(ReplySources.isSource("a.md", "docs/a.md"))
        let pages = ReplySources([["parts": [["type": "tool_call", "id": "w", "name": "WebSearch"]]], ["parts": [["type": "tool_result", "callId": "w", "content": [["type": "text", "text": "1. The title\nhttps://www.example.com/a/\n   Published: today\n   What it says."]]]]]])
        XCTAssertEqual(pages.page("https://example.com/a#part"), ReplySource(url: "https://www.example.com/a/", title: "The title", snippet: "What it says."))
    }

    /// At every width a chip stands on one line, whole.
    @MainActor func testASourceChipIsNeverSplit() {
        let source = "Hold left trigger, pick Browse, then Zombix. [viceboard.com](https://viceboard.com/a) You can carry five, so buy it with whoever you play. [the-game-guide.com](https://the-game-guide.com/b)"
        let text = ReplyTextBuilder.build(ReplyTextContent(source: source, role: .body, font: .systemFont(ofSize: 17), dark: true))
        var chips: [NSRange] = []
        text.enumerateAttribute(.replyGround, in: NSRange(location: 0, length: text.length)) { value, range, _ in if value as? String == "chip" { chips.append(range) } }
        XCTAssertEqual(chips.count, 2)
        let storage = NSTextStorage(attributedString: text), layout = ReplyLayoutManager(), container = NSTextContainer(size: .zero)
        container.lineFragmentPadding = 0
        layout.addTextContainer(container); storage.addLayoutManager(layout)
        for width in 160...420 {
            container.size = CGSize(width: CGFloat(width), height: .greatestFiniteMagnitude)
            layout.ensureLayout(for: container)
            for chip in chips {
                var lines = 0
                layout.enumerateLineFragments(forGlyphRange: layout.glyphRange(forCharacterRange: chip, actualCharacterRange: nil)) { _, _, _, _, _ in lines += 1 }
                XCTAssertEqual(lines, 1, "\(width) wide")
            }
        }
    }

    func testALinkInASentenceStaysText() {
        for (before, after) in [("strings, publicly available on ", ". "), ("laut ", " kostet er mehr."), ("OpenIV's ", " repository."), ("", " hosts the code."), ("npm, PyPI, ", " and more")] { XCTAssertTrue(ReplySources.isWord(before: before, after: after), before) }
        for (before, after) in [("There is no PC version yet. ", ""), ("There is no PC version yet ", ". And"), ("It ships in May. IGN ", ""), ("It ships in May. ", " and CNBC"), ("", "")] { XCTAssertFalse(ReplySources.isWord(before: before, after: after), before) }
    }

    // MARK: files and pictures

    func testLinksToFiles() {
        XCTAssertEqual(ReplyPaths.link("sandbox:/mnt/data/sheet.pdf", root: "/w"), "sheet.pdf")
        XCTAssertEqual(ReplyPaths.link("./out/a%20b.md#top", root: "/w"), "out/a b.md")
        XCTAssertEqual(ReplyPaths.link("/w/x.txt", root: "/w/"), "x.txt")
        XCTAssertNil(ReplyPaths.link("/etc/x.txt", root: "/w"))
        XCTAssertNil(ReplyPaths.link("../x.txt", root: "/w"))
        XCTAssertNil(ReplyPaths.link("https://example.com/a.pdf", root: "/w"))
        XCTAssertNil(ReplyPaths.link("#pane/terminal", root: "/w"))
    }

    func testFilesAReplyMade() {
        let made: JSON = ["role": "assistant", "parts": [["type": "tool_call", "id": "1", "name": "Write", "input": ["file_path": "/w/a.md"]], ["type": "tool_call", "id": "2", "name": "Write", "input": ["file_path": "/w/b.md"]]]]
        let results: JSON = ["role": "tool", "parts": [["type": "tool_result", "callId": "1", "isError": false], ["type": "tool_result", "callId": "2", "isError": true]]]
        XCTAssertEqual(ReplyPaths.files(of: [made], results: [results], root: "/w").map(\.path), ["a.md"])
        let linked: JSON = ["role": "assistant", "parts": [["type": "text", "text": "Here: [the sheet](sheet.pdf)"]]]
        XCTAssertEqual(ReplyPaths.files(of: [made, linked], results: [results], root: "/w").map(\.path), ["sheet.pdf"])
    }

    func testPicturesAreFoundByIdAndPath() {
        let blob = String(repeating: "a1", count: 32)
        let images = ReplyImages([["parts": [["type": "tool_call", "id": "r", "input": ["file_path": "/w/out/Chart.png"]]]], ["parts": [["type": "tool_result", "callId": "r", "content": [["type": "image", "blob": .string(blob), "mime": "image/png"]]]]]])
        for name in ["atelier-image:img_a1a1a1a1", "out/chart.png", "chart.png", "sandbox:/w/out/Chart.png"] { XCTAssertEqual(images.find(name)?["blob"].string, blob, name) }
        XCTAssertNil(images.find("atelier-image:img_00000000"))
        XCTAssertNil(images.find("other.png"))
    }

    func testPicturesInsideAPage() {
        let page = "<img src='atelier-image:img_a1a1a1a1'><img src='atelier-image:img_b2b2b2b2'><i>atelier-image:img_a1a1a1a1x</i>"
        XCTAssertEqual(SandboxImages.references(page), ["img_a1a1a1a1", "img_b2b2b2b2"])
        let filled = SandboxImages.fill(page, urls: ["img_a1a1a1a1": "data:image/png;base64,AA"])
        XCTAssertTrue(filled.contains("src='data:image/png;base64,AA'"))
        XCTAssertTrue(filled.contains(SandboxImages.missing))
        XCTAssertTrue(filled.contains("<i>atelier-image:img_a1a1a1a1x</i>"))
    }

    // MARK: artifacts and visuals

    func testPartialInput() {
        XCTAssertEqual(ChatPartialJSON.field(#"{"a":{"html":"no"},"html":"yes \u00e9"#, "html"), "yes é")
        XCTAssertEqual(ChatPartialJSON.field(#"{"html":"half \u00"#, "html"), "half ")
        XCTAssertEqual(ChatPartialJSON.field(#"{"html":"half \"#, "html"), "half ")
        XCTAssertEqual(ChatPartialJSON.field(#"{"html":"emoji \ud83d"#, "html"), "emoji ")
        XCTAssertEqual(ChatPartialJSON.field(#"{"html":"back \\"#, "html"), "back \\")
        XCTAssertEqual(ChatPartialJSON.input(["m-1:3": "x"], block: "m-1-3"), "x")
        XCTAssertNil(ChatPartialJSON.input(["m-1:3": "x"], block: "m-1-4"))
    }

    func testArtifactCard() {
        XCTAssertEqual(ArtifactCard.identifier(path: "/Users/x/My Page.html"), "users-x-my-page-html")
        XCTAssertEqual(ArtifactCard.identifier(path: "///"), "file")
        XCTAssertEqual(ArtifactCard.progress("a\nb\nc\nd\ne\nf"), "6 lines")
        XCTAssertEqual(ArtifactCard.progress(String(repeating: "x", count: 4200)), "4 KB")
        XCTAssertNil(ArtifactCard.progress(""))
        XCTAssertEqual(ArtifactCard.version("Updated the artifact (version 3)."), 3)
        XCTAssertNil(ArtifactCard.version("Created."))
    }

    // MARK: cards

    func testQuizResult() {
        let questions: [JSON] = [["question": "2 + 2?", "options": ["3", "4"], "answer": 1], ["question": "Capital of France?", "options": ["Rome", "Paris"], "answer": 1]]
        XCTAssertEqual(QuizResult.words([1, 0], questions, title: "Warm-up"), "I got 1 of 2 right in “Warm-up”.\nMissed:\n- Capital of France? I said Rome; it is Paris.")
        XCTAssertEqual(QuizResult.words([1, 1], questions, title: ""), "I got 2 of 2 right.")
    }

    func testProductFactsLineUp() {
        let items: [JSON] = [["facts": [["label": "Weight", "value": "1 kg"]]], ["facts": [["label": "Size", "value": "15"], ["label": "Weight", "value": "2 kg"]]]]
        XCTAssertEqual(ProductFacts.labels(items), ["Weight", "Size"])
        XCTAssertNil(ProductFacts.value(items[0], "Size"))
    }

    func testListenPieces() {
        let pieces = ListenText.pieces("One here. Two there. Three.")
        XCTAssertEqual(pieces.map(\.text), ["One here.", "Two there.", "Three."])
        XCTAssertEqual(pieces[1].start, 10)
        XCTAssertEqual(ListenText.minutes(String(repeating: "a", count: 2700), pace: 1.5), 2)
    }

    // MARK: what the app carries

    func testTheRuntimeIsInTheApp() {
        for name in ["artifact.js", "react.js", "tailwind.js", "mermaid.js", "katex.js", "katex.css", "inline.js"] { XCTAssertGreaterThan(WebRuntime.file(name)?.count ?? 0, 1000, name) }
        XCTAssertNotNil(Bundle.main.url(forResource: "WebRuntimeLicences", withExtension: "txt"))
    }

    func testFormulasAndDiagramsAreDrawn() async throws {
        let formula = ReplyDrawings.Request.math("\\frac{a}{b}", display: true, size: 17), broken = ReplyDrawings.Request.math("\\frac{a", display: true, size: 17), diagram = ReplyDrawings.Request.diagram("flowchart TD\n A --> B", dark: false)
        for request in [formula, broken, diagram] { _ = ReplyDrawings.shared.drawing(request) }
        for _ in 0..<150 where ReplyDrawings.shared.results.count < 3 { try await Task.sleep(for: .milliseconds(100)) }
        guard case .drawn(let drawing)? = ReplyDrawings.shared.results[formula] else { return XCTFail("formula: \(String(describing: ReplyDrawings.shared.results[formula]))") }
        XCTAssertGreaterThan(drawing.size.height, 20)
        XCTAssertGreaterThan(drawing.depth, 4)
        guard case .failed? = ReplyDrawings.shared.results[broken] else { return XCTFail("the broken formula was drawn") }
        guard case .drawn(let picture)? = ReplyDrawings.shared.results[diagram] else { return XCTFail("diagram: \(String(describing: ReplyDrawings.shared.results[diagram]))") }
        XCTAssertGreaterThan(picture.size.height, 60)
    }

    func testAReactPageIsDrawnWithoutANetwork() async throws {
        let page = "import { useState } from 'react';\nexport default function App() { const [n] = useState(3); return <h1 className=\"text-3xl\">Hello {n}</h1>; }"
        let picture = await ArtifactCamera.picture(type: "react", content: page, dark: false)
        XCTAssertNotNil(picture)
    }
}
