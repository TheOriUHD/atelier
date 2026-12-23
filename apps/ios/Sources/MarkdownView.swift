import SwiftUI

/// What the assistant writes, laid out as a page: headings, lists, quotes, code, tables, formulas, diagrams and pictures,
/// in the chat font. A half-streamed block (an open code fence, a table still being written) renders as far as it has
/// got. Links open in the browser, files and panes where the page can open them (`ReplySurface`), and a paragraph in a
/// right-to-left language reads right to left.
struct MarkdownView: View, Equatable {
    let text: String
    /// Offers "Quote in reply" on a block when set.
    let onQuote: ((String) -> Void)?
    private let quotes: Bool
    /// The text's name for "Find in chat", which lights up its matches.
    let findID: String
    @Environment(\.chatFind) private var find

    init(text: String, onQuote: ((String) -> Void)? = nil, findID: String = "") { self.text = text; self.onQuote = onQuote; quotes = onQuote != nil; self.findID = findID }

    nonisolated static func == (a: Self, b: Self) -> Bool { a.text == b.text && a.findID == b.findID && !a.quotes && !b.quotes }

    /// One value for every text: a new one with each word would make all of a reply look at its links again.
    private static let links = OpenURLAction { url in MarkdownLinks.handle(url) }

    var body: some View {
        let blocks = MarkdownBlock.known(text)
        // Where each block's first line stands in the whole text, as `ChatFind` counts them.
        let starts = finding ? blocks.reduce(into: [0]) { $0.append($0.last! + $1.shownLines.count) } : []
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                // Only the block that is being written is laid out again.
                Settled(value: block, also: "\(finding) \(finding ? starts[index] : 0) \(quotes ? UUID().uuidString : "")") { view(for: block, line: finding ? starts[index] : 0) }.equatable()
                    .padding(.top, index == 0 ? 0 : Self.gap(after: blocks[index - 1], before: block))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.openURL, Self.links)
    }

    private var finding: Bool { find?.open == true && !findID.isEmpty }
    private func anchor(_ line: Int) -> String { ChatFind.anchor(findID, line) }

    /// The desktop's rhythm: a line's breath between paragraphs, more around blocks, most above a heading.
    static func gap(after previous: MarkdownBlock, before block: MarkdownBlock) -> CGFloat {
        if case .heading(let level, _) = block { if case .heading = previous { return 10 }; return level <= 2 ? 24 : 20 }
        if case .heading = previous { return 8 }
        switch (previous, block) {
        case (.paragraph, .paragraph), (.paragraph, .list), (.list, .paragraph), (.list, .list): return 12
        case (.rule, _), (_, .rule): return 20
        default: return 16
        }
    }

    @ViewBuilder private func view(for block: MarkdownBlock, line: Int) -> some View {
        switch block {
        case .heading(let level, let text):
            ReplyText(source: text, role: .heading(level), findID: findID, line: line).quotable(text, onQuote).findable(finding, anchor(line))
        case .paragraph(let text):
            ReplyText(source: text, findID: findID, line: line).quotable(text, onQuote).findable(finding, anchor(line))
        case .list(let items):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        marker(item, wide: items.contains { $0.ordered && $0.marker.count > 2 })
                        ReplyText(source: item.text, findID: findID, line: line + index)
                    }
                    .padding(.leading, CGFloat(item.depth) * 22)
                    .direction(item.text)
                    .findable(finding, anchor(line + index))
                    if !item.pictures.isEmpty { ReplyPictures(pictures: item.pictures).padding(.leading, CGFloat(item.depth) * 22 + 27) }
                }
            }
            .quotable(items.map(\.text).joined(separator: "\n"), onQuote)
        case .quote(let text):
            HStack(alignment: .top, spacing: 14) {
                Rectangle().fill(Theme.fillStrong).frame(width: 2)
                let inner = MarkdownBlock.known(text)
                if inner.count == 1, case .paragraph = inner[0] { ReplyText(source: text, role: .quote, findID: findID, line: line) }
                else { MarkdownView(text: text) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .direction(text)
            .quotable(text, onQuote).findable(finding, anchor(line))
        case .code(let language, let code):
            fenced(language, code, line: line).quotable(code, onQuote).findable(finding, anchor(line))
        case .table(let header, let rows, let sides):
            MarkdownTable(header: header, rows: rows, sides: sides, findID: findID).quotable(([header] + rows).map { $0.joined(separator: " | ") }.joined(separator: "\n"), onQuote).findable(finding, anchor(line))
        case .pictures(let pictures): ReplyPictures(pictures: pictures)
        case .math(let source): ReplyFormula(source: source)
        case .rule: Rectangle().fill(Theme.hairline).frame(height: 1)
        }
    }

    @ViewBuilder private func fenced(_ language: String, _ code: String, line: Int) -> some View {
        let plain = finding ? { (code: String) in find?.light(AttributedString(code), block: findID, line: line) ?? AttributedString(code) } : nil
        switch language.lowercased() {
        case "draft": ReplyDraft(text: code)
        case "mermaid" where plain == nil: ReplyDiagram(source: code)
        default: CodeBlock(language: language, code: code, light: plain)
        }
    }

    @ViewBuilder private func marker(_ item: MarkdownBlock.Item, wide: Bool) -> some View {
        if let checked = item.checked {
            Image(systemName: checked ? "checkmark.square.fill" : "square").font(.body).foregroundStyle(checked ? Theme.clay : Theme.inkMuted).frame(minWidth: 18).accessibilityLabel(checked ? "Done" : "Not done")
        } else if item.ordered {
            Text(item.marker).font(.reading(.body).monospacedDigit()).foregroundStyle(Theme.inkMuted).frame(minWidth: wide ? 28 : 18, alignment: .trailing)
        } else {
            Text(item.depth % 2 == 0 ? "•" : "◦").font(.system(.body)).foregroundStyle(Theme.inkMuted).frame(minWidth: 18).accessibilityHidden(true)
        }
    }
}

