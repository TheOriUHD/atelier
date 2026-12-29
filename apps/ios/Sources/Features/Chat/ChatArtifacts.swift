import SwiftUI
import WebKit

enum ChatArtifactKind {
    static func symbol(_ type: String) -> String {
        switch type {
        case "code": "chevron.left.forwardslash.chevron.right"
        case "markdown": "text.alignleft"
        case "html": "safari"
        case "react": "atom"
        case "svg": "photo"
        case "mermaid": "point.3.connected.trianglepath.dotted"
        case "widget": "square.grid.2x2"
        default: "doc"
        }
    }
    static func label(_ type: String) -> String {
        switch type {
        case "html": "Page"
        case "react": "React"
        case "svg": "Picture"
        case "mermaid": "Diagram"
        case "markdown": "Document"
        case "code": "Code"
        case "widget": "Widget"
        default: type.capitalized
        }
    }
}

/// The transcript's card for an `artifact` tool call: it opens the document, says how far it has got while it is being
/// written, and says so when that failed. A finished widget shows itself instead.
struct ArtifactCard: View {
    var store: AppStore?
    let step: ToolStep
    let artifacts: [JSON]
    let writing: Bool
    var partialInput: String?
    /// A later step of the same reply changed it once more: that one shows it.
    var superseded = false
    let open: (JSON) -> Void

    private var input: JSON { step.call["input"] }
    private func field(_ name: String) -> String { input[name].string.isEmpty ? ChatPartialJSON.field(partialInput, name) ?? "" : input[name].string }
    private var file: String { field("file_path") }
    /// Code's calls name a file, whose path is the artifact's identifier.
    private var identifier: String { let given = field("identifier"); return given.isEmpty && !file.isEmpty ? Self.identifier(path: file) : given }
    private var artifact: JSON? { artifacts.first { $0["identifier"].string == identifier && !identifier.isEmpty } }
    private var title: String {
        let names = [artifact?["title"].string ?? "", field("title"), file.split(whereSeparator: { "/\\".contains($0) }).last.map(String.init) ?? ""]
        return names.first { !$0.isEmpty } ?? "Artifact"
    }
    private var type: String { let kind = artifact?["type"].string ?? field("type"); return kind.isEmpty ? "code" : kind }
    private var isWriting: Bool { writing && !step.finished }
    /// Written to its end, or stopped before that with nothing to open.
    private var failed: Bool { step.failed || (!writing && !step.finished && artifact == nil) }

    static func identifier(path: String) -> String {
        let id = path.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression).suffix(64).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return id.isEmpty ? "file" : id
    }

    /// Whether a later, finished step of the same reply made another version of what this one made.
    static func superseded(_ id: String, _ step: ToolStep, in blocks: [TurnBlock]) -> Bool {
        func name(_ step: ToolStep) -> String { let input = step.call["input"]; return input["identifier"].string.isEmpty ? input["file_path"].string : input["identifier"].string }
        guard let at = blocks.firstIndex(where: { $0.id == id }) else { return false }
        return blocks[(at + 1)...].contains { if case .artifact(_, let later) = $0 { later.finished && !later.failed && name(later) == name(step) } else { false } }
    }

    /// "42 lines", or the size for a page some models write as one long line.
    static func progress(_ written: String) -> String? {
        guard !written.isEmpty else { return nil }
        let lines = written.reduce(1) { $1 == "\n" ? $0 + 1 : $0 }
        return lines > 5 ? "\(lines) lines" : "\(max(1, Int((Double(written.count) / 1000).rounded()))) KB"
    }

    /// The version this call left, from what it reported: an earlier card keeps its own number after later edits.
    static func version(_ result: String) -> Int? {
        guard let match = result.range(of: #"(?m)\(version \d+\)\.?\s*$"#, options: .regularExpression) else { return nil }
        return Int(result[match].filter(\.isNumber))
    }

    var body: some View {
        if let store, let artifact, type == "widget", !isWriting, !failed, !superseded { WidgetCard(store: store, artifact: artifact, version: Self.version(step.resultText)) { open(artifact) } }
        else { row }
    }

    private var row: some View {
        Button { if let artifact { open(artifact) } } label: {
            HStack(spacing: 14) {
                Image(systemName: failed ? "exclamationmark.triangle" : ChatArtifactKind.symbol(type)).font(.system(size: 20, weight: .light)).foregroundStyle(failed ? Theme.danger : Theme.inkSecondary)
                    .frame(width: 46, height: 46).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(2).multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        if isWriting { ProgressView().controlSize(.mini) }
                        Text(status).foregroundStyle(failed ? Theme.danger : Theme.inkMuted).monospacedDigit().contentTransition(.numericText())
                    }.font(.footnote).foregroundStyle(Theme.inkMuted)
                    if step.failed, !step.resultText.isEmpty { Text(step.resultText).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(2).multilineTextAlignment(.leading) }
                }
                Spacer(minLength: 0)
                if let artifact, !isWriting {
                    if let store, ChatHub.of(store).opening == artifact["id"].string { ProgressView().controlSize(.small) }
                    else { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted) }
                }
            }
            .padding(12).card(radius: 18)
        }
        .buttonStyle(.plain).disabled(artifact == nil)
        .accessibilityLabel("\(title), \(status)")
        .accessibilityHint(artifact == nil ? "" : "Opens the artifact")
    }

    private var status: String {
        if isWriting { return Self.progress(ChatPartialJSON.field(partialInput, "content") ?? "").map { "Writing, \($0)" } ?? "Writing" }
        if failed { return step.failed ? "Failed" : "Not finished" }
        let versions = artifact?["versions"].int ?? 0
        return ChatArtifactKind.label(type) + (versions > 1 ? ", version \(Self.version(step.resultText) ?? artifact?["version"].int ?? 1)" : "")
    }
}

