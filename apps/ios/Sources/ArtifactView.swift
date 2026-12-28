import SwiftUI
import WebKit
import UniformTypeIdentifiers

/// An artifact a conversation made: a document, a page, a picture, a diagram or code. It shows as it looks and as its
/// source, and can be copied, shared or saved as a file; one with several versions can be read at each of them. What a
/// person sets in a page is kept for the assistant, as on the desktop.
struct ArtifactView: View {
    let artifact: JSON
    /// With a store, an artifact that has versions can load the others.
    var store: AppStore?
    /// A page in a list's own navigation, which has the way back.
    var pushed = false
    @State private var source = false
    @State private var loaded: JSON?
    @State private var version = 0
    @State private var loadingVersion = false
    @State private var exporting = false
    /// The content with the conversation's pictures in it, and the text it was made from.
    @State private var filled: (from: String, content: String)?
    @State private var drawn = false
    @State private var problem: String?
    @State private var attempt = 0
    @State private var colored: [AttributedString] = []
    @State private var context: ReplyContext
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    init(artifact: JSON, store: AppStore? = nil, pushed: Bool = false) {
        self.artifact = artifact
        self.pushed = pushed
        self.store = store
        _context = State(initialValue: ReplyContext(store: store?.selected == artifact["sessionId"].string ? store : nil))
    }

    private var shown: JSON { loaded ?? artifact }
    private var kind: String { shown["type"].string }
    private var text: String { shown["content"]["content"].string }
    private var versions: Int { shown["versions"].int }
    private var current: Int { version > 0 ? version : shown["version"].int }
    private var title: String { shown["title"].string.isEmpty ? "Untitled" : shown["title"].string }
    private var fileName: String { ArtifactFiles.fileName(title: title, type: kind, language: shown["language"].stringOrNil) }
    /// The version its conversation has by now, when that is newer than the one here.
    private var newer: Int { store?.artifacts.first { $0["id"] == artifact["id"] }.map { $0["version"].int }.flatMap { $0 > current ? $0 : nil } ?? 0 }
    private var codeOnly: Bool { kind == "code" || !["markdown", "html", "react", "svg", "mermaid", "widget"].contains(kind) }
    private var showsSource: Bool { source || codeOnly }
    private var theme: CodeSyntaxTheme { CodeAppearance.shared.theme(dark: scheme == .dark) }

    var body: some View {
        Group { if pushed { page } else { NavigationStack { page } } }
        .tint(Theme.clay)
        .environment(\.replyContext, context)
        .onDisappear { ArtifactStates.shared.flush() }
        // Changed while it is open: it goes along, unless an older version was picked.
        .onChange(of: newer, initial: true) { _, number in if number > 0, version == 0 { select(number, picked: false) } }
    }

