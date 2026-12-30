import SwiftUI

// What a reply needs to know about its conversation while it is drawn: the pictures it can name, the pages it read, the
// folder its files are in, and how a file, a pane or a selection is opened. `ReplySurface` provides all of it.

/// Text the server quoted at the model has Atelier's own tags written with "‹", so the model never takes them for
/// instructions; people see and copy them as they were.
enum ReplyTags {
    private static let names: Set<String> = ["context-update", "workspace_content_settings", "instructions", "env", "project", "document", "command", "user_instructions", "available_skills", "skill", "connector_instructions", "tool_call", "tool_result", "transcript", "page", "memory"]
    private static let pattern = try? NSRegularExpression(pattern: "‹(\\s*(/?)\\s*(" + names.sorted { $0.count > $1.count }.joined(separator: "|") + "))(?=(\\s*/?>|\\s+[A-Za-z_][\\w:-]*\\s*=\\s*\"|\\s+[A-Za-z_]))", options: .caseInsensitive)

    static func unescape(_ text: String) -> String {
        guard text.contains("‹"), let pattern else { return text }
        var output = "", last = text.startIndex
        for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            let group = { (index: Int) in Range(match.range(at: index), in: text).map { String(text[$0]) } ?? "" }
            guard let whole = Range(match.range, in: text) else { continue }
            // A one-word name in another case is usually code: `Promise‹Env>` stays unless it closes or carries a value.
            let name = group(3)
            guard names.contains(name) || name.contains("-") || name.contains("_") || group(2) == "/" || group(4).contains("\"") else { continue }
            output += text[last..<whole.lowerBound] + "<" + group(1)
            last = whole.upperBound
        }
        return output + text[last...]
    }
}

// MARK: - Pictures

/// The pictures of a conversation by the names a reply can use for them: `atelier-image:img_1a2b3c4d`, the file they
/// came from, or that file's name alone. As the desktop does it (`session-images.tsx`).
struct ReplyImages: Equatable {
    private(set) var byID: [String: JSON] = [:]
    private(set) var byPath: [String: String] = [:]
    var isEmpty: Bool { byID.isEmpty }

    static func id(blob: String) -> String { "img_" + blob.prefix(8) }
    /// One spelling per path: forward slashes, no leading "./", and no difference between upper and lower case.
    static func key(_ path: String) -> String {
        var key = path.replacingOccurrences(of: "\\", with: "/").lowercased()
        while key.hasPrefix("./") { key.removeFirst(2) }
        return key
    }

    init(_ messages: [JSON] = []) {
        var asked: [String: String] = [:]
        for message in messages {
            for part in message["parts"].array {
                switch part["type"].string {
                case "image": add(part, path: part["name"].stringOrNil)
                case "tool_call":
                    let input = part["input"]
                    if let path = input["file_path"].stringOrNil ?? input["path"].stringOrNil { asked[part["id"].string] = path }
                case "tool_result":
                    for item in part["content"].array where item["type"].string == "image" { add(item, path: asked[part["callId"].string]) }
                    for item in part["generated"].array where ["", "image"].contains(item["kind"].string) { add(item) }
                    for item in part["pictures"].array { add(item) }
                    let shown = part["shown"]
                    for row in shown["rows"].array { for photo in row["photos"].array { add(photo) } }
                    for item in shown["items"].array where item["photo"] != .null { add(item["photo"]) }
                default: break
                }
            }
        }
    }

    private mutating func add(_ picture: JSON, path: String? = nil) {
        let blob = picture["blob"].string
        guard !blob.isEmpty else { return }
        let id = Self.id(blob: blob)
        byID[id] = .obj(["id": .string(id), "blob": .string(blob), "mime": .string(picture["mime"].string.isEmpty ? "image/png" : picture["mime"].string)])
        guard let path, !path.isEmpty else { return }
        byPath[Self.key(path)] = id
    }

    /// The picture an address in a reply means, or nil: then the reply leaves it out rather than show a broken one.
    func find(_ source: String) -> JSON? {
        if let match = source.range(of: "^atelier-image:/{0,2}img_[0-9a-f]{8}$", options: .regularExpression) {
            return byID[String(source[match].suffix(12))]
        }
        let plain = (source.hasPrefix("sandbox:") ? String(source.dropFirst(8)) : source).split(separator: "?").first.map(String.init) ?? source
        let wanted = Self.key(plain.removingPercentEncoding ?? plain)
        guard !wanted.isEmpty else { return nil }
        if let exact = byPath[wanted] { return byID[exact] }
        // "out/chart.png" for "/home/me/app/out/chart.png", and the other way round.
        if let near = byPath.first(where: { $0.key.hasSuffix("/" + wanted) || wanted.hasSuffix("/" + $0.key) }) { return byID[near.value] }
        let name = wanted.split(separator: "/").last.map(String.init) ?? wanted
        return byPath.first { ($0.key.split(separator: "/").last.map(String.init) ?? $0.key) == name }.flatMap { byID[$0.value] }
    }
}

