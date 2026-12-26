import SwiftUI

/// One version of a widget, running in the app where the person's own stands: what draws it in the chat and on its own page
/// shares this, so a tap in one shows in the other, and counts on the Home Screen. An older version is only looked at.
@MainActor @Observable final class WidgetStage {
    static let sizes: [(id: String, name: String, width: Double, height: Double)] = [("small", "Small", 158, 158), ("medium", "Medium", 338, 158), ("large", "Large", 338, 354), ("rectangular", "Lock screen", 160, 72), ("circular", "Lock screen, round", 72, 72)]
    private static let open = NSMapTable<NSString, WidgetStage>.strongToWeakObjects()

    /// The stage of that version, or of the newest one. It lives as long as something shows it.
    static func of(_ id: String, version: Int?, store: AppStore) -> WidgetStage {
        let key = "\(store.address)|\(id)|\(version.map(String.init) ?? "")" as NSString
        if let known = open.object(forKey: key) { return known }
        let stage = WidgetStage(id: id, version: version, store: store)
        open.setObject(stage, forKey: key)
        return stage
    }
    /// Something was set in a widget on another device.
    static func changed() { for case let stage as WidgetStage in open.objectEnumerator() ?? NSEnumerator() where stage.engine != nil { Task { await stage.takeState(); await stage.draw() } } }

    let id: String
    let version: Int?
    private(set) var trees: [String: JSON] = [:]
    private(set) var pictures: [String: CGImage] = [:]
    private(set) var problem: String?
    /// The version drawn now.
    private(set) var shown = 0
    @ObservationIgnored private weak var store: AppStore?
    @ObservationIgnored private var engine: WidgetEngine?
    @ObservationIgnored private var kept: KeptWidget
    @ObservationIgnored private var coming = 0
    @ObservationIgnored private var work: Task<Void, Never>?
    private var mayTap: Bool { version == nil }

    init(id: String, version: Int?, store: AppStore) {
        self.id = id; self.version = version; self.store = store
        kept = KeptWidget(id: id, title: "", code: "")
    }

    /// Shows version `number`. What stood there stays until the new one can be drawn. The work goes on when the view that asked
    /// is gone: another one may show the same stage.
    func follow(_ number: Int) async {
        if number != shown, number != coming { work = Task { await take(number) } }
        await work?.value
    }

    private func take(_ number: Int) async {
        guard let store else { return }
        coming = number
        defer { if coming == number { coming = 0 } }
        do {
            let full = try await store.rpc.call("artifacts.get", ["id": .string(id), "version": .number(Double(number))])
            guard coming == number else { return }
            let id = id
            let made = try await WidgetEngine(code: full["content"]["content"].string) { [weak store] prompt, system in
                guard let store else { throw MobileError.message("No server here.") }
                return try await store.rpc.call("widgets.ask", ["id": .string(id), "prompt": .string(prompt)].merging(system.map { ["system": .string($0)] } ?? [:]) { a, _ in a })["text"].string
            }
            guard coming == number else { return }
            await takeState()
            engine = made; problem = nil; kept.error = nil; kept.data = .null
            // With its data at once, rather than empty for a moment first.
            if made.loads { if trees.isEmpty { await draw() }; await load() } else { await draw() }
            shown = number
        } catch is CancellationError { return } catch { problem = ChatError.text(error) }
    }

    private func takeState() async {
        guard let store, let copy = try? await store.rpc.call("widgets.sync", ["id": .string(id)]) else { return }
        kept.state = WidgetShelf.json(copy["state"]); kept.feed = WidgetShelf.json(copy["feed"])
    }

    private func context(_ size: String) -> JSON {
        let room = Self.sizes.first { $0.id == size }!
        return WidgetShelf.context(kept, size: size, width: room.width, height: room.height)
    }

