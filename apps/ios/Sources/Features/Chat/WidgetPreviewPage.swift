import SwiftUI

/// A widget in the app: every size, drawn as on the Home Screen, where the person's own widget stands. A tap here counts
/// there too, unless this is an older version, which is only looked at.
struct WidgetPreviewPage: View {
    let id: String
    let code: String
    let newest: Bool
    var store: AppStore?
    @State private var engine: WidgetEngine?
    @State private var kept: KeptWidget
    @State private var trees: [String: JSON] = [:]
    @State private var pictures: [String: CGImage] = [:]
    @State private var problem: String?
    @State private var showsHow = false

    private static let sizes: [(id: String, name: String, width: Double, height: Double)] = [("small", "Small", 158, 158), ("medium", "Medium", 338, 158), ("large", "Large", 338, 354), ("rectangular", "Lock screen", 160, 72), ("circular", "Lock screen, round", 72, 72)]

    init(id: String, code: String, newest: Bool, store: AppStore?) {
        self.id = id; self.code = code; self.newest = newest; self.store = store
        _kept = State(initialValue: KeptWidget(id: id, title: "", code: code))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                if let problem { Text(problem).font(.footnote).foregroundStyle(Theme.danger).multilineTextAlignment(.center).textSelection(.enabled) }
                ForEach(Self.sizes, id: \.id) { size in
                    if let tree = trees[size.id] {
                        let lock = WidgetCanvas.onLockScreen(size.id)
                        VStack(spacing: 8) {
                            WidgetCanvas(tree: tree, size: size.id, pictures: pictures) { act($0, $1, size.id) }
                                .frame(width: size.width, height: size.height)
                                .background { if lock { Color(hex: 0x3C424E) } else { WidgetGround(tree: tree) } }
                                .clipShape(RoundedRectangle(cornerRadius: size.id == "circular" ? 36 : lock ? 12 : 24, style: .continuous))
                                .grayscale(lock ? 1 : 0)
                                .modifier(Night(on: lock))
                                .shadow(color: .black.opacity(0.10), radius: 14, y: 6)
                            Text(size.name).font(.caption).foregroundStyle(Theme.inkMuted)
                        }
                    }
                }
                if trees.isEmpty, problem == nil { ProgressView().controlSize(.large).padding(.top, 120) }
            }
            .padding(.vertical, 28).padding(.horizontal, 16).frame(maxWidth: .infinity)
        }
        .background(Theme.sunken)
        .safeAreaInset(edge: .bottom) {
            if !trees.isEmpty { Button("Add to Home Screen", systemImage: "plus.square.on.square") { showsHow = true }.buttonStyle(.glassProminent).tint(Theme.clay).controlSize(.large).padding(.bottom, 8) }
        }
        .sheet(isPresented: $showsHow) { WidgetHowTo().presentationDetents([.medium]) }
        .task(id: code) { await start() }
    }

    private func start() async {
        do {
            let store = store, id = id
            let made = try await WidgetEngine(code: code) { prompt, system in
                guard let store else { throw MobileError.message("No server here.") }
                return try await store.rpc.call("widgets.ask", ["id": .string(id), "prompt": .string(prompt)].merging(system.map { ["system": .string($0)] } ?? [:]) { a, _ in a })["text"].string
            }
            engine = made; problem = nil
            if let store, let copy = try? await store.rpc.call("widgets.sync", ["id": .string(id)]) { kept.state = WidgetShelf.json(copy["state"]); kept.feed = WidgetShelf.json(copy["feed"]) }
            await draw()
            if made.loads { await load() }
        } catch { problem = error.localizedDescription }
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

    private func act(_ name: String, _ argument: JSON, _ size: String) {
        Task {
            guard let engine else { return }
            do {
                let result = try await engine.act(context(size), name, with: argument)
                kept.state = result.state
                if newest, let store { _ = try await store.rpc.call("widgets.sync", ["id": .string(id), "state": .string(result.state.text), "stateAt": .number((Date.now.timeIntervalSince1970 * 1000).rounded())]) }
                await draw()
                if result.reload { await load() }
            } catch { problem = error.localizedDescription }
        }
    }

    /// The lock screen is dark whatever the app is.
    private struct Night: ViewModifier { let on: Bool; func body(content: Content) -> some View { if on { content.environment(\.colorScheme, .dark) } else { content } } }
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
