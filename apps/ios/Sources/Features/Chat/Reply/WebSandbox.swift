import SwiftUI
import WebKit
import Compression

// Pages, diagrams and visuals a reply makes, drawn from what the app carries itself (Sources/WebRuntime, built by
// scripts/build-web-runtime.mjs): no internet, and the same on every server. Two walls stand between such a page and the
// app. It runs in a frame without an origin, and the messages it sends reach the app through a listener in a JavaScript
// world of its own, so the page has no handle on anything native. The protocol is the desktop's, unchanged.

enum WebRuntime {
    static let scheme = "atelier-web"
    private nonisolated(unsafe) static let opened = NSCache<NSString, NSData>()

    /// One of the bundled files, unpacked.
    static func file(_ name: String) -> Data? {
        if let known = opened.object(forKey: name as NSString) { return known as Data }
        guard let url = Bundle.main.url(forResource: name, withExtension: "deflate") ?? Bundle.main.url(forResource: name, withExtension: "deflate", subdirectory: "WebRuntime"),
              let packed = try? Data(contentsOf: url), let data = try? (packed as NSData).decompressed(using: .zlib) else { return nil }
        opened.setObject(data, forKey: name as NSString, cost: data.length)
        return data as Data
    }

    /// What a page may do: its own scripts and styles, pictures and fonts that are in it. No connections of any kind.
    static let policy = "default-src 'none'; script-src \(scheme): 'unsafe-inline' 'unsafe-eval' blob:; style-src \(scheme): 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"

    static func page(_ name: String) -> String? {
        let head = "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        switch name {
        // Holds the frame and nothing else.
        case "artifact-host.html", "inline-host.html":
            let frame = name.replacingOccurrences(of: "-host", with: "")
            return head + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; frame-src \(scheme):; style-src 'unsafe-inline'\"><style>:root{color-scheme:light dark}html,body{margin:0;height:100%;background:transparent;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%;background:transparent}</style></head><body><iframe id=\"frame\" sandbox=\"allow-scripts\" src=\"\(scheme)://runtime/\(frame)\" title=\"Preview\"></iframe></body></html>"
        case "artifact.html": return head + "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\"></head><body><div id=\"root\"></div><script src=\"\(scheme)://runtime/artifact.js\"></script></body></html>"
        case "inline.html": return head + "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\"></head><body><main id=\"inline-root\"></main><script src=\"\(scheme)://runtime/inline.js\"></script></body></html>"
        case "drawer.html": return head + "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\"><link rel=\"stylesheet\" href=\"\(scheme)://runtime/katex.css\"><style>\(ReplyDrawer.style)</style></head><body><div id=\"stage\"></div><script src=\"\(scheme)://runtime/katex.js\"></script><script>\(ReplyDrawer.script)</script></body></html>"
        default: return nil
        }
    }
}

/// Hands the bundled files to web views under a scheme only they know.
final class WebRuntimeScheme: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let url = task.request.url
        let name = url?.lastPathComponent ?? ""
        let page = WebRuntime.page(name).map { Data($0.utf8) }
        guard let url, let data = page ?? WebRuntime.file(name) else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        let type = name.hasSuffix(".html") ? "text/html" : name.hasSuffix(".css") ? "text/css" : "text/javascript"
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "\(type); charset=utf-8", "Content-Length": "\(data.count)", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

// MARK: - The view

struct WebSandbox: UIViewRepresentable {
    enum Page: Equatable {
        case artifact(type: String, content: String)
        case visual(html: String, final: Bool, calm: Bool)
        var isVisual: Bool { if case .visual = self { true } else { false } }
    }
    enum Event: Equatable { case ready, drawn, failed(String), height(CGFloat), ask(String), export(String), state(String, initial: Bool) }

    let page: Page
    let dark: Bool
    /// Off in the conversation: a visual there is as tall as it needs, and the page around it scrolls.
    var scrolls = true
    /// Raised to ask the visual for itself as a file; the answer is an `export` event.
    var exports = 0
    /// Whether it is on screen: a visual that moves rests while it is not.
    var visible = true
    let on: (Event) -> Void

    static let world = WKContentWorld.world(name: "atelier")