/// A piece of a page that is made again only when what it shows has changed.
struct Settled<Value: Equatable & Sendable, Content: View>: View, Equatable {
    let value: Value
    var also = ""
    @ViewBuilder let content: () -> Content
    nonisolated static func == (a: Self, b: Self) -> Bool { a.also == b.also && a.value == b.value }
    var body: some View { content() }
}

/// What this shows and reads is followed here, and not by the view around it, which then stands still when only this changes.
struct Reading<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View { content() }
}

private extension View {
    /// A place "Find in chat" can scroll to; without it the view keeps its own identity.
    @ViewBuilder func findable(_ on: Bool, _ id: String) -> some View { if on { self.id(id) } else { self } }

    /// Only where quoting is offered: a menu on every block would take the long press from text selection.
    @ViewBuilder func quotable(_ text: String, _ onQuote: ((String) -> Void)?) -> some View {
        if let onQuote {
            contextMenu {
                Button("Quote in reply", systemImage: "quote.opening") { onQuote(text) }
                Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
            }
        } else { self }
    }

    /// A paragraph in Arabic, Hebrew or another right-to-left script reads from the right.
    func direction(_ text: String) -> some View {
        environment(\.layoutDirection, MarkdownInline.isRightToLeft(text) ? .rightToLeft : .leftToRight)
    }
}

enum MarkdownLinks {
    /// Web, mail and phone links open; anything else (a script, a file) is dropped.
    static func handle(_ url: URL) -> OpenURLAction.Result {
        guard let scheme = url.scheme?.lowercased() else { return .discarded }
        return ["http", "https", "mailto", "tel"].contains(scheme) ? .systemAction : .discarded
    }
}

