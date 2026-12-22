import SwiftUI
import WebKit

// Formulas and diagrams, set by KaTeX and Mermaid. Both draw web pages, and a web view per formula would be far too heavy
// for a conversation, so one hidden page draws them all, one after the other, and each becomes a picture.

/// A finished picture of a formula or a diagram, in points.
struct ReplyDrawing {
    let size: CGSize
    /// How far a formula reaches below the line it stands on.
    let depth: CGFloat
    /// One colour: only the shape counts, and it takes the colour of the words around it.
    let shape: Bool
    let picture: UIImage

    func image(_ color: UIColor) -> UIImage { shape ? picture.withTintColor(color, renderingMode: .alwaysOriginal) : picture }
}

@MainActor @Observable final class ReplyDrawings {
    enum Request: Hashable {
        case math(String, display: Bool, size: CGFloat)
        case diagram(String, dark: Bool)
    }
    enum Result { case drawn(ReplyDrawing), failed(String) }
    static let shared = ReplyDrawings()

    private(set) var results: [Request: Result] = [:]
    @ObservationIgnored private var order: [Request] = []
    @ObservationIgnored private var waiting: [Request] = []
    @ObservationIgnored private var working = false
    @ObservationIgnored private var drawer: ReplyDrawer?

    /// The drawing if there is one; asks for it if not. Formulas asked for in one moment are drawn together.
    func drawing(_ request: Request) -> ReplyDrawing? {
        switch results[request] {
        case .drawn(let drawing): return drawing
        case .failed: return nil
        case nil:
            if !waiting.contains(request) { waiting.append(request); start() }
            return nil
        }
    }

    private func start() {
        guard !working else { return }
        working = true
        Task {
            // Let the rest of the reply ask too.
            try? await Task.sleep(for: .milliseconds(30))
            while !waiting.isEmpty { await next() }
            working = false
        }
    }

    private func next() async {
        let drawer = drawer ?? ReplyDrawer()
        self.drawer = drawer
        if case .diagram(let source, let dark) = waiting[0] {
            let request = waiting[0]
            keep(request, await drawer.diagram(source, dark: dark))
            waiting.removeAll { $0 == request }
            return
        }
        let batch = Array(waiting.filter { if case .math = $0 { true } else { false } }.prefix(16))
        let drawn = await drawer.math(batch)
        for (request, result) in zip(batch, drawn) { keep(request, result) }
        waiting.removeAll { batch.contains($0) }
    }

    private func keep(_ request: Request, _ result: Result) {
        results[request] = result
        order.append(request)
        if order.count > 400 { for old in order.prefix(100) { results[old] = nil }; order.removeFirst(100) }
    }
}

@MainActor final class ReplyDrawer: NSObject, WKNavigationDelegate {
    nonisolated static let style = """
    html,body{margin:0;background:transparent}#stage{position:absolute;left:0;top:0}
    .f{position:absolute;left:0;white-space:nowrap;color:#000;padding:2px 3px}.f .katex-display{margin:0}.f .katex-display>.katex{white-space:nowrap}
    .d{position:absolute;left:0;top:0;font-family:-apple-system,sans-serif}.d svg{display:block;height:auto}
    .d .edgeLabel,.d .edgeLabel p{color:var(--ink)!important}.d .labelBkg,.d .edgeLabel{background:var(--ground)!important}
    """
    nonisolated static let script = """
    const stage = document.getElementById('stage');
    window.drawMath = async (list) => {
      stage.replaceChildren();
      const rows = list.map(({ tex, display, size, color }) => {
        const row = document.createElement('div');
        row.className = 'f'; row.style.fontSize = size + 'px'; if (color) row.style.color = color;
        // A box with no height on the baseline tells where the line is.
        const mark = document.createElement('span'); mark.style.cssText = 'display:inline-block;width:0;height:0';
        const body = document.createElement('span');
        let error = '';
        try { body.innerHTML = atelierParts.katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: false, trust: false, maxExpand: 500, maxSize: 60 }); } catch (e) { error = String(e && e.message || e); }
        row.append(mark, body); stage.append(row);
        return { row, mark, error };
      });
      // The fonts are in the style sheet itself; a formula measured before they are there is cut off.
      stage.getBoundingClientRect();
      await Promise.all([...document.fonts].map((font) => font.load().catch(() => {})));
      await document.fonts.ready;
      let top = 0;
      return rows.map(({ row, mark, error }) => {
        row.style.top = top + 'px';
        const box = row.getBoundingClientRect(), line = mark.getBoundingClientRect().bottom;
        const height = Math.ceil(box.height), at = top;
        top += height + 2;
        return { x: 0, y: at, width: Math.ceil(box.width), height, depth: Math.max(0, box.bottom - line), error };
      });
    };
    let mermaidReady, count = 0;
    window.drawDiagram = async (source, dark, ink, ground) => {
      mermaidReady ??= new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = 'atelier-web://runtime/mermaid.js'; s.onload = resolve; s.onerror = () => reject(new Error('Mermaid could not be loaded.')); document.head.append(s); });
      await mermaidReady;
      const mermaid = atelierParts.mermaid.default;
      document.documentElement.style.setProperty('--ink', ink); document.documentElement.style.setProperty('--ground', ground);
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: dark ? 'dark' : 'neutral', fontFamily: '-apple-system, sans-serif' });
      stage.replaceChildren();
      const { svg } = await mermaid.render('diagram' + (++count), source);
      const box = document.createElement('div'); box.className = 'd'; box.innerHTML = svg; stage.append(box);
      const drawing = box.querySelector('svg'), view = drawing.viewBox.baseVal;
      const width = Math.ceil(view && view.width || drawing.getBoundingClientRect().width), height = Math.ceil(view && view.height || drawing.getBoundingClientRect().height);
      drawing.style.maxWidth = 'none'; drawing.setAttribute('width', width); drawing.setAttribute('height', height); drawing.style.width = width + 'px'; drawing.style.height = height + 'px';
      return { width, height };
    };
    """

