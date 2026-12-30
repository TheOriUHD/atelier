import SwiftUI
import UniformTypeIdentifiers

/// Files, pictures and web links that are dragged or pasted in from another app.
@MainActor enum DroppedFiles {
    /// The file's contents, its name and its MIME type.
    typealias Take = @MainActor (Data, String, String) async -> Void

    /// Starts reading what can be used of it, and says whether there was any.
    @discardableResult
    static func take(_ providers: [NSItemProvider], files: @escaping Take, link: (@MainActor (String) -> Void)? = nil) -> Bool {
        var some = false
        for provider in providers {
            let types = provider.registeredContentTypes
            // A picture dragged from a web page brings its address along: the picture is meant.
            if let picture = types.first(where: { $0.conforms(to: .image) }) {
                read(provider, as: picture, files); some = true
            } else if types.contains(where: { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }) {
                guard let link else { continue }
                address(provider, link); some = true
            } else if let file = types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .url) }) {
                // Words without a name are a selection (or a row of a card in the chat), not a file.
                if provider.suggestedName == nil, types.contains(where: { $0.conforms(to: .text) }) { continue }
                read(provider, as: file, files); some = true
            }
        }
        return some
    }

    private static func read(_ provider: NSItemProvider, as type: UTType, _ files: @escaping Take) {
        let given = provider.suggestedName
        // The system calls back on a thread of its own, and takes its copy away right after: it is read there.
        _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { @Sendable url, error in
            let file = url.flatMap { contents(of: $0, type: type, given: given) }
            let why = error?.localizedDescription
            Task { @MainActor in
                if let file { await files(file.data, file.name, file.mime) } else { Notices.fail(why ?? "That file couldn't be read.") }
            }
        }
    }

    private static func address(_ provider: NSItemProvider, _ link: @escaping @MainActor (String) -> Void) {
        _ = provider.loadDataRepresentation(forTypeIdentifier: UTType.url.identifier) { @Sendable data, _ in
            guard let address = data.flatMap({ URL(dataRepresentation: $0, relativeTo: nil) })?.absoluteString else { return }
            Task { @MainActor in link(address) }
        }
    }

    nonisolated private static func contents(of url: URL, type: UTType, given: String?) -> (data: Data, name: String, mime: String)? {
        let name = given ?? url.lastPathComponent
        // The models can't read an iPhone's own kind of picture.
        if type.conforms(to: .image), let picture = ChatPhotoFile.prepare(contentsOf: url) {
            let ending = (picture.name as NSString).pathExtension
            let stem = (name as NSString).deletingPathExtension
            return (picture.data, (stem.isEmpty ? "Picture" : stem) + "." + ending, picture.mime)
        }
        guard let data = try? Data(contentsOf: url) else { return nil }
        let ending = url.pathExtension.isEmpty ? type.preferredFilenameExtension ?? "" : url.pathExtension
        let named = (name as NSString).pathExtension.isEmpty && !ending.isEmpty ? name + "." + ending : name
        let mime = UTType(filenameExtension: (named as NSString).pathExtension)?.preferredMIMEType ?? type.preferredMIMEType ?? "application/octet-stream"
        return (data, named, mime)
    }
}

extension View {
    /// Files and pictures can be dropped anywhere on this. A web link goes to `link`, and isn't taken without one.
    func acceptsDroppedFiles(_ take: @escaping DroppedFiles.Take, link: (@MainActor (String) -> Void)? = nil, on: Bool = true) -> some View {
        onDrop(of: [.item, .url], isTargeted: nil) { providers in on && DroppedFiles.take(providers, files: take, link: link) }
    }
}