/// Partly received tool input: a top-level string field read out of JSON that is still arriving.
enum ChatPartialJSON {
    /// What the model has written so far of the tool call a block shows ("messageId-3" is part 3 of that message).
    static func input(_ inputs: [String: String], block: String) -> String? {
        guard !inputs.isEmpty, let dash = block.lastIndex(of: "-") else { return nil }
        return inputs["\(block[..<dash]):\(block[block.index(after: dash)...])"]
    }

    static func field(_ json: String?, _ field: String) -> String? {
        guard let json, !json.isEmpty else { return nil }
        let bytes = Array(json.utf8), quote = UInt8(ascii: "\""), slash = UInt8(ascii: "\\")
        // The end of the string that opens at `start`: its closing quote, or the end of what has arrived.
        func end(_ start: Int) -> Int { var i = start + 1; while i < bytes.count { if bytes[i] == slash { i += 2; continue }; if bytes[i] == quote { return i }; i += 1 }; return bytes.count }
        func skip(_ start: Int) -> Int { var i = start; while i < bytes.count, [32, 9, 10, 13].contains(bytes[i]) { i += 1 }; return i }
        var depth = 0, i = 0
        while i < bytes.count {
            switch bytes[i] {
            case UInt8(ascii: "{"), UInt8(ascii: "["): depth += 1
            case UInt8(ascii: "}"), UInt8(ascii: "]"): depth -= 1
            case quote:
                let close = end(i)
                guard close < bytes.count else { return nil }
                let name = String(decoding: bytes[(i + 1)..<close], as: UTF8.self)
                let colon = skip(close + 1)
                i = close
                guard depth == 1, name == field, colon < bytes.count, bytes[colon] == UInt8(ascii: ":") else { break }
                let start = skip(colon + 1)
                guard start < bytes.count, bytes[start] == quote else { return nil }
                let stop = min(end(start), bytes.count)
                return unescaped(String(decoding: bytes[(start + 1)..<max(start + 1, stop)], as: UTF8.self), whole: stop < bytes.count)
            default: break
            }
            i += 1
        }
        return nil
    }

