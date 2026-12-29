import SwiftUI
import QuickLook

// The parts of a reply that are not words: pictures it shows, a text to send, and the files it hands over.

// MARK: - Pictures

/// Pictures a reply shows, side by side when they stand together; each opens full screen, with the others beside it. One
/// that names no picture of this conversation is left out, and one from the web is a link: nothing loads by itself.
struct ReplyPictures: View {
    let pictures: [MarkdownBlock.Picture]
    @State private var viewing: Start?
    @State private var single: Single?
    @Environment(\.replyContext) private var context

    private struct Start: Identifiable { let index: Int; var id: Int { index } }
    private struct Single: Identifiable { let id = UUID(); let title: String; let image: UIImage }
    private enum Shown: Hashable { case blob(blob: String, mime: String), data(String) }

    var body: some View {
        let shown = pictures.compactMap { picture in find(picture.source).map { (picture.alt, $0) } }
        let links = pictures.filter { $0.source.lowercased().hasPrefix("http") }
        let blobs = shown.compactMap { alt, item -> JSON? in if case .blob(let blob, let mime) = item { .obj(["blob": .string(blob), "mime": .string(mime), "id": .string(ReplyImages.id(blob: blob)), "prompt": .string(alt)]) } else { nil } }
        if !shown.isEmpty || !links.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if shown.count == 1, let (alt, item) = shown.first {
                    button(alt, item, blobs: blobs) { picture(item, height: 340, fill: false) }
                } else if shown.count > 1 {
                    let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: min(shown.count, 3))
                    LazyVGrid(columns: columns, spacing: 4) {
                        ForEach(Array(shown.enumerated()), id: \.offset) { _, entry in
                            button(entry.0, entry.1, blobs: blobs) {
                                Color.clear.frame(height: shown.count == 2 ? 200 : 130).overlay { picture(entry.1, height: 220, fill: true) }.clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)).contentShape(Rectangle())
                            }
                        }
                    }
                }
                ForEach(Array(links.enumerated()), id: \.offset) { _, link in
                    if let url = URL(string: link.source) { Link(destination: url) { Label(link.alt.isEmpty ? "Picture on \(url.host() ?? "the web")" : link.alt, systemImage: "photo").font(.subheadline).frame(minHeight: 32) }.foregroundStyle(ReplyColors.linkColor) }
                }
            }
            .fullScreenCover(item: $viewing) { MediaViewer(items: blobs, start: $0.index) }
            .fullScreenCover(item: $single) { ReplyPictureScreen(title: $0.title, image: $0.image, dark: true) }
        }
    }

    private func find(_ source: String) -> Shown? {
        if source.hasPrefix("data:image/") { return .data(source) }
        guard !source.lowercased().hasPrefix("http"), let picture = context?.images.find(source) else { return nil }
        return .blob(blob: picture["blob"].string, mime: picture["mime"].string)
    }

    @ViewBuilder private func picture(_ item: Shown, height: CGFloat, fill: Bool) -> some View {
        switch item {
        case .blob(let blob, let mime): BlobImage(blob: blob, mime: mime, maxHeight: height, maxWidth: 640, corner: fill ? 0 : 12, fill: fill)
        case .data(let source):
            if let image = Self.decode(source) {
                if fill { Image(uiImage: image).resizable().scaledToFill() }
                else { let size = BlobImage.fitted(image.size, in: CGSize(width: 640, height: height)); Image(uiImage: image).resizable().aspectRatio(contentMode: .fit).frame(maxWidth: size.width, maxHeight: size.height).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)) }
            }
        }
    }

    private func button<Content: View>(_ alt: String, _ item: Shown, blobs: [JSON], @ViewBuilder _ content: () -> Content) -> some View {
        Button {
            switch item {
            case .blob(let blob, _): viewing = Start(index: blobs.firstIndex { $0["blob"].string == blob } ?? 0)
            case .data(let source): if let image = Self.decode(source) { single = Single(title: alt.isEmpty ? "Picture" : alt, image: image) }
            }
        } label: { content() }
            .buttonStyle(.plain).accessibilityLabel(alt.isEmpty ? "Picture" : alt).accessibilityHint("Opens it full screen")
            // Its own menu, not the reply's: a right click on a picture is about the picture.
            .contextMenu {
                switch item {
                case .blob(let blob, let mime):
                    let picture = JSON.obj(["blob": .string(blob), "mime": .string(mime), "id": .string(ReplyImages.id(blob: blob))])
                    ShareFileButton(blob: blob, mime: mime, name: MediaNaming.fileName(picture))
                    SavePhotoButton(item: picture)
                case .data(let source):
                    if let image = Self.decode(source) { ShareLink(item: Image(uiImage: image), preview: SharePreview(alt.isEmpty ? "Picture" : alt, image: Image(uiImage: image))) { Label("Share", systemImage: "square.and.arrow.up") } }
                }
            }
    }

    private static func decode(_ source: String) -> UIImage? {
        guard source.count < 8_000_000, let comma = source.firstIndex(of: ","), source[..<comma].hasSuffix(";base64") else { return nil }
        return Data(base64Encoded: String(source[source.index(after: comma)...])).flatMap(UIImage.init(data:))
    }
}