enum MarkdownInline {
    /// A line's bold, italics, `code`, links, bare addresses and strikethrough. Formulas read as Unicode or, with
    /// `formulas`, are links of their own scheme that `ReplyTextBuilder` sets.
    static func attributed(_ source: String, formulas: Bool = false) -> AttributedString {
        var prepared = MathText.replacingInline(source, marked: formulas)
        if prepared.contains("<") { prepared = breaks(prepared) }
        var text = (try? AttributedString(markdown: prepared, options: .init(allowsExtendedAttributes: true, interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(prepared)
        for run in text.runs {
            if run.inlinePresentationIntent?.contains(.code) == true {
                text[run.range].font = .system(.callout, design: .monospaced)
                text[run.range].backgroundColor = Theme.fill
            }
            if run.link != nil { style(&text, run.range) }
        }
        autolink(&text)
        return text
    }

    /// `<br>` is the only tag replies use on purpose, mostly in tables, where Markdown has no other way to break a line.
    private static func breaks(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s?<br\s*/?>\s?"#, with: "\n", options: [.regularExpression, .caseInsensitive])
    }

    private static func style(_ text: inout AttributedString, _ range: Range<AttributedString.Index>) {
        text[range].foregroundColor = ReplyColors.linkColor
        text[range].underlineStyle = .single
    }

    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    /// Bare web addresses become links, as they are in the browser.
    private static func autolink(_ text: inout AttributedString) {
        guard let detector else { return }
        let plain = String(text.characters)
        guard plain.contains("http") || plain.contains("www.") || plain.contains("@") else { return }
        let matches = detector.matches(in: plain, range: NSRange(plain.startIndex..., in: plain))
        for match in matches {
            guard let url = match.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? ""), let range = Range(match.range, in: plain),
                  let lower = AttributedString.Index(range.lowerBound, within: text), let upper = AttributedString.Index(range.upperBound, within: text) else { continue }
            let target = lower..<upper
            if text[target].runs.contains(where: { $0.link != nil || $0.inlinePresentationIntent?.contains(.code) == true }) { continue }
            text[target].link = url
            style(&text, target)
        }
    }

    static func isRightToLeft(_ text: String) -> Bool {
        for scalar in text.unicodeScalars {
            let value = scalar.value
            if scalar.properties.isAlphabetic {
                return (0x0590...0x08FF).contains(value) || (0xFB1D...0xFDFF).contains(value) || (0xFE70...0xFEFF).contains(value)
            }
        }
        return false
    }
}

// MARK: - Block parsing

enum MarkdownBlock: Equatable {
    struct Item: Equatable { let marker: String; var text: String; let depth: Int; let ordered: Bool; var checked: Bool? = nil; var pictures: [Picture] = [] }
    /// A picture a reply shows: what it says about it, and its address or name.
    struct Picture: Equatable, Hashable { let alt: String; let source: String }
    case heading(Int, String)
    case paragraph(String)
    case list([Item])
    case quote(String)
    case code(String, String)
    case table([String], [[String]], [HorizontalAlignment])
    case pictures([Picture])
    case math(String)
    case rule

    private final class Kept { let blocks: [MarkdownBlock]; init(_ blocks: [MarkdownBlock]) { self.blocks = blocks } }
    nonisolated(unsafe) private static let kept: NSCache<NSString, Kept> = { let cache = NSCache<NSString, Kept>(); cache.countLimit = 400; return cache }()
    /// `parse`, once for each text.
    static func known(_ source: String) -> [MarkdownBlock] {
        if let kept = kept.object(forKey: source as NSString) { return kept.blocks }
        let blocks = parse(source)
        kept.setObject(Kept(blocks), forKey: source as NSString)
        return blocks
    }

    static func parse(_ source: String) -> [MarkdownBlock] {
        let lines = ReplyTags.unescape(source.replacingOccurrences(of: "\r\n", with: "\n")).components(separatedBy: "\n").map(untabbed)
        var blocks: [MarkdownBlock] = []
        var paragraph: [String] = []
        var i = 0
        func flush() { if !paragraph.isEmpty { blocks += split(paragraph.joined(separator: "\n")); paragraph = [] } }
        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let fence = Fence(line) {
                flush()
                var code: [String] = []
                i += 1
                while i < lines.count, !fence.closes(lines[i]) { code.append(fence.inside(lines[i])); i += 1 }
                let text = code.joined(separator: "\n")
                blocks.append(fence.language.lowercased() == "math" ? .math(text.trimmingCharacters(in: .whitespacesAndNewlines)) : .code(fence.language, text))
                i += 1
                continue
            }
            // Display math: $$ … $$ or \[ … \] on its own lines, or all on one.
            if let (_, close) = [("$$", "$$"), ("\\[", "\\]")].first(where: { trimmed.hasPrefix($0.0) }) {
                let body = String(trimmed.dropFirst(2))
                if let end = body.range(of: close) {
                    // A formula with words after it is part of a line.
                    if body[end.upperBound...].trimmingCharacters(in: CharacterSet(charactersIn: " .,;")).isEmpty {
                        flush()
                        blocks.append(.math(body[..<end.lowerBound].trimmingCharacters(in: .whitespaces))); i += 1; continue
                    }
                } else {
                    flush()
                    var math: [String] = body.isEmpty ? [] : [body]
                    i += 1
                    while i < lines.count {
                        let current = lines[i].trimmingCharacters(in: .whitespaces)
                        if let end = current.range(of: close) { let last = String(current[..<end.lowerBound]); if !last.isEmpty { math.append(last) }; i += 1; break }
                        math.append(lines[i]); i += 1
                    }
                    blocks.append(.math(math.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)))
                    continue
                }
            }
            if trimmed.isEmpty { flush(); i += 1; continue }
            if !paragraph.isEmpty, let level = underline(trimmed) { let title = paragraph.joined(separator: " "); paragraph = []; blocks.append(.heading(level, title)); i += 1; continue }
            if let heading = headingLine(trimmed) { flush(); blocks.append(.heading(heading.0, heading.1)); i += 1; continue }
            if isRule(trimmed) { flush(); blocks.append(.rule); i += 1; continue }
            if trimmed.hasPrefix(">") {
                flush()
                var quote: [String] = []
                while i < lines.count {
                    let current = lines[i].drop { $0 == " " }
                    guard current.hasPrefix(">") else { break }
                    let inside = current.dropFirst()
                    quote.append(String(inside.hasPrefix(" ") ? inside.dropFirst() : inside)); i += 1
                }
                blocks.append(.quote(quote.joined(separator: "\n")))
                continue
            }
            if trimmed.contains("|"), i + 1 < lines.count, let sides = tableRule(lines[i + 1]), sides.count == cells(trimmed).count, sides.count > 1 || trimmed.hasPrefix("|") {
                flush()
                let header = cells(trimmed)
                var rows: [[String]] = []
                i += 2
                while i < lines.count, lines[i].contains("|"), !lines[i].trimmingCharacters(in: .whitespaces).isEmpty {
                    // A row has as many cells as the header: missing ones are empty, further ones are dropped.
                    let row = cells(lines[i])
                    rows.append(Array((row + Array(repeating: "", count: max(0, header.count - row.count))).prefix(header.count))); i += 1
                }
                blocks.append(.table(header, rows, sides))
                continue
            }
            // A number other than 1 in the middle of a paragraph is a sentence that wrapped ("… in\n2024. It …").
            if let first = listItem(line), paragraph.isEmpty || !first.ordered || first.number == 1 {
                flush()
                blocks.append(.list(list(lines, &i)))
                continue
            }
            paragraph.append(trimmed)
            i += 1
        }
        flush()
        return blocks
    }