    private func load() async {
        do { kept.data = try await engine?.load(context("medium")) ?? .null; kept.error = nil } catch { kept.error = error.localizedDescription; problem = kept.error }
        await draw()
        if let engine, let large = trees["large"] { pictures = await WidgetPictures.load(large, hosts: engine.hosts) }
    }

    private func draw() async {
        guard let engine else { return }
        var made: [String: JSON] = [:]
        for size in Self.sizes { do { made[size.id] = try await engine.view(context(size.id)).tree } catch { problem = error.localizedDescription } }
        withAnimation(.snappy) { trees = made }
    }

    func act(_ name: String, _ argument: JSON, _ size: String) {
        guard mayTap else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task {
            guard let engine else { return }
            do {
                let result = try await engine.act(context(size), name, with: argument)
                kept.state = result.state
                await draw()
                if let store { _ = try await store.rpc.call("widgets.sync", ["id": .string(id), "state": .string(result.state.text), "stateAt": .number((Date.now.timeIntervalSince1970 * 1000).rounded())]) }
                if result.reload { await load() }
            } catch { problem = error.localizedDescription }
        }
    }
}

/// A widget at one size, as on the Home Screen.
struct WidgetPiece: View {
    let stage: WidgetStage
    let size: String
    /// Its buttons work.
    var live = true

    var body: some View {
        let room = WidgetStage.sizes.first { $0.id == size }!, lock = WidgetCanvas.onLockScreen(size), shape = RoundedRectangle(cornerRadius: lock ? (size == "circular" ? 36 : 22) : 24, style: .continuous)
        Group {
            if let tree = stage.trees[size] {
                WidgetCanvas(tree: tree, size: size, pictures: stage.pictures) { stage.act($0, $1, size) }
                    .frame(width: room.width, height: room.height)
                    // The lock screen draws no box around it; this one needs a rim.
                    .padding(size == "rectangular" ? 11 : 0)
                    .background { if lock { Color(hex: 0x3C424E) } else { WidgetGround(tree: tree) } }
                    .allowsHitTesting(live)
            } else {
                Theme.surface.frame(width: room.width, height: room.height)
                    .overlay { if stage.problem == nil { ProgressView() } else { Image(systemName: "exclamationmark.triangle").foregroundStyle(Theme.inkMuted) } }
            }
        }
        .clipShape(shape)
        .grayscale(lock ? 1 : 0)
        .modifier(Night(on: lock))
        .shadow(color: .black.opacity(0.10), radius: 14, y: 6)
    }

    /// The lock screen is dark whatever the app is.
    private struct Night: ViewModifier { let on: Bool; func body(content: Content) -> some View { if on { content.environment(\.colorScheme, .dark) } else { content } } }
}

/// What a widget stands on in the app: a quiet Home Screen.
struct WidgetWallpaper: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        LinearGradient(colors: scheme == .dark ? [Color(hex: 0x1D2530), Color(hex: 0x2A2320), Color(hex: 0x251F2B)] : [Color(hex: 0xDFE6EE), Color(hex: 0xEFE5DC), Color(hex: 0xE6DFEA)], startPoint: .topLeading, endPoint: .bottomTrailing)
    }
}

/// A finished widget in the conversation: itself, at the medium size, with working buttons. The rest of the card opens it.
struct WidgetCard: View {
    let store: AppStore
    let artifact: JSON
    /// The version this step made; nil when the server didn't say.
    let version: Int?
    let open: () -> Void
    @State private var stage: WidgetStage
    @State private var width: CGFloat = 370

    init(store: AppStore, artifact: JSON, version: Int?, open: @escaping () -> Void) {
        self.store = store; self.artifact = artifact; self.version = version; self.open = open
        _stage = State(initialValue: Self.stage(store, artifact, version))
    }
    private static func stage(_ store: AppStore, _ artifact: JSON, _ version: Int?) -> WidgetStage {
        let newest = version == nil || version == artifact["version"].int
        return .of(artifact["id"].string, version: newest ? nil : version, store: store)
    }

