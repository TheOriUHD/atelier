import Foundation

/// Dictated words in a message box the person can edit while they speak: packages/client/src/spoken-text.ts in Swift, where
/// it is explained. Keep the two and their tests alike.
///
/// The newest words are live: grey, and still changed by the speech service. Once the person has changed anything and speaks
/// on, all that stands there is ordinary text, and only what is said from then on is live.
struct SpokenText: Equatable {
    /// What the box shows, and which part of it is live.
    private(set) var value: [Character]
    private(set) var from: Int
    private(set) var to: Int
    /// The ordinary text the live words stand in, and the box with nothing live in it.
    private var before: [Character]
    private var after: [Character]
    private var base: [Character]
    /// Everything heard, and the part of it that is ordinary text by now.
    private(set) var heard = ""
    private var settled = ""
    /// The person changed something since the last words.
    private(set) var edited = false

    var text: String { String(value) }
    var live: String { String(value[from..<to]) }
    /// Whether words of this dictation, or changes of the person, are in the box for good.
    var touched: Bool { edited || !settled.isEmpty }
    /// The live part as a text view counts.
    var liveRange: NSRange { NSRange(location: String(value[..<from]).utf16.count, length: live.utf16.count) }

    init(_ text: String, at range: Range<Int>? = nil) {
        let all = Array(text)
        let place = range.map { $0.clamped(to: 0..<all.count) } ?? all.count..<all.count
        value = all; base = all
        from = place.lowerBound; to = place.lowerBound
        before = Array(all[..<place.lowerBound]); after = Array(all[place.upperBound...])
    }

    // MARK: finding the settled part again

    private static func isLetter(_ c: Character) -> Bool { c.unicodeScalars.first.map { CharacterSet.alphanumerics.contains($0) } ?? false }
    private static func isWord(_ c: Character) -> Bool { isLetter(c) || c == "'" || c == "’" }
    /// Writing without spaces between words: what follows the settled part is new words, never the rest of one.
    private static func noSpaces(_ c: Character) -> Bool {
        guard let v = c.unicodeScalars.first?.value else { return false }
        return (0x0E00...0x0E7F).contains(v) || (0x3040...0x30FF).contains(v) || (0x3400...0x9FFF).contains(v) || (0xF900...0xFAFF).contains(v) || (0x20000...0x3FFFF).contains(v)
    }
    private static let look = 60, drift = 30

    /// Where the settled words end in what was heard now: the place that fits their letters best, nearest to where they ended.
    static func settledEnd(_ heard: [Character], _ settled: [Character]) -> Int {
        let old = settled.filter(isLetter).map { $0.lowercased() }
        guard !old.isEmpty else { return 0 }
        let places = heard.indices.filter { isLetter(heard[$0]) }
        let tail = Array(old.suffix(look)), start = max(0, old.count - tail.count - drift)
        let part = places.dropFirst(start).prefix(old.count + drift - start).map { heard[$0].lowercased() }
        let whole = tail.count == old.count
        var row = (0...part.count).map { whole ? $0 : 0 }
        for (i, c) in tail.enumerated() {
            var next = [i + 1]
            for j in 0..<part.count { next.append(min(row[j] + (part[j] == c ? 0 : 1), row[j + 1] + 1, next[j] + 1)) }
            row = next
        }
        let expected = old.count - start
        var best = 0
        for j in row.indices where row[j] < row[best] || (row[j] == row[best] && abs(j - expected) < abs(best - expected)) { best = j }
        let count = start + best
        return count == 0 || count > places.count ? (count == 0 ? 0 : heard.count) : places[count - 1] + 1
    }

    /// What is new after the settled words: the rest of a word that was still being heard, a comma or full stop right after
    /// it, the new words.
    private static func after(_ settled: String, in heard: String) -> (rest: [Character], mark: [Character], words: [Character]) {
        if settled.isEmpty { return ([], [], trimmed(Array(heard)[...])) }
        let all = Array(heard), end = settledEnd(all, Array(settled))
        let new = all[end...]
        let rest = new.first.map(noSpaces) == true ? [] : Array(new.prefix(while: isWord))
        let mark = Array(new.dropFirst(rest.count).prefix { !isLetter($0) && !$0.isWhitespace })
        return (rest, mark, trimmed(new.dropFirst(rest.count + mark.count)))
    }
    private static func trimmed(_ text: ArraySlice<Character>) -> [Character] { Array(String(text).trimmingCharacters(in: .whitespacesAndNewlines)) }
    private static func lastWord(_ text: ArraySlice<Character>) -> [Character] { Array(text.reversed().prefix(while: isWord).reversed()) }
    private static func spaced(_ left: [Character], _ right: [Character]) -> Bool {
        guard let l = left.last, let r = right.first else { return false }
        return !l.isWhitespace && !r.isWhitespace && !(noSpaces(l) && noSpaces(r))
    }

    // MARK: words, edits, the end

    /// Everything heard so far came in. Returns whether there are new words, after which the cursor belongs.
    @discardableResult mutating func hear(_ words: String) -> Bool {
        if !edited {
            let found = Self.after(settled, in: words)
            // The mark belongs to the word before it, unless one stands there already.
            let mark = before.last.map(Self.isLetter) == true ? found.mark : []
            let live = mark + (Self.spaced(mark, found.words) ? [" "] : []) + found.words
            let grew = words.count(where: Self.isLetter) > heard.count(where: Self.isLetter)
            heard = words
            guard !live.isEmpty else { value = base; from = before.count; to = from; return grew }
            let left = mark.isEmpty && Self.spaced(before, live) ? before + [" "] : before
            value = left + live + (Self.spaced(live, after) ? [" "] : []) + after
            from = left.count; to = left.count + live.count
            return grew
        }
        let (rest, _, new) = Self.after(heard, in: words)
        var seen = heard
        // The word that was still being heard when the person began to edit is finished, if it still stands there.
        let word = Self.lastWord(Array(heard)[...])
        if !rest.isEmpty, !word.isEmpty, Self.lastWord(value[..<to]) == word, to == value.count || !Self.isLetter(value[to]) {
            value.insert(contentsOf: rest, at: to)
            to += rest.count
            seen = String(Array(words).prefix(Self.settledEnd(Array(words), Array(heard)) + rest.count))
        }
        guard new.contains(where: Self.isLetter) else { heard = seen; return false }
        // New words: all that stands there is ordinary text now. They go on after the dictated part, or at the end of the box.
        let end = after.isEmpty ? value.count : to
        before = Array(value[..<end]); after = Array(value[end...]); base = value
        from = end; to = end; heard = seen; settled = seen; edited = false
        hear(words)
        return true
    }

    /// The person changed the box: the live part keeps to its words, grown or shrunk by what was changed in it.
    mutating func edit(_ text: String) {
        let new = Array(text)
        guard new != value else { return }
        let most = min(new.count, value.count)
        var start = 0
        while start < most, new[start] == value[start] { start += 1 }
        var tail = 0
        while tail < most - start, new[new.count - 1 - tail] == value[value.count - 1 - tail] { tail += 1 }
        let oldEnd = value.count - tail, grown = new.count - value.count
        let end = to >= oldEnd ? to + grown : min(to, start)
        from = from == to ? end : from > start && from >= oldEnd ? from + grown : min(from, start)
        to = end; value = new; edited = true
    }

    /// What stays when the dictation is dropped: everything but the words still live.
    var dropped: String {
        guard edited else { return String(base) }
        var left = value[..<from]
        let right = value[to...]
        if left.last?.isWhitespace == true, right.first.map(\.isWhitespace) ?? true { left = left.dropLast() }
        return String(left + right)
    }
}