    private let view: WKWebView
    private var loaded: CheckedContinuation<Void, Never>?
    private var isLoaded = false

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(WebRuntimeScheme(), forURLScheme: WebRuntime.scheme)
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 800), configuration: config)
        super.init()
        view.navigationDelegate = self
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.hideEdges()
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finishLoading() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { finishLoading() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { finishLoading() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { isLoaded = false; finishLoading() }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) { decisionHandler(action.request.url?.scheme == WebRuntime.scheme ? .allow : .cancel) }
    private func finishLoading() { let waiting = loaded; loaded = nil; waiting?.resume() }

    /// Behind everything in the window: a web view outside of one draws nothing.
    private func prepare() async {
        if view.window == nil, let window = CodePresenter.topController()?.view.window { window.insertSubview(view, at: 0) }
        guard !isLoaded else { return }
        await withCheckedContinuation { continuation in
            loaded = continuation
            view.load(URLRequest(url: URL(string: "\(WebRuntime.scheme)://runtime/drawer.html")!))
        }
        isLoaded = true
    }

    private func call(_ script: String, _ arguments: [String: Any]) async throws -> Any? {
        try await view.callAsyncJavaScript(script, arguments: arguments, contentWorld: .page)
    }

    /// `scale`: pixels per point; 0 is the screen's.
    private func snapshot(_ rect: CGRect, scale: CGFloat = 0) async -> UIImage? {
        view.frame = CGRect(x: 0, y: 0, width: max(320, rect.maxX.rounded(.up)), height: max(320, rect.maxY.rounded(.up)))
        let config = WKSnapshotConfiguration()
        config.rect = rect
        config.afterScreenUpdates = true
        // A page that has just grown is painted a frame later.
        _ = try? await call("await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 150); })", [:])
        if scale > 0 { config.snapshotWidth = NSNumber(value: Double(rect.width * scale / max(1, view.traitCollection.displayScale))) }
        return try? await view.takeSnapshot(configuration: config)
    }

    /// Whether a formula brings colours of its own.
    static func isColored(_ tex: String) -> Bool { tex.range(of: #"\\(color|textcolor|colorbox|fcolorbox)\b"#, options: .regularExpression) != nil }

    func math(_ requests: [ReplyDrawings.Request]) async -> [ReplyDrawings.Result] {
        await prepare()
        let list: [[String: Any]] = requests.map { request in
            guard case .math(let tex, let display, let size) = request else { return [:] }
            // Colours are drawn on a middle grey that reads on both paper and night.
            return ["tex": tex, "display": display, "size": Double(size), "color": Self.isColored(tex) ? "#767672" : ""]
        }
        let failure = { (text: String) in requests.map { _ in ReplyDrawings.Result.failed(text) } }
        guard let rows = try? await call("return await window.drawMath(list)", ["list": list]) as? [[String: Any]], rows.count == requests.count else { isLoaded = false; return failure("The formula could not be set.") }
        let boxes = rows.map { row in CGRect(x: 0, y: row["y"] as? Double ?? 0, width: min(4000, row["width"] as? Double ?? 0), height: row["height"] as? Double ?? 0) }
        let all = boxes.reduce(CGRect(x: 0, y: 0, width: 1, height: 1)) { $0.union($1) }
        guard let sheet = await snapshot(all), let pixels = sheet.cgImage else { return failure("The formula could not be set.") }
        let scale = CGFloat(pixels.width) / all.width
        return zip(zip(requests, rows), boxes).map { pair, box in
            if let error = pair.1["error"] as? String, !error.isEmpty { return .failed(error) }
            guard case .math(let tex, _, _) = pair.0, box.width > 0, box.height > 0,
                  let cut = pixels.cropping(to: CGRect(x: box.minX * scale, y: box.minY * scale, width: box.width * scale, height: box.height * scale).integral) else { return .failed("The formula could not be set.") }
            let colored = Self.isColored(tex)
            guard let picture = colored ? cut : Self.shape(cut) else { return .failed("The formula could not be set.") }
            return .drawn(ReplyDrawing(size: box.size, depth: pair.1["depth"] as? Double ?? 0, shape: !colored, picture: UIImage(cgImage: picture, scale: scale, orientation: .up)))
        }
    }

    func diagram(_ source: String, dark: Bool) async -> ReplyDrawings.Result {
        await prepare()
        do {
            let answer = try await call("return await window.drawDiagram(source, dark, ink, ground)", ["source": source, "dark": dark, "ink": dark ? "#F0EFEC" : "#0B0B0B", "ground": dark ? "#20201F" : "#FFFFFF"]) as? [String: Any]
            guard let width = answer?["width"] as? Double, let height = answer?["height"] as? Double, width > 0, height > 0 else { return .failed("There is nothing to draw.") }
            let size = CGSize(width: min(width, 6000), height: min(height, 6000))
            // At most about eight million pixels, whatever the diagram's size.
            let scale = min(3, (8_000_000 / (size.width * size.height)).squareRoot())
            guard let picture = await snapshot(CGRect(origin: .zero, size: size), scale: scale) else { return .failed("The picture could not be taken.") }
            return .drawn(ReplyDrawing(size: size, depth: 0, shape: false, picture: picture))
        } catch {
            // Mermaid's own words go on with the lines around the mistake; the first says where it is.
            let said = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
            let first = said.replacingOccurrences(of: "Error: ", with: "").split(separator: "\n").first.map(String.init) ?? said
            return .failed(first.hasSuffix(":") ? first.dropLast() + "." : first)
        }
    }

    /// Black on white, or black on nothing, as a shape: the darker a pixel, the more of it there is.
    static func shape(_ image: CGImage) -> CGImage? {
        let width = image.width, height = image.height
        guard width > 0, height > 0, let gray = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        gray.setFillColor(gray: 1, alpha: 1)
        gray.fill(CGRect(x: 0, y: 0, width: width, height: height))
        gray.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let from = gray.data?.assumingMemoryBound(to: UInt8.self),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let to = context.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
        let row = gray.bytesPerRow
        for y in 0..<height { for x in 0..<width {
            let place = (y * width + x) * 4
            to[place] = 0; to[place + 1] = 0; to[place + 2] = 0; to[place + 3] = 255 - from[y * row + x]
        } }
        return context.makeImage()
    }
}

// MARK: - A formula on lines of its own

struct ReplyFormula: View {
    let source: String
    @State private var room: CGFloat = 0
    @Environment(\.fontResolutionContext) private var fontContext

    var body: some View {
        let size = (ReplyText.font(.body).resolve(in: fontContext).ctFont as UIFont).pointSize
        let reading = MathText.plain(source)
        ScrollView(.horizontal, showsIndicators: false) {
            Group {
                if let drawing = ReplyDrawings.shared.drawing(.math(source, display: true, size: size)) {
                    Image(uiImage: drawing.image(UIColor(Theme.ink))).renderingMode(drawing.shape ? .template : .original).resizable().frame(width: drawing.size.width, height: drawing.size.height).foregroundStyle(Theme.ink)
                } else {
                    Text(reading).font(.reading(.title3)).italic().foregroundStyle(Theme.ink).fixedSize(horizontal: true, vertical: false)
                }
            }
            .padding(.vertical, 4)
            .frame(minWidth: room)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
        .contextMenu { Button("Copy formula", systemImage: "doc.on.doc") { UIPasteboard.general.string = source } }
        .accessibilityElement(children: .ignore).accessibilityLabel(reading)
    }
}

// MARK: - A diagram

/// A `mermaid` fence as the diagram it describes, or as its source. It opens full screen, to look at closely.
struct ReplyDiagram: View {
    let source: String
    @State private var showsSource = false
    @State private var settled = ""
    @State private var full = false
    @Environment(\.colorScheme) private var scheme

    private var result: ReplyDrawings.Result? { settled == source ? ReplyDrawings.shared.results[.diagram(source, dark: scheme == .dark)] : nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Text("Diagram").font(.caption.weight(.medium)).foregroundStyle(Theme.inkMuted)
                Spacer()
                Button(showsSource ? "Show diagram" : "Show source") { withAnimation(.snappy) { showsSource.toggle() } }
                    .font(.caption.weight(.medium)).buttonStyle(.plain).foregroundStyle(Theme.inkMuted).padding(.vertical, 11).padding(.leading, 16).contentShape(Rectangle())
                Button { UIPasteboard.general.string = source; UIImpactFeedbackGenerator(style: .light).impactOccurred() } label: { Image(systemName: "doc.on.doc").font(.caption.weight(.medium)).padding(.vertical, 11).padding(.leading, 18).contentShape(Rectangle()) }
                    .buttonStyle(.plain).foregroundStyle(Theme.inkMuted).accessibilityLabel("Copy source")
            }.padding(.horizontal, 14)
            Divider().overlay(Theme.hairline)
            if showsSource { code } else {
                switch result {
                case .drawn(let drawing):
                    Button { full = true } label: {
                        Image(uiImage: drawing.picture).resizable().aspectRatio(drawing.size, contentMode: .fit)
                            .frame(maxWidth: drawing.size.width, maxHeight: min(drawing.size.height, 520)).padding(14).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.plain).accessibilityLabel("Diagram").accessibilityHint("Opens it full screen")
                    .fullScreenCover(isPresented: $full) { ReplyPictureScreen(title: "Diagram", image: drawing.picture) }
                case .failed(let why):
                    code
                    Text("This diagram couldn’t be drawn: \(why)").font(.footnote).foregroundStyle(Theme.danger).lineLimit(4).padding(.horizontal, 14).padding(.bottom, 12)
                case nil: code
                }
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .task(id: "\(source)|\(scheme == .dark)") {
            // Half a diagram is not one: it is drawn once its source has stopped growing.
            if settled != source { try? await Task.sleep(for: .milliseconds(450)) }
            guard !Task.isCancelled else { return }
            settled = source
            _ = ReplyDrawings.shared.drawing(.diagram(source, dark: scheme == .dark))
        }
    }

    private var code: some View {
        ScrollView(.horizontal, showsIndicators: false) { Text(source).font(.system(size: 13.5, design: .monospaced)).lineSpacing(3).fixedSize(horizontal: true, vertical: false).padding(14).textSelection(.enabled) }.environment(\.layoutDirection, .leftToRight)
    }
}

/// One picture on the whole screen, to pinch and drag, on the page's own ground.
struct ReplyPictureScreen: View {
    let title: String
    let image: UIImage
    var dark = false
    @State private var pull: CGFloat = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topTrailing) {
            (dark ? Color.black : Theme.background).ignoresSafeArea()
            ZoomScroll(image: image, onTap: {}, onPull: { pull = $0 }, onRelease: { travelled, speed in
                if abs(travelled) > 110 || abs(speed) > 900 { dismiss() } else { withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { pull = 0 } }
            }).ignoresSafeArea().offset(y: pull).accessibilityLabel(title)
            HStack {
                ShareLink(item: Image(uiImage: image), preview: SharePreview(title, image: Image(uiImage: image))) { Image(systemName: "square.and.arrow.up").font(.system(size: 15, weight: .semibold)).frame(width: 44, height: 44) }.buttonStyle(.glass).clipShape(Circle()).accessibilityLabel("Share")
                Spacer()
                Button { dismiss() } label: { Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).frame(width: 44, height: 44) }.buttonStyle(.glass).clipShape(Circle()).accessibilityLabel("Close")
            }.padding(.horizontal, 16).padding(.top, 8)
        }
    }
}