    private var newest: Bool { stage.version == nil }
    private var title: String { artifact["title"].string.isEmpty ? "Widget" : artifact["title"].string }
    private var about: String { "Widget" + (artifact["versions"].int > 1 ? ", version \(version ?? artifact["version"].int)" : "") }

    var body: some View {
        let scale = min(1, max(0.5, (width - 32) / 338))
        VStack(spacing: 0) {
            WidgetPiece(stage: stage, size: "medium", live: newest)
                .scaleEffect(scale).frame(width: 338 * scale, height: 158 * scale)
                .padding(.vertical, 18).frame(maxWidth: .infinity)
                .background { WidgetWallpaper().contentShape(Rectangle()).onTapGesture(perform: open) }
            Button(action: open) {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1)
                        Text(about).font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit()
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted)
                }.padding(.horizontal, 16).padding(.vertical, 12).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("\(title), \(about)").accessibilityHint("Opens the widget in every size")
        }
        .card(radius: 18).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .frame(maxWidth: 420)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: "\(version ?? 0)|\(artifact["version"].int)") {
            // A newer version was made: this card keeps the one it stands for.
            let now = Self.stage(store, artifact, version)
            if now !== stage { stage = now }
            await stage.follow(version ?? artifact["version"].int)
        }
    }
}

/// A widget on its own page: at the size the person picks, working, with a box to say what should change. The reply's work
/// shows here too, and the widget turns into the new version in its place.
struct WidgetBench: View {
    let store: AppStore
    /// The artifact as the server last described it.
    let artifact: JSON
    let version: Int
    @State private var stage: WidgetStage
    @State private var size = Launch.value("--size") ?? "medium"
    @State private var showsHow = false
    @State private var words = ""
    @State private var sending = false
    /// The last message of the conversation when the person asked for something here: what comes after it is the answer.
    @State private var askedAfter: String?
    @State private var arrived = 0
    @FocusState private var writing: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(store: AppStore, artifact: JSON, version: Int) {
        self.store = store; self.artifact = artifact; self.version = version
        _stage = State(initialValue: .of(artifact["id"].string, version: version == artifact["versions"].int ? nil : version, store: store))
    }

    private var session: String { artifact["sessionId"].string }
    private var here: Bool { store.selected == session }
    private var newest: Bool { version == artifact["versions"].int }
    /// A guest who only watches, or a page without its conversation, has nothing to say here.
    private var mayAsk: Bool { newest && !session.isEmpty && !(here && ChatHub.of(store).coop[session].map { $0["role"].string == "viewer" || $0["ended"].bool } ?? false) }