// MARK: - Sources

struct ReplySource: Equatable, Hashable {
    let url: String
    var title = ""
    var snippet = ""
}

/// The pages a conversation searched and read, by address, for the card behind a source chip.
struct ReplySources: Equatable {
    private(set) var pages: [String: ReplySource] = [:]

    init(_ messages: [JSON] = []) {
        var calls: [String: String] = [:]
        for message in messages {
            for part in message["parts"].array {
                if part["type"].string == "tool_call" { calls[part["id"].string] = part["name"].string; continue }
                guard part["type"].string == "tool_result", !part["isError"].bool, let name = calls[part["callId"].string], name == "WebSearch" || name == "WebFetch" else { continue }
                let text = part["content"].array.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n")
                for page in name == "WebSearch" ? Self.search(text) : Self.fetch(text) { merge(page) }
            }
        }
    }

    private mutating func merge(_ page: ReplySource) {
        let key = Self.key(page.url)
        // A page that was read says more than its search result.
        let known = pages[key]
        pages[key] = ReplySource(url: page.url, title: page.title.isEmpty ? known?.title ?? "" : page.title, snippet: page.snippet.isEmpty ? known?.snippet ?? "" : page.snippet)
    }

    func page(_ url: String) -> ReplySource? { pages[Self.key(url)] }

