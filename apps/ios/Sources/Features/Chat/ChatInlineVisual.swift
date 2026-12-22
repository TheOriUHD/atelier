import SwiftUI

/// An interactive picture or diagram the model drew in its reply: a small page in a sealed frame, as tall as what is in
/// it. It appears while it is being written, and a button in it can put words into the message box; sending stays the
/// person's.
struct ChatInlineVisual: View {
    let step: ToolStep
    let running: Bool
    /// The call's input as far as the model has written it.
    var partialInput: String?
    var say: (String) -> Void = { _ in }
    @State private var full = false
    @State private var height: CGFloat = 240
    @State private var problem: String?
    @State private var attempt = 0
    @State private var exports = 0
    @State private var exported: URL?
    @State private var visible = true
    @State private var filled: (from: String, html: String)?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var calm
    @Environment(\.replyContext) private var context
    @Environment(\.chatServer) private var server

    private var input: JSON { step.call["input"] }
    private func field(_ name: String) -> String { input[name].string.isEmpty ? ChatPartialJSON.field(partialInput, name) ?? "" : input[name].string }
    private var title: String { let title = field("title"); return title.isEmpty ? "Picture" : title }
    private var final: Bool { step.finished && !step.failed }
    private var failed: Bool { step.failed || (!running && !step.finished) }
    private var source: String { ReplyTags.unescape(field("html")) }
    /// Pictures are put in once it is whole; until then their places are blank.
    private var html: String { filled?.from == source ? filled!.html : SandboxImages.references(source).isEmpty ? source : SandboxImages.fill(source, urls: [:]) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if failed || problem != nil {
                HStack(spacing: 12) {
                    Label(problem ?? "The visual was not completed.", systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(4)
                    if !failed { Button("Try again") { reset() }.font(.footnote.weight(.semibold)).tint(Theme.clay) }
                }.padding(.vertical, 6)
            } else if source.isEmpty {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Drawing \(title)").font(.footnote).foregroundStyle(Theme.inkMuted) }.padding(.vertical, 8)
            } else {
                frame(scrolls: false).frame(height: final ? height : max(180, height))
                    .accessibilityElement(children: .contain).accessibilityLabel(field("description").isEmpty ? title : field("description"))
                    .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
                if final {
                    HStack(spacing: 0) {
                        Text(title).font(.caption).foregroundStyle(Theme.inkMuted).lineLimit(1)
                        Spacer(minLength: 8)
                        action("Reset visual", "arrow.counterclockwise") { reset() }
                        action("Share as HTML", "square.and.arrow.up") { exports += 1 }
                        action("Full screen", "arrow.up.left.and.arrow.down.right") { full = true }
                    }
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: height)
        .task(id: "\(final)|\(source.utf8.count)") {
            guard final, !SandboxImages.references(source).isEmpty, let context else { return }
            let wanted = source
            filled = (wanted, await SandboxImages.resolve(wanted, images: context.images, server: server))
        }
        .sheet(item: Binding(get: { exported.map { Exported(url: $0) } }, set: { if $0 == nil { exported = nil } })) { ShareSheet(items: [$0.url]).presentationDetents([.medium, .large]) }
        .fullScreenCover(isPresented: $full) {
            NavigationStack {
                frame(scrolls: true).padding(.horizontal, 16).background(Theme.background).ignoresSafeArea(edges: .bottom).navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { full = false } } }
            }.tint(Theme.clay)
        }
    }

    private struct Exported: Identifiable { let url: URL; var id: URL { url } }

    private func action(_ label: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(.system(size: 13, weight: .medium)).frame(width: 40, height: 36).contentShape(Rectangle()) }.buttonStyle(.plain).foregroundStyle(Theme.inkMuted).accessibilityLabel(label)
    }

    private func frame(scrolls: Bool) -> some View {
        // Drawn again from the start when a finished visual gets its pictures: one that is final never changes.
        WebSandbox(page: .visual(html: html, final: final && (filled?.from == source || SandboxImages.references(source).isEmpty || context == nil), calm: calm), dark: scheme == .dark, scrolls: scrolls, exports: scrolls ? 0 : exports, visible: scrolls || visible) { event in
            switch event {
            case .height(let next) where !scrolls: height = next
            case .failed(let why): if final { problem = why }
            case .ask(let words): full = false; say(words)
            case .export(let html) where !scrolls: exported = ArtifactFiles.shareable(text: html, name: ArtifactFiles.fileName(title: title, type: "html", language: nil))
            default: break
            }
        }
        .id("\(attempt)|\(scrolls)")
    }

    private func reset() { problem = nil; attempt += 1 }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