    var body: some View {
        VStack(spacing: 0) {
            Picker("Size", selection: $size.animation(reduceMotion ? nil : .snappy)) {
                Text("Small").tag("small"); Text("Medium").tag("medium"); Text("Large").tag("large"); Text("Lock Screen").tag("lock")
            }.pickerStyle(.segmented).padding(.horizontal, 16).padding(.top, 8).frame(maxWidth: 480)
            GeometryReader { room in
                let need = needed, scale = min(1, max(0.3, min((room.size.width - 32) / need.width, (room.size.height - 24) / need.height)))
                pieces.scaleEffect(scale).frame(width: room.size.width, height: room.size.height)
            }
            if let problem = stage.problem { Text(problem).font(.footnote).foregroundStyle(Theme.danger).lineLimit(4).multilineTextAlignment(.center).textSelection(.enabled).padding(.horizontal, 24).padding(.bottom, 12) }
            if !writing, !stage.trees.isEmpty {
                Button("Add to Home Screen", systemImage: "plus.square.on.square") { showsHow = true }.font(.subheadline.weight(.medium)).buttonStyle(.glass).controlSize(.large).padding(.bottom, 14).transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .snappy, value: writing)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { WidgetWallpaper().ignoresSafeArea().onTapGesture { writing = false } }
        .safeAreaInset(edge: .bottom, spacing: 0) { if mayAsk { talk } }
        .sheet(isPresented: $showsHow) { WidgetHowTo().presentationDetents([.medium]) }
        .sensoryFeedback(.success, trigger: arrived)
        .task(id: version) {
            let before = stage.shown
            await stage.follow(version)
            if before > 0, stage.shown > before { arrived += 1 }
        }
    }

    private var needed: CGSize {
        if size == "lock" { return CGSize(width: 278, height: 94) }
        let one = WidgetStage.sizes.first { $0.id == size } ?? WidgetStage.sizes[1]
        return CGSize(width: one.width, height: one.height)
    }

    private var pieces: some View {
        Group {
            if size == "lock" { HStack(spacing: 24) { WidgetPiece(stage: stage, size: "circular", live: newest); WidgetPiece(stage: stage, size: "rectangular", live: newest) } }
            else { WidgetPiece(stage: stage, size: WidgetStage.sizes.contains { $0.id == size } ? size : "medium", live: newest) }
        }
        // A new version settles in with a small breath.
        .phaseAnimator(reduceMotion ? [1.0] : [1.0, 1.035, 1.0], trigger: arrived) { view, scale in view.scaleEffect(scale) } animation: { _ in .smooth(duration: 0.28) }
    }

    // MARK: asking for a change

    private var talk: some View {
        VStack(alignment: .leading, spacing: 10) {
            Reading { status }
            HStack(alignment: .bottom, spacing: 10) {
                TextField("What should change?", text: $words, axis: .vertical).lineLimit(1...4).focused($writing).padding(.vertical, 9).padding(.leading, 4)
                    .accessibilityLabel("Ask for a change to this widget")
                Reading { sendButton }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8).raisedBox(radius: 24)
        .padding(.horizontal, 12).padding(.bottom, 8)
        .frame(maxWidth: 640).frame(maxWidth: .infinity)
    }

    private var running: Bool { here && ["running", "waiting"].contains(store.head.status) }
    private var empty: Bool { words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    @ViewBuilder private var sendButton: some View {
        let stops = running && empty
        Button { stops ? stop() : send() } label: {
            Image(systemName: stops ? "stop.fill" : "arrow.up").font(.system(size: stops ? 13 : 16, weight: .bold)).foregroundStyle(.white).frame(width: 36, height: 36).background(Theme.clay.opacity(stops || !empty ? 1 : 0.35), in: Circle())
        }
        .buttonStyle(.plain).disabled(sending || !stops && empty).padding(.bottom, 1).accessibilityLabel(stops ? "Stop" : "Send")
    }

    @ViewBuilder private var status: some View {
        let said = Self.says(store.transcript, here: here, after: askedAfter)
        if sending || said != nil {
            HStack(spacing: 8) {
                switch said {
                case .asks: Text("Atelier has a question for you.").frame(maxWidth: .infinity, alignment: .leading); Button("Show chat") { dismiss() }.fontWeight(.semibold).tint(Theme.clay)
                case .works(let what): ProgressView().controlSize(.mini); Text(what)
                case .answered(let text): Text(text).lineLimit(writing ? 2 : 4).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                case nil: ProgressView().controlSize(.mini); Text("Sending")
                }
            }
            .font(.subheadline).foregroundStyle(Theme.inkSecondary).padding(.horizontal, 4).padding(.top, 6).contentTransition(.opacity)
        }
    }

    enum Says: Equatable { case works(String), asks, answered(String) }
    /// What the conversation has to say here: how far the work is, a question only the chat can show, or its answer.
    static func says(_ transcript: Transcript, here: Bool, after: String?) -> Says? {
        guard here else { return nil }
        if transcript.pending != .null { return .asks }
        let messages = transcript.messages
        let last = messages.last { $0["role"].string == "assistant" }
        if transcript.status == "running" {
            let part = messages.last?["role"].string == "assistant" ? messages.last?["parts"].array.last : nil
            return .works(part?["type"].string == "tool_call" && ["artifact", "Widget"].contains(part?["name"].string ?? "") ? "Working on the widget" : "Thinking")
        }
        guard let after, let last, last["id"].string != after, let start = messages.lastIndex(where: { $0["id"].string == after }).map({ $0 + 1 }) ?? (after.isEmpty ? 0 : nil) else { return nil }
        guard messages[start...].contains(where: { $0["id"] == last["id"] }) else { return nil }
        if last["error"] != .null { return .answered("That didn't work. The chat says why.") }
        let text = last["parts"].array.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : .answered((try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))).map { String($0.characters) } ?? text)
    }

    private func send() {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending else { return }
        guard store.connected else { store.notify("You're offline. Your words stay here."); return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        sending = true; words = ""; writing = false
        Task {
            defer { sending = false }
            if !here { await ChatNav.open(store, session) }
            guard here else { words = text; return }
            askedAfter = store.transcript.messages.last?["id"].string ?? ""
            // Which one is meant, when the chat has made several.
            let several = store.artifacts.filter { $0["type"].string == "widget" }.count > 1
            // What waits in the chat's own box is not part of this.
            do { try await store.send(several ? "“\(artifact["title"].string)”: \(text)" : text, giveBack: false) }
            // Refused, it is here again, before what was written meanwhile. Otherwise the chat has it, and sends it by itself.
            catch where store.uncertain.contains(session) { store.notify("It goes out once Atelier is connected.") }
            catch { words = words.isEmpty ? text : text + "\n" + words; store.notify(ChatError.text(error)) }
        }
    }

    private func stop() {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        Task { do { try await ChatActions.stop(store) } catch { store.notify(ChatError.text(error)) } }
    }
}

/// The steps the system leaves to the person: no app may place a widget by itself.
private struct WidgetHowTo: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Add to Home Screen").font(.title3.weight(.semibold))
            ForEach(Array(["Touch and hold an empty place on the Home Screen, then tap Edit and Add Widget.", "Choose Atelier, swipe to the size you want and tap Add Widget.", "It shows your newest widget. For another one, hold it and tap Edit Widget."].enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 12) { Text("\(index + 1)").font(.headline).foregroundStyle(Theme.clay).frame(width: 18); Text(step).fixedSize(horizontal: false, vertical: true) }
            }
            Text("The small and round sizes are there for the lock screen too.").font(.footnote).foregroundStyle(Theme.inkMuted)
            Spacer(minLength: 0)
            Button { dismiss() } label: { Text("Done").frame(maxWidth: .infinity) }.buttonStyle(.glassProminent).tint(Theme.clay).controlSize(.large)
        }
        .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Theme.background)
    }
}