    private var page: some View {
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.background)
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if !pushed { ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } } }
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        if !codeOnly { Button(source ? "Preview" : "Source") { source.toggle() } }
                        Menu {
                            ShareLink(item: ArtifactFiles.shareable(text: text, name: fileName)) { Label("Share", systemImage: "square.and.arrow.up") }
                            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text; Notices.say("Copied") }
                            Button("Save to Files", systemImage: "folder") { exporting = true }
                            if !showsSource, kind != "markdown" { Button("Start over", systemImage: "arrow.counterclockwise") { restart() } }
                            if versions > 1 {
                                Divider()
                                Picker("Version", selection: Binding(get: { current }, set: { select($0) })) { ForEach((1...versions).reversed(), id: \.self) { Text("Version \($0)").tag($0) } }
                            }
                        } label: { Image(systemName: "ellipsis") }.accessibilityLabel("Artifact actions")
                    }
                }
                .fileExporter(isPresented: $exporting, document: ArtifactDocument(text: text), contentType: .plainText, defaultFilename: fileName) { if case .failure(let error) = $0 { Notices.fail(error.localizedDescription) } }
                .overlay { if loadingVersion { ProgressView().controlSize(.large) } }
    }

    @ViewBuilder private var content: some View {
        if showsSource {
            let lines = text.components(separatedBy: "\n")
            CodeSourceView(lines: colored.count == lines.count ? colored : lines.map { AttributedString($0) }, theme: theme, wrap: true)
                .task(id: "\(theme.id)|\(text)") {
                    colored = await CodeHighlighting.lines(lines, language: CodeSyntax.language(fence: language), theme: theme)
                }
        } else if kind == "widget" {
            if let store { WidgetBench(store: store, artifact: shown, version: current).id("\(version > 0)|\(attempt)") }
        } else if kind == "markdown" {
            ScrollView { MarkdownView(text: text).padding(20).frame(maxWidth: Theme.readingWidth).frame(maxWidth: .infinity) }
        } else {
            ZStack(alignment: .top) {
                // A page that says nothing about its ground expects a browser's white one.
                if kind == "html" { Color.white.ignoresSafeArea(edges: .bottom) }
                if let filled, filled.from == text {
                    WebSandbox(page: .artifact(type: kind, content: filled.content), dark: scheme == .dark) { event in
                        switch event {
                        case .ready: drawn = false; problem = nil
                        case .drawn: withAnimation(.easeOut(duration: 0.2)) { drawn = true }
                        case .failed(let why): problem = why; drawn = true
                        case .state(let state, let initial): if let store { ArtifactStates.shared.report(state, id: shown["id"].string, version: current, initial: initial, store: store) }
                        default: break
                        }
                    }
                    .id("\(kind)|\(current)|\(attempt)")
                    .opacity(drawn ? 1 : 0)
                    .ignoresSafeArea(edges: .bottom)
                    .accessibilityLabel(title)
                }
                if !drawn { ProgressView().controlSize(.large).tint(kind == "html" ? .gray : nil).frame(maxWidth: .infinity, maxHeight: .infinity) }
                if let problem {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.danger)
                        Text(problem).font(.footnote).foregroundStyle(Theme.ink).lineLimit(6).textSelection(.enabled)
                        Spacer(minLength: 0)
                        Button("Try again") { restart() }.font(.footnote.weight(.semibold)).tint(Theme.clay)
                    }
                    .padding(14).background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous)).overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.danger.opacity(0.35), lineWidth: 0.5)).padding(12)
                }
            }
            .task(id: text) {
                let wanted = text
                let images = await pictures(for: wanted)
                filled = (wanted, await SandboxImages.resolve(wanted, images: images, server: store?.address ?? ""))
            }
        }
    }

    private var language: String {
        switch kind {
        case "html", "svg": "html"
        case "react": "tsx"
        case "markdown": "markdown"
        case "widget": "javascript"
        default: shown["language"].string
        }
    }

    /// The pictures of the conversation it is from: the open one's, or, for another, those the person's list knows.
    private func pictures(for content: String) async -> ReplyImages {
        guard let store, !SandboxImages.references(content).isEmpty else { return ReplyImages() }
        if store.selected == shown["sessionId"].string { return context.images }
        return await SandboxImages.known(store)
    }

    private func restart() { problem = nil; drawn = false; attempt += 1 }

    private func select(_ number: Int, picked: Bool = true) {
        guard let store, number != current else { return }
        loadingVersion = picked
        Task {
            defer { loadingVersion = false }
            do {
                loaded = try await store.rpc.call("artifacts.get", ["id": shown["id"], "version": .number(Double(number))])
                version = number == versions ? 0 : number
                problem = nil
                drawn = false
            } catch { store.error = ChatError.text(error) }
        }
    }
}

extension SandboxImages {
    /// The generated pictures of every conversation, for an artifact whose own conversation is not open.
    @MainActor static func known(_ store: AppStore) async -> ReplyImages {
        guard let page = try? await store.rpc.call("generatedImages.list", ["kind": "image", "limit": 100]) else { return ReplyImages() }
        return ReplyImages([.obj(["parts": .array([.obj(["type": "tool_result", "generated": page["items"]])])])])
    }
}

/// What a person sets in an artifact's page reaches the assistant without a Save button: the page reports on every change,
/// and this passes the latest on a moment after the last one. An older server has no such call: nothing is lost.
@MainActor final class ArtifactStates {
    static let shared = ArtifactStates()
    private struct Waiting { let id: String, version: Int, state: String, initial: Bool; let store: AppStore; let timer: Task<Void, Never> }
    private var waiting: [String: Waiting] = [:]