// MARK: - A text to send

/// A `draft` fence: a message, an email or a caption the person will send themselves, as what it is and ready to copy.
struct ReplyDraft: View {
    let text: String
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text).font(.body).foregroundStyle(Theme.ink).lineSpacing(3).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.top, 14)
                .environment(\.layoutDirection, MarkdownInline.isRightToLeft(text) ? .rightToLeft : .leftToRight)
            HStack(spacing: 0) {
                Spacer()
                ShareLink(item: text) { Image(systemName: "square.and.arrow.up").font(.subheadline.weight(.medium)).frame(width: 44, height: 40).contentShape(Rectangle()) }.pointer(.rect(cornerRadius: 10)).called("Share")
                Button {
                    UIPasteboard.general.string = text
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.6)); copied = false }
                } label: { Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc").font(.subheadline.weight(.medium)).padding(.horizontal, 10).frame(height: 40).contentShape(Rectangle()) }
            }
            .buttonStyle(.plain).foregroundStyle(copied ? Theme.success : Theme.inkSecondary).padding(.trailing, 6).padding(.bottom, 4)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
    }
}

// MARK: - Files

/// The files a finished reply hands over, in a chat that has a folder: a card each, which opens the file.
struct ReplyFileCards: View {
    let store: AppStore
    let messageIDs: [String]
    /// The conversation as the page shows it.
    let messages: [JSON]

    var body: some View {
        if store.head.session["mode"].string != "code", let workspace = ReplySurface.workspace(store) {
            let files = files(in: workspace)
            if !files.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(files.suffix(12)) { file in ReplyFileCard(store: store, workspace: workspace, file: file) }
                }
                #if DEBUG
                .task { if let path = Launch.value("--file") { try? await Task.sleep(for: .seconds(1)); ReplyFiles.open(path, store: store, workspace: workspace) } }
                #endif
            }
        }
    }

    private func files(in workspace: CodeWorkspace) -> [ReplyFile] {
        let all = messages, own = Set(messageIDs)
        // A tool's answer is a message of its own, which the turn doesn't count among its messages.
        return ReplyPaths.files(of: all.filter { own.contains($0["id"].string) }, results: all.filter { $0["role"].string == "tool" }, root: workspace.root)
    }
}

private struct ReplyFileCard: View {
    let store: AppStore
    let workspace: CodeWorkspace
    let file: ReplyFile
    @State private var card = SharePlace()

    private var place: String {
        if workspace.scratch { return file.folder.isEmpty ? "" : "in \(file.folder)" }
        return "in \(workspace.name)\(file.folder.isEmpty ? "" : "/\(file.folder)")"
    }