/// A widget's picture on the Artifacts page: the small size, as it stands.
@MainActor enum WidgetLook {
    static func small(_ id: String, _ code: String, dark: Bool, store: AppStore) async -> UIImage? {
        guard let engine = try? await WidgetEngine(code: code, ask: { _, _ in throw MobileError.message("") }) else { return nil }
        var kept = KeptWidget(id: id, title: "", code: code)
        if let copy = try? await store.rpc.call("widgets.sync", ["id": .string(id)]) { kept.state = WidgetShelf.json(copy["state"]); kept.feed = WidgetShelf.json(copy["feed"]) }
        if engine.loads { kept.data = (try? await engine.load(WidgetShelf.context(kept, size: "small", width: 158, height: 158))) ?? .null }
        guard let tree = try? await engine.view(WidgetShelf.context(kept, size: "small", width: 158, height: 158)).tree else { return nil }
        let picture = ImageRenderer(content: WidgetCanvas(tree: tree, tap: { _, _ in }).frame(width: 158, height: 158).background { WidgetGround(tree: tree) }.clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous)).padding(.vertical, 20).padding(.horizontal, 70).background(Theme.sunken).environment(\.colorScheme, dark ? .dark : .light))
        picture.scale = 3
        return picture.uiImage
    }
}