    /// The items from here on. A bulleted list and a numbered one are two lists, even with one blank line between them.
    private static func list(_ lines: [String], _ i: inout Int) -> [Item] {
        var items: [Item] = []
        var number = 0
        var firstOrdered: Bool?
        // How far each open level is indented: two, three or four spaces and tabs all mean one level.
        var levels: [Int] = []
        while i < lines.count, let item = listItem(lines[i]) {
            while levels.count > 1, item.indent < levels.last! { levels.removeLast() }
            if levels.isEmpty { levels = [item.indent] } else if item.indent >= levels.last! + 2 { levels.append(item.indent) }
            let depth = levels.count - 1
            guard depth > 0 || firstOrdered == nil || item.ordered == firstOrdered else { break }
            if firstOrdered == nil { firstOrdered = item.ordered }
            if item.ordered { number += 1 }
            var text = item.text
            var checked: Bool?
            if !item.ordered {
                if text.hasPrefix("[ ] ") { checked = false; text = String(text.dropFirst(4)) }
                else if text.lowercased().hasPrefix("[x] ") { checked = true; text = String(text.dropFirst(4)) }
            }
            i += 1
            // A wrapped line belongs to the item above it, and so does an indented one after a blank line; code, tables and
            // the like end the list and stand on their own.
            var loose = false
            while i < lines.count {
                let next = lines[i], trimmed = next.trimmingCharacters(in: .whitespaces)
                if trimmed.isEmpty {
                    guard i + 1 < lines.count, lines[i + 1].hasPrefix("  "), !lines[i + 1].trimmingCharacters(in: .whitespaces).isEmpty, !starts(lines[i + 1], after: i + 1, in: lines) else { break }
                    loose = true
                    i += 1
                    continue
                }
                if starts(next, after: i, in: lines) { break }
                text += (loose ? "\n\n" : "\n") + trimmed
                loose = false
                i += 1
            }
            let (words, pictures) = withoutPictures(text)
            items.append(Item(marker: item.ordered ? "\(item.number ?? number)." : "•", text: words, depth: depth, ordered: item.ordered, checked: checked, pictures: pictures))
            if i + 1 < lines.count, lines[i].trimmingCharacters(in: .whitespaces).isEmpty, let next = listItem(lines[i + 1]), next.indent > levels[0] || next.ordered == firstOrdered { i += 1 }
        }
        return items
    }