    var body: some View {
        Button { ReplyFiles.open(file.path, store: store, workspace: workspace) } label: {
            HStack(spacing: 14) {
                Image(systemName: CodePath.symbol(file.name)).font(.system(size: 19, weight: .light)).foregroundStyle(Theme.inkSecondary)
                    .frame(width: 44, height: 44).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(file.name).font(.system(.body, weight: .medium)).foregroundStyle(Theme.ink).lineLimit(1).truncationMode(.middle)
                    Text(place.isEmpty ? AttachmentView.kind(name: file.name, mime: "") : place).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1).truncationMode(.middle)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted)
            }
            .padding(12).card(radius: 18).contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointer(.rect(cornerRadius: 18)).notes(card)
        .contextMenu {
            Button("Share a copy…", systemImage: "square.and.arrow.up") { ReplyFiles.share(file.path, store: store, workspace: workspace, at: card.rect) }
            Button("Copy path", systemImage: "link") { Notices.copy(workspace.root + "/" + file.path) }
        }
        .accessibilityLabel("\(file.name) \(place)").accessibilityHint("Opens the file")
    }
}

/// Opening a file of the conversation's folder: text and code in the app's own viewer, everything else in Quick Look,
/// which knows pictures, PDFs and office documents.
@MainActor enum ReplyFiles {
    static func open(_ path: String, store: AppStore, workspace: CodeWorkspace) {
        CodePresenter.present(ReplyFileSheet(store: store, workspace: workspace, path: path))
    }

    static func share(_ path: String, store: AppStore, workspace: CodeWorkspace, at place: CGRect? = nil) {
        Task {
            do {
                Notices.share(try await copy(path, store: store, workspace: workspace), at: place)
            } catch is CancellationError { return } catch { store.error = error.localizedDescription }
        }
    }

    /// A copy on the phone, under the file's own name. The server sends files of up to 16 MB.
    static func copy(_ path: String, store: AppStore, workspace: CodeWorkspace) async throws -> URL {
        let answer = try await codeCall(store, "workspaces.fileBytes", ["workspaceId": .string(workspace.id), "path": .string(path)])
        guard let data = Data(base64Encoded: answer["dataBase64"].string) else { throw MobileError.message("The server sent something this app can’t read.") }
        let folder = FileManager.default.temporaryDirectory.appending(path: "atelier-files/\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appending(path: CodePath.name(path))
        try data.write(to: url, options: .atomic)
        return url
    }
}

private struct ReplyFileSheet: View {
    let store: AppStore
    let workspace: CodeWorkspace
    let path: String
    @State private var text: String?
    @State private var url: URL?
    @State private var problem: String?
    @State private var source = false
    @Environment(\.dismiss) private var dismiss

    private var kind: ReplyPaths.Kind { ReplyPaths.kind(path) }

    var body: some View {
        NavigationStack {
            Group {
                if kind == .text || source { CodeFileViewer(store: store, workspace: workspace, path: path) }
                else if let problem { ScrollView { InlineError(message: problem) { Task { await load() } }.padding(.top, 60) } }
                else if let text { ScrollView { MarkdownView(text: text).padding(20).frame(maxWidth: Theme.readingWidth).frame(maxWidth: .infinity) } }
                else if let url { ReplyQuickLook(url: url).ignoresSafeArea(edges: .bottom) }
                else { ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity) }
            }
            .background(Theme.background)
            .navigationTitle(CodePath.name(path)).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if kind == .markdown { ToolbarItem(placement: .topBarTrailing) { Button(source ? "Preview" : "Source") { source.toggle() } } }
                if kind != .text, !source { ToolbarItem(placement: .topBarTrailing) { Button { ReplyFiles.share(path, store: store, workspace: workspace) } label: { Image(systemName: "square.and.arrow.up") }.called("Share a copy") } }
            }
        }
        .codeToast(store)
        .task { if kind != .text { await load() } }
    }

    private func load() async {
        problem = nil
        do {
            if kind == .markdown {
                let file = try await codeCall(store, "workspaces.readFile", ["workspaceId": .string(workspace.id), "path": .string(path)])
                guard let content = file["content"].stringOrNil else { throw MobileError.message("This file is not text.") }
                text = content
            } else { url = try await ReplyFiles.copy(path, store: store, workspace: workspace) }
        } catch is CancellationError { return } catch { problem = error.localizedDescription }
    }
}

private struct ReplyQuickLook: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }
    func updateUIViewController(_ controller: QLPreviewController, context: Context) {}
    func makeCoordinator() -> Source { Source(url: url) }
    final class Source: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { url as NSURL }
    }
}
