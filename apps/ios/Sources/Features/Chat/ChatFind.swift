import SwiftUI

/// Find in this chat: every place the words stand in what was said, lit up in the conversation, and one after the other.
@MainActor @Observable final class ChatFind {
    /// One match: in which text of which turn, in which of its lines, and which one there.
    struct Spot: Equatable { let turn: String; let block: String; let line: Int; let nth: Int }
    var open = false
    /// Counted up each time it is asked for, also when it is open already: the words go into its field again.
    var asked = 0
    var query = ""
    private(set) var spots: [Spot] = []
    private(set) var index = 0
    @ObservationIgnored private var lines: [(turn: String, block: String, texts: [String])] = []
    static let most = 2000

    var current: Spot? { spots.indices.contains(index) ? spots[index] : nil }
    var words: String { query.trimmingCharacters(in: .whitespaces).isEmpty ? "" : query }

    /// Reads the conversation once; typing then only looks through it.
    func read(_ turns: [Turn]) {
        lines = turns.flatMap { turn in
            turn.blocks.compactMap { block in
                guard case .text(let id, let text) = block else { return nil }
                return (turn.id, id, turn.role == .assistant ? MarkdownBlock.known(text).flatMap(\.shownLines) : [text])
            }
        }
        search(keeping: current)
    }

    /// Starts at the newest match, where the person is; `keeping` stays on the one they were at.
    func search(keeping: Spot? = nil) {
        let words = words
        spots = []
        guard !words.isEmpty else { index = 0; return }
        for (turn, block, texts) in lines {
            for (line, text) in texts.enumerated() {
                for nth in 0..<Self.ranges(of: words, in: text).count { spots.append(Spot(turn: turn, block: block, line: line, nth: nth)) }
            }
            if spots.count > Self.most { break }
        }
        index = keeping.flatMap { spots.firstIndex(of: $0) } ?? max(0, spots.count - 1)
    }

    func step(_ by: Int) { if !spots.isEmpty { index = (index + by + spots.count) % spots.count } }
    func close() { open = false; query = ""; spots = []; lines = []; index = 0 }

    static func ranges(of words: String, in text: String) -> [Range<String.Index>] {
        guard !words.isEmpty else { return [] }
        var found: [Range<String.Index>] = [], from = text.startIndex
        while from < text.endIndex, let range = text.range(of: words, options: .caseInsensitive, range: from..<text.endIndex) {
            found.append(range)
            from = range.upperBound
        }
        return found
    }

    func light(_ source: AttributedString, block: String, line: Int) -> AttributedString {
        guard open, !words.isEmpty else { return source }
        var text = source
        let plain = String(text.characters)
        for (nth, range) in Self.ranges(of: words, in: plain).enumerated() {
            guard let lower = AttributedString.Index(range.lowerBound, within: text), let upper = AttributedString.Index(range.upperBound, within: text) else { continue }
            let isCurrent = current == Spot(turn: current?.turn ?? "", block: block, line: line, nth: nth)
            text[lower..<upper].backgroundColor = Theme.waiting.opacity(isCurrent ? 1 : 0.35)
            if isCurrent { text[lower..<upper].foregroundColor = .black }
        }
        return text
    }

    static func anchor(_ block: String, _ line: Int) -> String { "find|\(block)|\(line)" }
}

private struct ChatFindKey: EnvironmentKey { static let defaultValue: ChatFind? = nil }
extension EnvironmentValues {
    var chatFind: ChatFind? { get { self[ChatFindKey.self] } set { self[ChatFindKey.self] = newValue } }
}

extension MarkdownBlock {
    /// The block's lines as a person sees them, in the order the view draws them (`MarkdownView.view(for:)`).
    var shownLines: [String] {
        func plain(_ source: String) -> String { String(MarkdownInline.attributed(source).characters) }
        switch self {
        case .heading(_, let text), .paragraph(let text), .quote(let text): return [plain(text)]
        case .list(let items): return items.map { plain($0.text) }
        case .code(_, let code): return [code]
        case .table(let header, let rows, _): return [([header] + rows).map { $0.map(plain).joined(separator: "\t") }.joined(separator: "\n")]
        case .math, .rule, .pictures: return []
        }
    }
}

struct ChatFindBar: View {
    @Bindable var find: ChatFind
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Theme.inkMuted).accessibilityHidden(true)
            TextField("Find in chat", text: $find.query).focused($focused).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
                .onSubmit { find.step(-1); focused = true }
            if !find.words.isEmpty {
                Text(find.spots.isEmpty ? "None" : "\(find.index + 1) of \(find.spots.count)").font(.footnote.monospacedDigit()).foregroundStyle(Theme.inkMuted).fixedSize()
                    .accessibilityLabel(find.spots.isEmpty ? "No matches" : "Match \(find.index + 1) of \(find.spots.count)")
            }
            Button { find.step(-1) } label: { Image(systemName: "chevron.up").frame(width: 32, height: 36).contentShape(Rectangle()) }.disabled(find.spots.isEmpty).pointer(.rect(cornerRadius: 10), on: !find.spots.isEmpty).called("Previous match")
            Button { find.step(1) } label: { Image(systemName: "chevron.down").frame(width: 32, height: 36).contentShape(Rectangle()) }.disabled(find.spots.isEmpty).pointer(.rect(cornerRadius: 10), on: !find.spots.isEmpty).called("Next match")
            Button { withAnimation(.snappy) { find.close() } } label: { Image(systemName: "xmark").frame(width: 32, height: 36).contentShape(Rectangle()) }.keyboardShortcut(.escape, modifiers: []).pointer(.rect(cornerRadius: 10)).called("Close find")
        }
        .buttonStyle(.plain).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.ink)
        .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 4)
        .glassEffect(.regular, in: .capsule)
        .frame(maxWidth: Theme.readingWidth).padding(.horizontal, 14).padding(.vertical, 6)
        .onAppear { focused = true }
        .onChange(of: find.asked) { _, _ in focused = true }
        .task(id: find.query) {
            try? await Task.sleep(for: .milliseconds(120))
            if !Task.isCancelled { find.search() }
        }
        .onKeyPress(.return, phases: .down) { press in
            guard press.modifiers.contains(.shift) else { return .ignored }
            find.step(1)
            return .handled
        }
    }
}

/// Above what came since the person last read the conversation, on any of their devices.
struct ChatNewLine: View {
    /// Where the page scrolls to.
    static let place = "new"
    var body: some View {
        HStack(spacing: 12) {
            Rectangle().fill(Theme.finished.opacity(0.4)).frame(height: 1)
            Text("New").font(.footnote.weight(.medium)).foregroundStyle(Theme.finished)
            Rectangle().fill(Theme.finished.opacity(0.4)).frame(height: 1)
        }
        .accessibilityElement(children: .combine).accessibilityLabel("New messages").accessibilityAddTraits(.isHeader)
    }
}