    /// The same page however it was written: no fragment, "www." or closing slash.
    static func key(_ url: String) -> String {
        var key = url.split(separator: "#", omittingEmptySubsequences: false).first.map(String.init) ?? url
        key = key.replacingOccurrences(of: #"^https?://(www\d?\.)?"#, with: "", options: [.regularExpression, .caseInsensitive])
        while key.hasSuffix("/") { key.removeLast() }
        let parts = key.split(separator: "/", maxSplits: 1).map(String.init)
        return parts.count > 1 ? parts[0].lowercased() + "/" + parts[1] : key.lowercased()
    }

    /// "1. Title", the address on its own line, then indented lines about it.
    static func search(_ text: String) -> [ReplySource] {
        let lines = text.components(separatedBy: "\n")
        var pages: [ReplySource] = []
        for i in lines.indices.dropLast() {
            guard let number = lines[i].range(of: #"^\d+\. "#, options: .regularExpression),
                  let address = lines[i + 1].split(whereSeparator: \.isWhitespace).first.map(String.init), address.hasPrefix("https://") || address.hasPrefix("http://") else { continue }
            let about = lines[(i + 2)...].prefix { $0.range(of: #"^ {3}\S"#, options: .regularExpression) != nil }.map { $0.trimmingCharacters(in: .whitespaces) }
            let snippet = about.first { $0.range(of: "^(Published|Source|Page):", options: .regularExpression) == nil } ?? ""
            pages.append(ReplySource(url: address, title: lines[i][number.upperBound...].trimmingCharacters(in: .whitespaces), snippet: snippet))
        }
        return pages
    }

    /// "Source: address", maybe "Title: …", then the page: its first paragraph says what it is.
    static func fetch(_ text: String) -> [ReplySource] {
        guard text.hasPrefix("Source: "), let url = text.dropFirst(8).split(whereSeparator: \.isWhitespace).first else { return [] }
        let title = text.components(separatedBy: "\n").first { $0.hasPrefix("Title: ") }.map { String($0.dropFirst(7)).trimmingCharacters(in: .whitespaces) } ?? ""
        let body = text.components(separatedBy: "\n\n").dropFirst().first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !$0.hasPrefix("#") && !$0.hasPrefix("![") } ?? ""
        let plain = body.replacingOccurrences(of: #"[*_`\[\]]|\(https?:[^)]*\)"#, with: "", options: .regularExpression).replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return [ReplySource(url: String(url), title: title, snippet: String(plain.prefix(220)))]
    }

    /// The site an address is on, without "www.": "sony.de". Nil for anything that isn't a web address.
    static func site(_ address: String) -> String? {
        guard let url = URL(string: address), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = url.host()?.lowercased() else { return nil }
        return host.replacingOccurrences(of: #"^www\d?\."#, with: "", options: .regularExpression)
    }

    /// Small words a link's text completes: "available on [GitHub](…)" (packages/protocol/src/link-card.ts has the same).
    private static let leadsIn = Set("a an the this that its their his her our your my on at in by from via see to of per and or with using for into like through under as is are called named visit check both auf bei beim von vom im ins am aus über laut siehe und oder mit für zu zum zur nach wie der die das den dem des ein eine einem einen einer ist sind heißt sur dans chez par selon voir et ou avec le la les du de un une en el los las y o con según ver por para nel nella su da e il lo gli".split(separator: " ").map(String.init))

    /// Whether a link reads as a word of its sentence ("is on [GitHub](…).") rather than as a source after a claim: such a
    /// link stays text, because a chip in its place tears the sentence.
    static func isWord(before: String, after: String) -> Bool {
        let lead = before.trimmingCharacters(in: .whitespacesAndNewlines)
        let goesOn = after.range(of: #"^\s*(?:['’]s\b|\p{Ll})"#, options: .regularExpression) != nil
        if lead.isEmpty || lead.range(of: #"[.!?:;…]["”’)]*$"#, options: .regularExpression) != nil {
            return goesOn && after.range(of: #"^\s*(?:and|or|und|oder|et|ou|y|e)\s"#, options: .regularExpression) == nil
        }
        if let last = lead.last, ",–—".contains(last) { return goesOn }
        guard let range = lead.range(of: #"[\p{L}\p{N}'’-]+$"#, options: .regularExpression) else { return false }
        let last = lead[range].lowercased()
        return leadsIn.contains(last) || last.hasSuffix("'s") || last.hasSuffix("’s")
    }

    /// Whether a link is a citation: its text names the site it goes to ("[sony.de](https://www.sony.de/…)").
    static func isSource(_ text: String, _ address: String) -> Bool {
        guard let site = site(address) else { return false }
        let cut = text.range(of: #":\s|\s[–—|-]\s"#, options: .regularExpression)?.lowerBound ?? text.endIndex
        let name = text[..<cut].trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: #"^www\d?\."#, with: "", options: .regularExpression)
        guard !name.isEmpty, name.count <= 40 else { return false }
        if name == site || site.hasSuffix("." + name) { return true }
        // The site's name without its ending: "cined" for cined.com, "sony" for sony.co.uk.
        let parts = site.split(separator: ".").map(String.init)
        let label = parts.indices.first { $0 == parts.count - 2 || (parts.count > 2 && $0 == parts.count - 3 && parts[$0 + 1].count <= 3) }.map { parts[$0] }
        return name.filter { !$0.isWhitespace } == label
    }
}

// MARK: - Files

struct ReplyFile: Equatable, Hashable, Identifiable {
    /// Relative to the folder, with forward slashes.
    let path: String
    var name: String { path.split(separator: "/").last.map(String.init) ?? path }
    var folder: String { path.contains("/") ? String(path.prefix(path.count - name.count - 1)) : "" }
    var id: String { path }
}

enum ReplyPaths {
    /// A path below the folder, relative to it, or nil when it is somewhere else.
    static func inFolder(_ path: String, root: String) -> String? {
        let unix = path.replacingOccurrences(of: "\\", with: "/")
        var base = root.replacingOccurrences(of: "\\", with: "/")
        while base.count > 1, base.hasSuffix("/") { base.removeLast() }
        let windows = base.range(of: "^[A-Za-z]:", options: .regularExpression) != nil
        var rest: String
        if unix.hasPrefix("/") || unix.range(of: "^[A-Za-z]:/", options: .regularExpression) != nil {
            let (a, b) = windows ? (unix.lowercased(), base.lowercased()) : (unix, base)
            guard !base.isEmpty, a.hasPrefix(b + "/") else { return nil }
            rest = String(unix.dropFirst(base.count + 1))
        } else {
            guard !unix.hasPrefix("~") else { return nil }
            rest = unix
        }
        var parts: [String] = []
        for part in rest.split(separator: "/").map(String.init) {
            if part == "." { continue }
            if part == ".." { if parts.isEmpty { return nil }; parts.removeLast(); continue }
            parts.append(part)
        }
        rest = parts.joined(separator: "/")
        return rest.isEmpty ? nil : rest
    }

    /// The file in the folder a link means ("sheet.pdf", "sandbox:/mnt/data/sheet.pdf"), or nil for any other link.
    static func link(_ address: String, root: String) -> String? {
        var path = address
        if path.lowercased().hasPrefix("sandbox:") { path = String(path.dropFirst(8)); while path.hasPrefix("//") { path.removeFirst() } }
        else if path.hasPrefix("#") || path.hasPrefix("?") || path.range(of: #"^[A-Za-z][A-Za-z0-9+.-]+:"#, options: .regularExpression) != nil { return nil }
        path = path.split(whereSeparator: { $0 == "#" || $0 == "?" }).first.map(String.init) ?? path
        path = path.removingPercentEncoding ?? path
        if path.hasPrefix("/mnt/data/") { path = String(path.dropFirst(10)) }
        guard path.range(of: #"\.[A-Za-z0-9]{1,8}$"#, options: .regularExpression) != nil else { return nil }
        return inFolder(path, root: root)
    }

    /// Inline code that names a file: only path characters, and a folder in it or a file ending.
    static func looksLikePath(_ text: String) -> Bool {
        guard text.count <= 300, !text.contains("//"), text.range(of: #"^[\w@~./-]+$"#, options: .regularExpression) != nil, text.range(of: #"^\.+$"#, options: .regularExpression) == nil else { return false }
        return text.range(of: #"[\w-]/[\w.@-]"#, options: .regularExpression) != nil || text.range(of: endings, options: [.regularExpression, .caseInsensitive]) != nil
    }
    private static let endings = #"\.(tsx?|jsx?|mjs|cjs|json|jsonc|md|mdx|txt|css|scss|html?|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|zsh|ya?ml|toml|ini|lock|sql|vue|svelte|xml|svg|png|jpe?g|gif|webp|env|gitignore|dockerignore|mod|sum|gradle|tf|proto|graphql|csv)$"#

    private static let makers: Set<String> = ["Write", "Edit", "SaveImage", "SaveVideo", "SaveAudio"]

    /// What a reply hands over: the files it links to or, when it links none, the ones its tools made.
    static func files(of messages: [JSON], results all: [JSON]? = nil, root: String) -> [ReplyFile] {
        var linked: [String] = [], made: [String] = []
        var failed: [String: Bool] = [:]
        for message in all ?? messages { for part in message["parts"].array where part["type"].string == "tool_result" { failed[part["callId"].string] = part["isError"].bool } }
        let link = try? NSRegularExpression(pattern: #"\]\(<?([^)>\s]+)>?\)"#)
        for message in messages where message["role"].string == "assistant" {
            for part in message["parts"].array {
                if part["type"].string == "text", let link {
                    let text = part["text"].string
                    for match in link.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                        if let range = Range(match.range(at: 1), in: text), let path = self.link(String(text[range]), root: root), !linked.contains(path) { linked.append(path) }
                    }
                } else if part["type"].string == "tool_call", makers.contains(part["name"].string), failed[part["id"].string] == false, let path = inFolder(part["input"]["file_path"].string, root: root) {
                    made.removeAll { $0 == path }
                    made.append(path)
                }
            }
        }
        return (linked.isEmpty ? made : linked).map(ReplyFile.init)
    }

    enum Kind { case image, pdf, markdown, text, other }
    static func kind(_ name: String) -> Kind {
        switch (name as NSString).pathExtension.lowercased() {
        case "png", "jpg", "jpeg", "gif", "webp", "avif": .image
        case "pdf": .pdf
        case "md", "markdown": .markdown
        case "docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "pages", "numbers", "key", "rtf", "epub", "zip", "gz", "tgz", "tar", "7z", "rar", "mp3", "wav", "m4a", "mp4", "mov", "webm", "ico", "heic", "tiff", "psd", "sqlite", "db", "woff2", "ttf": .other
        default: .text
        }
    }
}

// MARK: - What the page provides

/// Looks the conversation up when a reply asks, once per change: most replies name no picture and cite no page.
@MainActor final class ReplyContext {
    private(set) weak var store: AppStore?
    private var imagesFor = "", sourcesFor = ""
    private var keptImages = ReplyImages(), keptSources = ReplySources()
    init(store: AppStore?) { self.store = store }

    /// Changes when a message or a part is added: the words of a reply that is being written add no picture.
    private var mark: String {
        guard let store else { return "" }
        let messages = store.transcript.messages
        return "\(store.selected ?? "")|\(messages.count)|\(messages.last?["parts"].array.count ?? 0)|\(messages.last?["id"].string ?? "")"
    }
    var images: ReplyImages {
        let mark = mark
        if mark != imagesFor { imagesFor = mark; keptImages = ReplyImages(store?.transcript.messages ?? []) }
        return keptImages
    }
    var sources: ReplySources {
        let mark = mark
        if mark != sourcesFor { sourcesFor = mark; keptSources = ReplySources(store?.transcript.messages ?? []) }
        return keptSources
    }
}

/// The folder a reply's files are in, and what opens one.
struct ReplyFileOpener: Equatable {
    let root: String
    let open: @MainActor (_ path: String) -> Void
    static func == (a: Self, b: Self) -> Bool { a.root == b.root }
}

/// What opens a pane a reply links to (`#pane/terminal`), and the panes it knows.
struct ReplyPaneOpener: Equatable {
    let knows: Set<String>
    let open: @MainActor (_ pane: String) -> Void
    static func == (a: Self, b: Self) -> Bool { a.knows == b.knows }
}

private struct ReplyContextKey: EnvironmentKey { static let defaultValue: ReplyContext? = nil }
private struct OpenFileKey: EnvironmentKey { static let defaultValue: ReplyFileOpener? = nil }
private struct OpenPaneKey: EnvironmentKey { static let defaultValue: ReplyPaneOpener? = nil }
private struct QuoteKey: EnvironmentKey { static let defaultValue: ReplyQuote? = nil }

/// Puts a selection into the message box as a quote.
struct ReplyQuote: Equatable {
    let quote: @MainActor (String) -> Void
    static func == (a: Self, b: Self) -> Bool { true }
}

extension EnvironmentValues {
    /// The conversation a reply belongs to. Without it, pictures named by id are left out and chips show only the site.
    var replyContext: ReplyContext? { get { self[ReplyContextKey.self] } set { self[ReplyContextKey.self] = newValue } }
    /// Opens a file of the conversation's folder. Without it a link to a file is plain words.
    var openFile: ReplyFileOpener? { get { self[OpenFileKey.self] } set { self[OpenFileKey.self] = newValue } }
    /// Opens a pane (Terminal, Changes…). Without it a link to one is plain words.
    var openPane: ReplyPaneOpener? { get { self[OpenPaneKey.self] } set { self[OpenPaneKey.self] = newValue } }
    /// "Reply" on selected text. Without it the menu has only the system's own actions.
    var replyQuote: ReplyQuote? { get { self[QuoteKey.self] } set { self[QuoteKey.self] = newValue } }
}

/// Everything replies in this conversation can open. The conversation page puts it around its transcript.
struct ReplySurface: ViewModifier {
    let store: AppStore
    @State private var context: ReplyContext

    init(store: AppStore) { self.store = store; _context = State(initialValue: ReplyContext(store: store)) }

    private var workspace: CodeWorkspace? { Self.workspace(store) }

    static func workspace(_ store: AppStore) -> CodeWorkspace? {
        let id = store.head.session["workspaceId"].string
        guard !id.isEmpty else { return nil }
        return ChatHub.of(store).workspaces.first { $0["id"].string == id }.map(CodeWorkspace.init)
    }

    func body(content: Content) -> some View {
        content
            .environment(\.replyContext, context)
            .environment(\.openFile, workspace.map { workspace in ReplyFileOpener(root: workspace.root) { path in ReplyFiles.open(path, store: store, workspace: workspace) } })
            .environment(\.openPane, isCode ? ReplyPaneOpener(knows: Set(Self.panes.keys)) { name in Self.panes[name]?.present(store: store) } : nil)
            .environment(\.replyQuote, ReplyQuote { text in quote(text) })
    }

    private var isCode: Bool { store.head.session["mode"].string == "code" }
    /// The desktop's panes that a phone has too, by the names replies use.
    static let panes: [String: CodePanel] = ["files": .files, "diff": .changes, "changes": .changes, "git": .git, "terminal": .terminal, "plan": .plan, "tasks": .tasks]

    private func quote(_ text: String) {
        let quoted = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4000))
        guard !quoted.isEmpty, store.attachments.filter({ $0["type"].string == "context" }).count < 5, !store.attachments.contains(where: { $0["notice"]["text"].string == quoted }) else { return }
        store.attachments.append(.obj(["type": "context", "text": "", "notice": .obj(["kind": "quote", "text": .string(quoted)])]))
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        store.notify("Quoted in your reply")
    }
}