    @MainActor static func make(scrolls: Bool, page: Page, handler: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(WebRuntimeScheme(), forURLScheme: WebRuntime.scheme)
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.allowsInlineMediaPlayback = true
        config.dataDetectorTypes = []
        let listen = "window.addEventListener('message', (e) => { try { webkit.messageHandlers.atelier.postMessage(e.data && e.data.type === 'atelier-state' ? { type: 'atelier-state', state: JSON.stringify(e.data.state) ?? null } : e.data); } catch {} });"
        config.userContentController.addUserScript(WKUserScript(source: listen, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world))
        config.userContentController.add(WeakHandler(handler), contentWorld: world, name: "atelier")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = handler
        view.uiDelegate = handler
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.isScrollEnabled = scrolls
        view.scrollView.bounces = scrolls
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.hideEdges()
        view.allowsLinkPreview = false
        let touch = UILongPressGestureRecognizer(target: handler, action: #selector(Coordinator.touched))
        touch.minimumPressDuration = 0
        touch.cancelsTouchesInView = false
        touch.delegate = handler
        view.addGestureRecognizer(touch)
        view.load(URLRequest(url: URL(string: "\(WebRuntime.scheme)://host/\(page.isVisual ? "inline" : "artifact")-host.html")!))
        return view
    }

    func makeUIView(context: Context) -> WKWebView {
        let view = Self.make(scrolls: scrolls, page: page, handler: context.coordinator)
        context.coordinator.view = view
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        let coordinator = context.coordinator
        coordinator.on = on
        view.overrideUserInterfaceStyle = dark ? .dark : .light
        coordinator.show(page, dark: dark)
        if visible != coordinator.visible { coordinator.visible = visible; coordinator.post(["type": "inline:visibility", "visible": visible]) }
        if exports != coordinator.exports { coordinator.exports = exports; if exports > 0 { coordinator.post(["type": "inline:export"]) } }
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.stopLoading()
        view.configuration.userContentController.removeAllUserScripts()
        view.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    func makeCoordinator() -> Coordinator { Coordinator(on: on) }

    /// A web view keeps its handlers for good; this lets go of the one it works for.
    private final class WeakHandler: NSObject, WKScriptMessageHandler {
        weak var target: Coordinator?
        init(_ target: Coordinator) { self.target = target }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { target?.receive(message.body) }
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate {
        var on: (Event) -> Void
        weak var view: WKWebView?
        var exports = 0
        var visible = true
        private var ready = false
        private var sentAt = Date.distantPast
        private var later: Task<Void, Never>?
        private var wanted: (page: Page, dark: Bool)?
        private var sent: (page: Page, dark: Bool)?
        private var wasTouched = false
        private var drawnAt: Date?
        init(on: @escaping (Event) -> Void) { self.on = on }

        func show(_ page: Page, dark: Bool) {
            if let wanted, wanted.page == page, wanted.dark == dark { return }
            wanted = (page, dark)
            later?.cancel()
            // A visual that is still being written is redrawn about eight times a second, not at every word.
            if case .visual(_, final: false, _) = page, Date.now.timeIntervalSince(sentAt) < 0.12 {
                later = Task { try? await Task.sleep(for: .milliseconds(120)); if !Task.isCancelled { self.send() } }
            } else { send() }
        }

        private func send() {
            guard ready, let wanted else { return }
            if let sent, sent.page == wanted.page, sent.dark == wanted.dark { return }
            switch wanted.page {
            case .artifact(let type, let content):
                // A page takes the place of the runtime that drew it, so another one needs a new frame.
                if sent != nil { sent = nil; ready = false; drawnAt = nil; wasTouched = false; view?.reload(); return }
                post(["type": "render", "artifactType": type, "content": content, "theme": wanted.dark ? "dark" : "light"])
            case .visual(let html, let final, let calm):
                post(["type": "inline:render", "html": html, "final": final, "theme": wanted.dark ? "dark" : "light", "reducedMotion": calm])
            }
            sent = wanted
            sentAt = .now
        }

        func post(_ message: [String: Any]) {
            view?.callAsyncJavaScript("document.getElementById('frame').contentWindow.postMessage(message, '*')", arguments: ["message": message], in: nil, in: WebSandbox.world)
        }

        func receive(_ body: Any) {
            guard let message = body as? [String: Any], let type = message["type"] as? String else { return }
            switch type {
            case "ready", "inline:ready":
                ready = true
                sent = nil
                on(.ready)
                send()
            case "rendered", "inline:rendered":
                if drawnAt == nil { drawnAt = .now }
                on(.drawn)
            case "error", "inline:error":
                let text = message["message"] as? String ?? ""
                on(.failed(text.isEmpty ? "This could not be drawn." : String(text.prefix(300))))
            case "inline:height": if let height = message["height"] as? Double, height.isFinite { on(.height(min(1200, max(64, height.rounded(.up))))) }
            case "inline:ask": if let text = (message["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { on(.ask(String(text.prefix(2000)))) }
            case "inline:export": if let html = message["html"] as? String { on(.export(html)) }
            case "atelier-state":
                guard let state = message["state"] as? String, state.count <= 20_000 else { return }
                // Until the person has used the page, what it reports are its defaults: they never replace a pick.
                if let drawnAt, Date.now.timeIntervalSince(drawnAt) > 1.5 { wasTouched = true }
                on(.state(state, initial: !wasTouched))
            default: break
            }
        }

        @objc func touched() { wasTouched = true }
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            // Only the frame's own pages: a link or a redirect inside one goes nowhere.
            decisionHandler(action.navigationType != .linkActivated && [WebRuntime.scheme, "about"].contains(action.request.url?.scheme ?? "") ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { ready = false; sent = nil; webView.reload() }
    }
}

extension UIScrollView {
    /// No blur or shade where the content passes under a bar: it would end up in the pictures taken of a page.
    func hideEdges() { for edge in [topEdgeEffect, bottomEdgeEffect, leftEdgeEffect, rightEdgeEffect] { edge.isHidden = true } }
}

// MARK: - Pictures inside a page

/// A page can't load a picture by itself, so each `atelier-image:img_…` in it becomes the picture itself before it is
/// drawn. Only the conversation's own pictures resolve (`image-refs.ts`).
enum SandboxImages {
    static let most = 12, longest = 2_000_000, longestTotal = 8_000_000
    private static let pattern = try! NSRegularExpression(pattern: "atelier-image:(img_[0-9a-f]{8})(?![0-9a-zA-Z_])")
    static let missing = placeholder("Image not available"), tooLarge = placeholder("Image too large to show here")

    static func placeholder(_ text: String) -> String {
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"320\" height=\"200\" viewBox=\"0 0 320 200\"><rect width=\"320\" height=\"200\" fill=\"#8882\"/><text x=\"160\" y=\"104\" text-anchor=\"middle\" font-family=\"sans-serif\" font-size=\"14\" fill=\"#888\">\(text)</text></svg>"
        return "data:image/svg+xml;base64," + Data(svg.utf8).base64EncodedString()
    }

    static func references(_ content: String) -> [String] {
        guard content.contains("atelier-image:") else { return [] }
        var ids: [String] = []
        for match in pattern.matches(in: content, range: NSRange(content.startIndex..., in: content)) { if let range = Range(match.range(at: 1), in: content), !ids.contains(String(content[range])) { ids.append(String(content[range])) } }
        return ids
    }

    /// The content with the pictures in it; `urls` are the data addresses by id.
    static func fill(_ content: String, urls: [String: String]) -> String {
        let order = references(content)
        guard !order.isEmpty else { return content }
        var output = "", last = content.startIndex, used = 0
        for match in pattern.matches(in: content, range: NSRange(content.startIndex..., in: content)) {
            guard let whole = Range(match.range, in: content), let id = Range(match.range(at: 1), in: content).map({ String(content[$0]) }) else { continue }
            output += content[last..<whole.lowerBound]
            if (order.firstIndex(of: id) ?? 0) >= most { output += tooLarge }
            else if let url = urls[id] {
                if url.count > longest || used + url.count > longestTotal { output += tooLarge } else { output += url; used += url.count }
            } else { output += missing }
            last = whole.upperBound
        }
        return output + content[last...]
    }

    /// Loads what the content names and puts it in. A picture that can't be had becomes the placeholder.
    @MainActor static func resolve(_ content: String, images: ReplyImages, server: String) async -> String {
        var urls: [String: String] = [:]
        for id in references(content).prefix(most) {
            guard let item = images.byID[id], let image = try? await ChatBlobs.shared.image(sha: item["blob"].string, mime: item["mime"].string, server: server) else { continue }
            urls[id] = await Task.detached { address(image) }.value
        }
        return fill(content, urls: urls)
    }

    /// The picture as a data address, smaller until it fits.
    private static func address(_ image: UIImage) -> String? {
        for side in [1600.0, 1200, 900, 640] {
            let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
            let scale = min(1, side / max(pixels.width, pixels.height, 1))
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let drawn = UIGraphicsImageRenderer(size: CGSize(width: max(1, pixels.width * scale), height: max(1, pixels.height * scale)), format: format).image { _ in image.draw(in: CGRect(x: 0, y: 0, width: max(1, pixels.width * scale), height: max(1, pixels.height * scale))) }
            let clear = image.cgImage.map { ![.none, .noneSkipLast, .noneSkipFirst].contains($0.alphaInfo) } ?? false
            guard let data = clear ? drawn.pngData() : drawn.jpegData(compressionQuality: 0.85) else { continue }
            let url = "data:image/\(clear ? "png" : "jpeg");base64," + data.base64EncodedString()
            if url.count <= longest { return url }
        }
        return nil
    }
}

/// Everything the bundled parts ask to be said about them.
struct WebRuntimeLicences: View {
    private var text: String { Bundle.main.url(forResource: "WebRuntimeLicences", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "" }
    @State private var parts: [String] = []
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 28) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, part in Text(part).font(.caption).foregroundStyle(Theme.inkSecondary).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
            }.padding(20)
        }
        .background(Theme.sunken)
        .navigationTitle("Included software").navigationBarTitleDisplayMode(.inline)
        .task { parts = text.components(separatedBy: "\n" + String(repeating: "-", count: 72) + "\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) } }
    }
}