    /// A string's text; one that stops in the middle of an escape is read up to it.
    private static func unescaped(_ text: String, whole: Bool) -> String? {
        var text = text
        if !whole, let cut = text.range(of: #"(?<!\\)(\\\\)*\\(u[0-9A-Fa-f]{0,3})?$"#, options: .regularExpression) {
            let tail = text[cut], open = tail.lastIndex(of: "\\")!
            text = String(text[..<open])
        }
        // Half of an emoji's pair is not a character yet.
        if !whole, let half = text.range(of: #"\\u[dD][89abAB][0-9A-Fa-f]{2}$"#, options: .regularExpression) { text = String(text[..<half.lowerBound]) }
        guard text.contains("\\") else { return text }
        return try? JSONDecoder().decode(String.self, from: Data("\"\(text)\"".utf8))
    }
}

/// The conversation's artifacts, in the panel beside it on an iPad and as a sheet on a phone.
struct ArtifactList: View {
    let store: AppStore
    /// In the side panel on an iPad: no navigation bar of its own (it would take over the conversation's).
    var embedded = false
    /// Closes the side panel (an iPad); the phone sheet has its own Done button.
    var close: (() -> Void)?
    @State private var content: JSON?
    @State private var opening: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if embedded {
            VStack(spacing: 0) {
                HStack {
                    Text("Artifacts").font(.headline)
                    Spacer()
                    Text("\(store.artifacts.count)").font(.subheadline).foregroundStyle(Theme.inkMuted)
                    if let close {
                        Button(action: close) { Image(systemName: "xmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.inkSecondary).frame(width: 32, height: 32).background(Theme.fill, in: Circle()) }
                            .buttonStyle(.plain).accessibilityLabel("Close artifacts")
                    }
                }.padding(.horizontal, 20).padding(.vertical, 12)
                rows
            }
            .background(Theme.sunken)
            .sheet(isPresented: Binding(get: { content != nil }, set: { if !$0 { content = nil } })) { ArtifactView(artifact: content ?? .null, store: store).presentationSizing(.page) }
        } else {
            NavigationStack {
                rows
                    .navigationTitle("Artifacts").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                    .navigationDestination(isPresented: Binding(get: { content != nil }, set: { if !$0 { content = nil } })) { ArtifactView(artifact: content ?? .null, store: store, pushed: true) }
            }
            .tint(Theme.clay)
        }
    }

    @ViewBuilder private var rows: some View {
        if store.artifacts.isEmpty {
            ScrollView { EmptyState(title: "No artifacts here", symbol: "doc.on.doc", message: "Documents, pages and code that Atelier writes in this conversation collect here.").padding(.top, 40) }.background(Theme.sunken)
        } else {
            List(store.artifacts, id: \.self) { artifact in
                ChatArtifactRow(artifact: artifact, busy: opening == artifact["id"].string) { open(artifact) }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken)
        }
    }

    private func open(_ artifact: JSON) {
        opening = artifact["id"].string
        Task {
            defer { opening = nil }
            do { content = try await store.rpc.call("artifacts.get", ["id": artifact["id"]]) } catch { store.error = ChatError.text(error) }
        }
    }
}

struct ChatArtifactRow: View {
    let artifact: JSON
    var busy = false
    var subtitle: String?
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                IconTile(symbol: ChatArtifactKind.symbol(artifact["type"].string), size: 34)
                VStack(alignment: .leading, spacing: 2) {
                    Text(artifact["title"].string.isEmpty ? "Untitled" : artifact["title"].string).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(subtitle ?? ChatArtifactKind.label(artifact["type"].string)).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1)
                }
                Spacer()
                if busy { ProgressView() } else { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted) }
            }.contentShape(Rectangle())
        }.buttonStyle(.plain).pointer(.rect(cornerRadius: 10)).disabled(busy)
    }
}

@MainActor @Observable final class ChatArtifactsModel {
    var items: [JSON] = []
    var cursor: String?
    var state: ChatGalleryModel.LoadState = .idle
    var type = ""

    func load(store: AppStore, more: Bool = false) async {
        // What is on screen stays while the list is read again: a spinner in its place would lose where the person was.
        if more { guard cursor != nil else { return }; state = .more } else if items.isEmpty || (state != .loaded && state != .more) { state = .loading }
        let asked = type
        var params: [String: JSON] = ["limit": 60]
        if more, let cursor { params["cursor"] = .string(cursor) }
        if !type.isEmpty { params["type"] = .string(type) }
        do {
            let page = try await store.rpc.call("artifacts.listAll", params)
            // Another kind was chosen meanwhile, and its own answer is on the way.
            guard asked == type else { return }
            items = more ? items + page["items"].array : page["items"].array
            cursor = page["nextCursor"].stringOrNil
            state = .loaded
        } catch is CancellationError { return } catch { state = .failed(ChatError.text(error)) }
    }
}

/// Every artifact across the person's conversations, newest first; it opens the document or its conversation.
struct ArtifactsPage: View {
    let store: AppStore
    var openConversation: (String) -> Void = { _ in }
    @State private var model = ChatArtifactsModel()
    @State private var content: JSON?
    @State private var opening: String?
    @State private var query = ""
    @Environment(\.wideWindow) private var wide