    /// Whether a block of its own begins on this line, so it can't be the rest of a list item.
    private static func starts(_ line: String, after i: Int, in lines: [String]) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        return listItem(line) != nil || Fence(line) != nil || headingLine(trimmed) != nil || isRule(trimmed) || trimmed.hasPrefix(">") || trimmed.hasPrefix("$$") || trimmed.hasPrefix("\\[")
            || (trimmed.contains("|") && i + 1 < lines.count && tableRule(lines[i + 1]) != nil)
    }

    /// A code fence: three or more backticks or tildes, and what comes after them. It ends at a line of at least as many.
    private struct Fence {
        let mark: Character, length: Int, indent: Int, language: String
        init?(_ line: String) {
            let indent = line.prefix { $0 == " " }.count
            let rest = line.dropFirst(indent)
            guard let mark = rest.first, mark == "`" || mark == "~" else { return nil }
            let length = rest.prefix { $0 == mark }.count
            let info = rest.dropFirst(length)
            guard length >= 3, mark == "~" || !info.contains("`") else { return nil }
            self.mark = mark; self.length = length; self.indent = indent
            language = info.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
        }
        func closes(_ line: String) -> Bool {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            return trimmed.count >= length && trimmed.allSatisfy { $0 == mark }
        }
        /// A fence inside a list is indented with it; its code is not.
        func inside(_ line: String) -> String { String(line.dropFirst(min(indent, line.prefix { $0 == " " }.count))) }
    }

    /// Tabs at the start of a line count as four spaces.
    private static func untabbed(_ line: String) -> String {
        guard let first = line.first, first == "\t" || first == " ", line.contains("\t") else { return line }
        var width = 0
        let rest = line.drop { if $0 == "\t" { width += 4 - width % 4; return true }; if $0 == " " { width += 1; return true }; return false }
        return String(repeating: " ", count: width) + rest
    }

    // MARK: pictures

    private static let picture = try? NSRegularExpression(pattern: #"(?:\[\s*)?!\[([^\]]*)\]\(\s*<?([^)>\s]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)(?:\s*\]\([^)\s]*\))?"#)

    /// A paragraph as its words and the pictures between them, in order. Code that shows how to write one stays code.
    private static func split(_ text: String) -> [MarkdownBlock] {
        guard text.contains("!["), let picture else { return [.paragraph(text)] }
        let codes = text.contains("`") ? spans(of: #"(`+)[^`](?:.*?[^`])?\1(?!`)"#, in: text) : []
        var blocks: [MarkdownBlock] = [], row: [Picture] = [], last = text.startIndex
        func words(_ part: Substring) {
            let said = part.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !said.isEmpty else { return }
            if !row.isEmpty { blocks.append(.pictures(row)); row = [] }
            blocks.append(.paragraph(said))
        }
        for match in picture.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let whole = Range(match.range, in: text), let alt = Range(match.range(at: 1), in: text), let source = Range(match.range(at: 2), in: text), !codes.contains(where: { $0.overlaps(whole) }) else { continue }
            words(text[last..<whole.lowerBound])
            row.append(Picture(alt: String(text[alt]), source: String(text[source])))
            last = whole.upperBound
        }
        words(text[last...])
        if !row.isEmpty { blocks.append(.pictures(row)) }
        return blocks
    }
    private static func withoutPictures(_ text: String) -> (String, [Picture]) {
        guard text.contains("![") else { return (text, []) }
        var words: [String] = [], pictures: [Picture] = []
        for block in split(text) { if case .paragraph(let said) = block { words.append(said) } else if case .pictures(let row) = block { pictures += row } }
        return (words.joined(separator: " "), pictures)
    }
    private static func spans(of pattern: String, in text: String) -> [Range<String.Index>] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text) }
    }

    // MARK: lines

    private static func headingLine(_ line: String) -> (Int, String)? {
        let hashes = line.prefix { $0 == "#" }.count
        guard (1...6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
        return (hashes, line.dropFirst(hashes).trimmingCharacters(in: .whitespaces).replacingOccurrences(of: #"\s+#+$"#, with: "", options: .regularExpression))
    }
    /// The line under a title: "===" for the first level, "---" for the second.
    private static func underline(_ line: String) -> Int? {
        guard line.count >= 2 else { return nil }
        return line.allSatisfy { $0 == "=" } ? 1 : line.allSatisfy { $0 == "-" } ? 2 : nil
    }
    private static func isRule(_ line: String) -> Bool {
        let compact = line.filter { !$0.isWhitespace }
        return compact.count >= 3 && (compact.allSatisfy { $0 == "-" } || compact.allSatisfy { $0 == "*" } || compact.allSatisfy { $0 == "_" })
    }
    /// The line under a table's header, as the side each column is set to; nil for any other line.
    private static func tableRule(_ line: String) -> [HorizontalAlignment]? {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|"), trimmed.contains("-"), trimmed.allSatisfy({ "|-: ".contains($0) }) else { return nil }
        let marks = cells(trimmed)
        guard marks.allSatisfy({ $0.range(of: "^:?-+:?$", options: .regularExpression) != nil }) else { return nil }
        return marks.map { $0.hasSuffix(":") ? ($0.hasPrefix(":") ? .center : .trailing) : .leading }
    }
    /// A row's cells: split at each "|" that isn't escaped.
    private static func cells(_ line: String) -> [String] {
        var row = line.trimmingCharacters(in: .whitespaces)
        if row.hasPrefix("|") { row.removeFirst() }
        if row.hasSuffix("|"), !row.hasSuffix("\\|") { row.removeLast() }
        var cells = [""], escaped = false
        for character in row {
            if escaped { cells[cells.count - 1] += character == "|" ? "|" : "\\\(character)"; escaped = false }
            else if character == "\\" { escaped = true }
            else if character == "|" { cells.append("") }
            else { cells[cells.count - 1].append(character) }
        }
        if escaped { cells[cells.count - 1] += "\\" }
        return cells.map { $0.trimmingCharacters(in: .whitespaces) }
    }
    private static func listItem(_ line: String) -> (text: String, indent: Int, ordered: Bool, number: Int?)? {
        let indent = line.prefix { $0 == " " }.count
        let rest = line.dropFirst(indent)
        if let first = rest.first, "-*+•".contains(first), rest.dropFirst().first == " " {
            // "* * *" and "- - -" are rules.
            if isRule(String(rest)) { return nil }
            return (rest.dropFirst(2).trimmingCharacters(in: .whitespaces), indent, false, nil)
        }
        let digits = rest.prefix { $0.isASCII && $0.isNumber }
        if !digits.isEmpty, digits.count < 5, rest.dropFirst(digits.count).hasPrefix(". ") || rest.dropFirst(digits.count).hasPrefix(") ") {
            return (rest.dropFirst(digits.count + 2).trimmingCharacters(in: .whitespaces), indent, true, Int(digits))
        }
        return nil
    }
}

// MARK: - Code

struct CodeBlock: View {
    let language: String
    let code: String
    /// "Find in chat" is open: the whole code shows, with its matches lit up.
    var light: ((String) -> AttributedString)?
    @State private var copied = false
    @State private var expanded = false
    /// The code as it was last coloured: while more of it arrives, what is new stands plain for a moment.
    @State private var colored: (code: String, lines: [AttributedString]) = ("", [])
    @Environment(\.colorScheme) private var scheme
    private let collapsedLines = 24
    private var lines: Int { code.reduce(1) { $1 == "\n" ? $0 + 1 : $0 } }
    private var long: Bool { lines > collapsedLines + 6 }
    private var theme: CodeSyntaxTheme { CodeAppearance.shared.theme(dark: scheme == .dark) }

    var body: some View {
        let theme = theme
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "Code" : language).font(.caption.weight(.medium)).foregroundStyle(theme.plain.opacity(0.65))
                Spacer()
                Button {
                    UIPasteboard.general.string = code
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.6)); copied = false }
                } label: {
                    Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc").font(.caption.weight(.medium)).foregroundStyle(copied ? Theme.success : theme.plain.opacity(0.65)).labelStyle(.titleAndIcon)
                        .padding(.vertical, 10).padding(.leading, 20).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel("Copy code")
            }
            .padding(.horizontal, 14)
            Divider().overlay(theme.plain.opacity(0.1))
            ScrollView(.horizontal, showsIndicators: false) {
                Text(light?(code) ?? shown).font(.system(size: 13.5, design: .monospaced)).foregroundStyle(theme.plain).lineSpacing(3).fixedSize(horizontal: true, vertical: false).padding(14)
                    .environment(\.layoutDirection, .leftToRight).textSelection(.enabled)
            }
            if long, light == nil {
                Divider().overlay(theme.plain.opacity(0.1))
                Button { withAnimation(.snappy) { expanded.toggle() } } label: {
                    Text(expanded ? "Show less" : "Show all \(lines) lines").font(.caption.weight(.medium)).foregroundStyle(theme.plain.opacity(0.8)).frame(maxWidth: .infinity, minHeight: 40).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
        .background(theme.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .task(id: "\(theme.id)|\(language)|\(code)") {
            guard let name = CodeSyntax.language(fence: language) else { colored = ("", []); return }
            let source = code
            let lines = await CodeHighlighting.lines(source.components(separatedBy: "\n"), language: name, theme: theme)
            if !Task.isCancelled { colored = (source, lines) }
        }
    }

    private var shown: AttributedString {
        let cut = long && !expanded
        let visible = cut ? code.split(separator: "\n", maxSplits: collapsedLines, omittingEmptySubsequences: false).prefix(collapsedLines).joined(separator: "\n") : code
        var text = AttributedString()
        if !colored.lines.isEmpty, code.hasPrefix(colored.code) {
            // The last coloured line may have grown since: it waits with the rest.
            let ready = colored.code == code ? colored.lines : Array(colored.lines.dropLast())
            let taken = ready.prefix(cut ? collapsedLines : ready.count)
            for (index, line) in taken.enumerated() { if index > 0 { text += AttributedString("\n") }; text += line }
            let rest = visible.components(separatedBy: "\n").dropFirst(taken.count)
            if !rest.isEmpty { text += AttributedString((taken.isEmpty ? "" : "\n") + rest.joined(separator: "\n")) }
        } else { text = AttributedString(visible) }
        return cut ? text + AttributedString("\n…") : text
    }
}

// MARK: - Tables

struct MarkdownTable: View {
    let header: [String]
    let rows: [[String]]
    var sides: [HorizontalAlignment] = []
    var findID = ""
    @State private var room: CGFloat = 0
    @Environment(\.fontResolutionContext) private var fontContext

    var body: some View {
        let widths = Self.widths(natural(), room: room)
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                row(header, role: .header, widths: widths).background(Theme.fill)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, cells in
                    row(cells, role: .cell, widths: widths).overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
    }

    private func row(_ cells: [String], role: ReplyText.Role, widths: [CGFloat]) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { column, cell in
                let side = sides.indices.contains(column) ? sides[column] : .leading
                ReplyText(source: cell, role: role, findID: findID, line: -1)
                    .frame(width: max(0, (widths.indices.contains(column) ? widths[column] : 120) - Self.margin * 2), alignment: Alignment(horizontal: side, vertical: .top))
                    .padding(.horizontal, Self.margin).padding(.vertical, 8)
            }
        }
        .accessibilityElement(children: .combine)
    }

    static let margin: CGFloat = 12

    /// How wide each column would be with nothing wrapped.
    private func natural() -> [CGFloat] {
        let cell = ReplyText.font(.cell).resolve(in: fontContext).ctFont as UIFont, head = ReplyText.font(.header).resolve(in: fontContext).ctFont as UIFont
        return header.indices.map { column in
            ([(header[column], head)] + rows.prefix(60).map { ($0.indices.contains(column) ? $0[column] : "", cell) }).map { text, font in
                String(MarkdownInline.attributed(text).characters).components(separatedBy: "\n").map { ($0 as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
            }.max().map { ($0 * 1.04).rounded(.up) + Self.margin * 2 + 2 } ?? 0
        }
    }

    /// Columns that fit fill the page. Ones that don't share it, the narrow ones keeping what they need, as long as each
    /// stays readable; beyond that the table scrolls sideways.
    static func widths(_ natural: [CGFloat], room: CGFloat) -> [CGFloat] {
        guard room > 0, !natural.isEmpty else { return natural.map { min($0, 220) } }
        let total = natural.reduce(0, +)
        if total <= room { let spare = (room - total) / CGFloat(natural.count); return natural.map { $0 + spare } }
        let least: CGFloat = 112
        if natural.reduce(0, { $0 + min($1, least) }) <= room {
            var widths = natural.map { min($0, least) }, left = room - widths.reduce(0, +)
            // What is left goes round until no column wants more or nothing is left.
            while left > 0.5 {
                let wanting = widths.indices.filter { widths[$0] < natural[$0] - 0.5 }
                guard !wanting.isEmpty else { break }
                let share = left / CGFloat(wanting.count)
                for index in wanting { let more = min(share, natural[index] - widths[index]); widths[index] += more; left -= more }
            }
            return widths
        }
        return natural.map { min($0, 200) }
    }
}

// MARK: - Math

/// LaTeX as plain Unicode: Greek letters, fractions, roots, sums, indices and the usual symbols. It is not typesetting,
/// but it reads as the formula it is.
enum MathText {
    private static let symbols: [String: String] = [
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ", "eta": "η", "theta": "θ", "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ", "tau": "τ", "phi": "φ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π", "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
        "times": "×", "cdot": "·", "div": "÷", "pm": "±", "mp": "∓", "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "neq": "≠", "ne": "≠", "approx": "≈", "equiv": "≡", "sim": "∼", "propto": "∝",
        "infty": "∞", "partial": "∂", "nabla": "∇", "forall": "∀", "exists": "∃", "in": "∈", "notin": "∉", "subset": "⊂", "subseteq": "⊆", "cup": "∪", "cap": "∩", "emptyset": "∅",
        "to": "→", "rightarrow": "→", "leftarrow": "←", "Rightarrow": "⇒", "Leftarrow": "⇐", "leftrightarrow": "↔", "Leftrightarrow": "⇔", "mapsto": "↦",
        "sum": "∑", "prod": "∏", "int": "∫", "oint": "∮", "sqrt": "√", "ldots": "…", "cdots": "⋯", "dots": "…", "degree": "°", "circ": "∘", "neg": "¬", "land": "∧", "lor": "∨", "angle": "∠", "perp": "⊥", "parallel": "∥",
        "quad": " ", "qquad": "  ", ",": " ", ";": " ", "!": "", "left": "", "right": "", "displaystyle": "", "mathrm": "", "mathbf": "", "text": "", "operatorname": "",
    ]
    private static let superscripts: [Character: Character] = ["0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", "n": "ⁿ", "i": "ⁱ"]
    private static let subscripts: [Character: Character] = ["0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
        "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ", "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ", "p": "ₚ", "r": "ᵣ", "s": "ₛ", "t": "ₜ", "u": "ᵤ", "v": "ᵥ", "x": "ₓ"]

    /// A formula in a line: where it stands with its marks, and what is between them.
    struct Span { let range: Range<String.Index>; let tex: String }

    static func formulas(in source: String) -> [String] { spans(in: source).map(\.tex) }

    /// `$…$`, `$$…$$` and `\(…\)` inside a line. A dollar opens a formula only when no space follows it and closes one only
    /// when none precedes it, and an amount ("$5 and $6", "($299)") is never one; code is left alone. The desktop's rule.
    static func spans(in source: String) -> [Span] {
        guard source.contains("$") || source.contains("\\(") else { return [] }
        let text = Array(source.indices), count = text.count
        func at(_ i: Int) -> Character? { i >= 0 && i < count ? source[text[i]] : nil }
        func index(_ i: Int) -> String.Index { i < count ? text[i] : source.endIndex }
        func find(_ mark: String, from: Int) -> Int? { from <= count ? source.range(of: mark, range: index(from)..<source.endIndex).map { source.distance(from: source.startIndex, to: $0.lowerBound) } : nil }
        var found: [Span] = [], dollars: [Int] = []
        var i = 0
        while i < count {
            switch at(i) {
            case "\\":
                if at(i + 1) == "(", let close = find("\\)", from: i + 2) {
                    found.append(Span(range: index(i)..<index(close + 2), tex: source[index(i + 2)..<index(close)].trimmingCharacters(in: .whitespaces)))
                    i = close + 2
                } else { i += 2 }
            case "`":
                var ticks = 1
                while at(i + ticks) == "`" { ticks += 1 }
                i = find(String(repeating: "`", count: ticks), from: i + ticks).map { $0 + ticks } ?? i + ticks
            case "$" where at(i + 1) == "$":
                if let close = find("$$", from: i + 2) {
                    let tex = source[index(i + 2)..<index(close)].trimmingCharacters(in: .whitespacesAndNewlines)
                    if !tex.isEmpty { found.append(Span(range: index(i)..<index(close + 2), tex: tex)) }
                    i = close + 2
                } else { i += 2 }
            case "$":
                if source[index(i)...].range(of: amount, options: [.regularExpression, .caseInsensitive]) == nil { dollars.append(i) }
                i += 1
            default: i += 1
            }
        }
        var k = 0
        while k < dollars.count {
            let open = dollars[k]
            let opens = at(open + 1).map { !$0.isWhitespace } ?? false && !(at(open - 1).map { $0.isLetter || $0.isNumber } ?? false)
            let close = opens ? dollars[(k + 1)...].firstIndex { at($0 - 1).map { !$0.isWhitespace } ?? false && !(at($0 + 1)?.isNumber ?? false) && $0 - open > 1 } : nil
            if let close {
                let range = index(open)..<index(dollars[close] + 1)
                if !found.contains(where: { $0.range.overlaps(range) }) { found.append(Span(range: range, tex: String(source[index(open + 1)..<index(dollars[close])]))) }
                k = close + 1
            } else { k += 1 }
        }
        return found.sorted { $0.range.lowerBound < $1.range.lowerBound }
    }
    private static let amount = #"^\$\d[\d,]*(?:\.\d+)?(?=$|[\s)\]},;:!?/%\u2013\u2014-]|\.(?:\s|$)|[kmb]\b|\s*(?:million|billion|thousand|usd|dollars?)\b)"#

    /// The line with its formulas as readable text or, `marked`, as links the text view turns into set formulas.
    static func replacingInline(_ source: String, marked: Bool = false) -> String {
        let spans = spans(in: source)
        guard !spans.isEmpty else { return source }
        var output = "", last = source.startIndex
        for span in spans {
            output += source[last..<span.range.lowerBound]
            // Nothing in a formula's reading is Markdown.
            let reading = plain(span.tex).replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: #"([\\`*_\[\]<>~!#|])"#, with: #"\\$1"#, options: .regularExpression)
            output += marked ? "[\(reading.isEmpty ? " " : reading)](\(ReplyTextBuilder.url(ReplyTextBuilder.mathScheme, span.tex).absoluteString))" : "*\(reading.trimmingCharacters(in: .whitespaces))*"
            last = span.range.upperBound
        }
        return output + source[last...]
    }

    static func plain(_ latex: String) -> String {
        var text = latex
        // \frac{a}{b} -> (a)/(b); \sqrt{x} -> √(x)
        text = replace(#"\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}"#, in: text) { "(\($0[1]))/(\($0[2]))" }
        text = replace(#"\\sqrt\s*\{([^{}]*)\}"#, in: text) { "√(\($0[1]))" }
        text = replace(#"\\(?:mathrm|mathbf|text|operatorname|mathit|mathcal|mathbb)\s*\{([^{}]*)\}"#, in: text) { $0[1] }
        text = replace(#"\\([A-Za-z]+|[,;!])"#, in: text) { symbols[$0[1]] ?? $0[1] }
        text = replace(#"\^\{([^{}]*)\}"#, in: text) { script($0[1], table: superscripts, mark: "^") }
        text = replace(#"\^([A-Za-z0-9+\-])"#, in: text) { script($0[1], table: superscripts, mark: "^") }
        text = replace(#"_\{([^{}]*)\}"#, in: text) { script($0[1], table: subscripts, mark: "_") }
        text = replace(#"_([A-Za-z0-9+\-])"#, in: text) { script($0[1], table: subscripts, mark: "_") }
        return text.replacingOccurrences(of: "{", with: "").replacingOccurrences(of: "}", with: "").replacingOccurrences(of: "\\", with: "")
    }

    private static func script(_ text: String, table: [Character: Character], mark: String) -> String {
        let mapped = text.map { table[$0] }
        if mapped.allSatisfy({ $0 != nil }) { return String(mapped.compactMap { $0 }) }
        return text.count == 1 ? "\(mark)\(text)" : "\(mark)(\(text))"
    }

    private static func replace(_ pattern: String, in text: String, _ transform: ([String]) -> String) -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return text }
        var output = ""
        var last = text.startIndex
        for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let whole = Range(match.range, in: text) else { continue }
            let groups = (0..<match.numberOfRanges).map { index in Range(match.range(at: index), in: text).map { String(text[$0]) } ?? "" }
            output += text[last..<whole.lowerBound]
            output += transform(groups)
            last = whole.upperBound
        }
        output += text[last...]
        return output
    }
}