    func report(_ state: String, id: String, version: Int, initial: Bool, store: AppStore) {
        let key = "\(id):\(version)", before = waiting[key]
        before?.timer.cancel()
        // A pick the person made is never turned back into a default by a report that follows it.
        let timer = Task { try? await Task.sleep(for: .milliseconds(250)); if !Task.isCancelled { self.send(key) } }
        waiting[key] = Waiting(id: id, version: version, state: state, initial: initial && (before?.initial ?? true), store: store, timer: timer)
    }

    func flush() { for key in Array(waiting.keys) { send(key) } }

    /// Before a message goes out: the assistant answers knowing the latest pick.
    func settle() async { for key in Array(waiting.keys) { await send(key)?.value } }

    @discardableResult private func send(_ key: String) -> Task<Void, Never>? {
        guard let next = waiting.removeValue(forKey: key) else { return nil }
        next.timer.cancel()
        return Task { _ = try? await next.store.rpc.call("artifacts.setState", ["id": .string(next.id), "version": .number(Double(next.version)), "state": .string(next.state), "initial": .bool(next.initial)]) }
    }
}

enum ArtifactFiles {
    static func fileName(title: String, type: String, language: String?) -> String {
        let base = title.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let name = String((base.isEmpty ? "artifact" : base).prefix(60))
        let ext: String
        switch type {
        case "html": ext = "html"
        case "react": ext = "jsx"
        case "svg": ext = "svg"
        case "mermaid": ext = "mmd"
        case "markdown": ext = "md"
        case "widget": ext = "widget.js"
        default: ext = language.flatMap(extensionFor) ?? "txt"
        }
        return "\(name).\(ext)"
    }

    private static func extensionFor(_ language: String) -> String? {
        let map = ["python": "py", "javascript": "js", "typescript": "ts", "swift": "swift", "rust": "rs", "go": "go", "java": "java", "c": "c", "cpp": "cpp", "csharp": "cs", "ruby": "rb", "php": "php", "bash": "sh", "shell": "sh", "json": "json", "yaml": "yml", "sql": "sql", "css": "css", "html": "html", "markdown": "md", "kotlin": "kt"]
        return map[language.lowercased()]
    }

    /// The text as a file in the temporary folder, so the share sheet offers it as a file with its name.
    static func shareable(text: String, name: String) -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "AtelierShare", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(path: name)
        try? text.write(to: url, atomically: true, encoding: .utf8)
        return url
    }
}

struct ArtifactDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.plainText] }
    var text: String
    init(text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws { text = String(decoding: configuration.file.regularFileContents ?? Data(), as: UTF8.self) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(text.utf8)) }
}

/// A small still page or picture (the looks a question offers), drawn in a web view with nothing to reach out with: no
/// network, no storage, no forms and no way back into the app. What runs scripts goes through `WebSandbox`.
struct IsolatedHTML: UIViewRepresentable {
    let content: String
    var scripts = false

    static func policy(scripts: Bool) -> String {
        "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'; connect-src 'none'; frame-src 'none'" + (scripts ? "; script-src 'unsafe-inline' 'unsafe-eval'" : "")
    }

    static func page(_ content: String, scripts: Bool) -> String {
        let head = "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy(scripts: scripts))\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light dark\">"
        if let range = content.range(of: "<head>", options: .caseInsensitive) {
            var page = content
            page.insert(contentsOf: head, at: range.upperBound)
            return page
        }
        if content.range(of: "<html", options: .caseInsensitive) != nil, let range = content.range(of: "<html[^>]*>", options: [.regularExpression, .caseInsensitive]) {
            var page = content
            page.insert(contentsOf: "<head>\(head)</head>", at: range.upperBound)
            return page
        }
        return "<html><head>\(head)</head><body>\(content)</body></html>"
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = scripts
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        let key = "\(scripts)|\(content)"
        guard context.coordinator.content != key else { return }
        context.coordinator.content = key
        view.configuration.defaultWebpagePreferences.allowsContentJavaScript = scripts
        view.loadHTMLString(Self.page(content, scripts: scripts), baseURL: nil)
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var content: String?
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            decisionHandler(navigationAction.navigationType == .other && (navigationAction.request.url?.scheme == "about" || navigationAction.request.url == nil) ? .allow : .cancel)
        }
    }
}