    private var shown: [JSON] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        return needle.isEmpty ? model.items : model.items.filter { $0["title"].string.lowercased().contains(needle) || $0["sessionTitle"].string.lowercased().contains(needle) }
    }

    var body: some View {
        Group {
            switch model.state {
            case .idle, .loading: ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed(let message): ScrollView { InlineError(message: ChatError.isUnsupported(MobileError.message(message)) ? ChatError.unsupported : message) { Task { await model.load(store: store) } }.padding(.top, 60) }
            default:
                if shown.isEmpty {
                    ScrollView { EmptyState(title: model.items.isEmpty ? "No artifacts yet" : "Nothing matches", symbol: "doc.on.doc", message: model.items.isEmpty ? "Documents, pages and code that Atelier writes for you collect here." : "Try another search or type.").padding(.top, 60) }
                } else {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: wide ? 220 : 155, maximum: wide ? 320 : 260), spacing: 14, alignment: .top)], spacing: 22) {
                            ForEach(shown, id: \.self) { artifact in
                                ArtifactTile(store: store, artifact: artifact, busy: opening == artifact["id"].string) { open(artifact) }
                                    .contextMenu {
                                        Button("Open", systemImage: "doc") { open(artifact) }
                                        Button("Go to conversation", systemImage: "bubble.left") { openConversation(artifact["sessionId"].string) }
                                    }
                                    .onAppear { if artifact == model.items.last { Task { await model.load(store: store, more: true) } } }
                            }
                        }.padding(.horizontal, 16).padding(.vertical, 12)
                        if model.state == .more { ProgressView().padding(.bottom, 24) }
                    }
                }
            }
        }
        .background(Theme.sunken)
        #if DEBUG
        .task { if let id = Launch.value("--artifact") { open(["id": .string(id)]) } }
        #endif
        .navigationTitle("Artifacts").navigationBarTitleDisplayMode(.inline)
        .overlay { UnderTheSearchField(ground: Theme.sunken) }
        .searchable(text: $query, prompt: "Search artifacts")
        .safeAreaInset(edge: .top, spacing: 0) { types }
        .onChange(of: model.type) { _, _ in Task { await model.load(store: store) } }
        .refreshable { await model.load(store: store) }
        .task { if model.state == .idle { await model.load(store: store) } }
        // A widget can be changed on its own page; nothing else can, so the list stays as it was left.
        .onChange(of: content) { before, now in if now == nil, before?["type"].string == "widget" { Task { await model.load(store: store) } } }
        .sheet(isPresented: Binding(get: { content != nil }, set: { if !$0 { content = nil } })) { ArtifactView(artifact: content ?? .null, store: store).presentationSizing(.page) }
    }

    private var types: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(["", "markdown", "html", "react", "svg", "mermaid", "widget", "code"], id: \.self) { type in
                    let on = model.type == type
                    Button { model.type = type } label: {
                        Text(type.isEmpty ? "All" : ChatArtifactKind.label(type)).font(.subheadline.weight(.medium)).foregroundStyle(on ? Theme.background : Theme.ink)
                            .padding(.horizontal, 14).frame(height: 34).background(on ? Theme.ink : Theme.fill, in: Capsule()).padding(.vertical, 5).contentShape(Rectangle())
                    }.buttonStyle(.plain).pointer(Capsule()).accessibilityAddTraits(on ? .isSelected : [])
                }
            }.padding(.horizontal, 16)
        }.padding(.vertical, 4).background(Theme.sunken)
    }

    private func open(_ artifact: JSON) {
        opening = artifact["id"].string
        Task {
            defer { opening = nil }
            do { content = try await store.rpc.call("artifacts.get", ["id": artifact["id"]]) } catch { store.error = ChatError.text(error) }
        }
    }
}

/// One artifact on the page of all of them: how it looks, its name, and where and when it was made.
struct ArtifactTile: View {
    let store: AppStore
    let artifact: JSON
    var busy = false
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme

    private var type: String { artifact["type"].string }
    private var about: String {
        var parts = [artifact["sessionTitle"].string.isEmpty ? "Untitled conversation" : artifact["sessionTitle"].string]
        if artifact["updatedAt"].double > 1_000_000 { parts.append(Date(timeIntervalSince1970: artifact["updatedAt"].double / 1000).formatted(Date.RelativeFormatStyle(presentation: .named, locale: Locale(identifier: "en_US")))) }
        if artifact["versions"].int > 1 { parts.append("\(artifact["versions"].int) versions") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        let look = ArtifactLooks.shared.look(artifact, dark: scheme == .dark)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                Theme.surface.frame(height: 150).overlay(alignment: .topLeading) {
                    switch look {
                    case .picture(let image): Image(uiImage: image).resizable().scaledToFill().frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: type == "widget" ? .center : .topLeading)
                    case .words(let text): Text(text).font(.system(size: 9.5, design: type == "code" ? .monospaced : .default)).lineSpacing(2).foregroundStyle(Theme.inkSecondary).padding(12).frame(maxWidth: .infinity, alignment: .topLeading).fixedSize(horizontal: false, vertical: true)
                    case nil: Image(systemName: ChatArtifactKind.symbol(type)).font(.system(size: 26, weight: .light)).foregroundStyle(Theme.inkMuted).frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
                .overlay { if busy { ProgressView() } }
                VStack(alignment: .leading, spacing: 2) {
                    Text(artifact["title"].string.isEmpty ? "Untitled" : artifact["title"].string).font(.system(.subheadline, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(about).font(.caption).foregroundStyle(Theme.inkMuted).lineLimit(2).multilineTextAlignment(.leading)
                }.padding(.horizontal, 2)
            }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointer(.rect(cornerRadius: 14)).disabled(busy)
        .task(id: "\(artifact["id"].string)|\(artifact["version"].int)|\(scheme == .dark)") { ArtifactLooks.shared.want(artifact, dark: scheme == .dark, store: store) }
        .accessibilityElement(children: .ignore).accessibilityLabel("\(artifact["title"].string), \(ChatArtifactKind.label(type)), \(about)").accessibilityAddTraits(.isButton)
    }
}

/// Small pictures of artifacts, drawn one after the other by one hidden page and kept while the app runs.
@MainActor @Observable final class ArtifactLooks {
    enum Look { case picture(UIImage), words(String) }
    static let shared = ArtifactLooks()
    private(set) var looks: [String: Look] = [:]
    @ObservationIgnored private var waiting: [(key: String, artifact: JSON, dark: Bool, store: AppStore)] = []
    @ObservationIgnored private var tried: Set<String> = []
    @ObservationIgnored private var working = false

    private func key(_ artifact: JSON, dark: Bool) -> String {
        let words = ["markdown", "code"].contains(artifact["type"].string)
        return "\(artifact["id"].string)|\(artifact["version"].int)\(dark && !words ? "|dark" : "")"
    }
    func look(_ artifact: JSON, dark: Bool) -> Look? { looks[key(artifact, dark: dark)] }

    func want(_ artifact: JSON, dark: Bool, store: AppStore) {
        let key = key(artifact, dark: dark)
        guard tried.insert(key).inserted else { return }
        // What came into view last is what the person looks at now.
        waiting.append((key, artifact, dark, store))
        guard !working else { return }
        working = true
        Task {
            while let next = waiting.popLast() { await draw(next.key, next.artifact, dark: next.dark, store: next.store) }
            working = false
        }
    }

    private func draw(_ key: String, _ artifact: JSON, dark: Bool, store: AppStore) async {
        guard let full = try? await store.rpc.call("artifacts.get", ["id": artifact["id"], "version": artifact["version"]]) else { tried.remove(key); return }
        let content = full["content"]["content"].string, type = artifact["type"].string
        if type == "widget" { if let image = await WidgetLook.small(artifact["id"].string, content, dark: dark, store: store) { looks[key] = .picture(image) }; return }
        guard ["html", "react", "svg", "mermaid"].contains(type) else { looks[key] = .words(String(content.prefix(900))); return }
        let images = SandboxImages.references(content).isEmpty ? ReplyImages() : await SandboxImages.known(store)
        let filled = await SandboxImages.resolve(content, images: images, server: store.address)
        if let picture = await ArtifactCamera.picture(type: type, content: filled, dark: dark) { looks[key] = .picture(picture) }
    }
}

/// Draws an artifact out of sight and takes its picture: four times the tile's size, so it is laid out as on a wide screen.
@MainActor enum ArtifactCamera {
    static let size = CGSize(width: 680, height: 600)

    static func picture(type: String, content: String, dark: Bool) async -> UIImage? {
        guard let window = CodePresenter.topController()?.view.window else { return nil }
        let (events, continuation) = AsyncStream.makeStream(of: WebSandbox.Event.self)
        let coordinator = WebSandbox.Coordinator { continuation.yield($0) }
        let page = WebSandbox.Page.artifact(type: type, content: content)
        let view = WebSandbox.make(scrolls: true, page: page, handler: coordinator)
        coordinator.view = view
        view.frame = CGRect(origin: .zero, size: size)
        view.overrideUserInterfaceStyle = dark ? .dark : .light
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
        if type == "html" { view.isOpaque = true; view.backgroundColor = .white }
        window.insertSubview(view, at: 0)
        coordinator.show(page, dark: dark)
        // A page that never says it is done is left out rather than waited for.
        let limit = Task { try? await Task.sleep(for: .seconds(8)); continuation.finish() }
        defer { limit.cancel(); view.removeFromSuperview(); WebSandbox.dismantleUIView(view, coordinator: coordinator) }
        var drawn = false
        for await event in events { if event == .drawn { drawn = true; break }; if case .failed = event { break } }
        guard drawn else { return nil }
        // Charts and fonts settle a moment after the page is there.
        try? await Task.sleep(for: .milliseconds(700))
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = 260
        return try? await view.takeSnapshot(configuration: config)
    }
}
