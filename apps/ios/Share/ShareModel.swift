import Observation
import UIKit
import UniformTypeIdentifiers
#if ATELIER_TESTS
@testable import Atelier
#endif

struct ShareItem: Identifiable {
    let id = UUID()
    var name: String
    var link: URL?
    /// A file waits on disk: an extension has little memory.
    var file: URL?
    var mime = ""
    var preview: UIImage?
    /// As the message carries it, once the server has it.
    var part: JSON?
}

@MainActor @Observable final class ShareModel {
    /// The system ends an extension that uses much memory, and a file crosses in one piece.
    static let fileLimit = 16 * 1024 * 1024
    var text = ""
    var items: [ShareItem] = []
    var problem: String?
    private(set) var isLoading = true
    private(set) var isSending = false
    let rpc = Connection()
    private let sign = CredentialStore.current()
    /// Kept over a second try, so nothing arrives twice.
    @ObservationIgnored private var session: String?
    @ObservationIgnored private var mutation = UUID().uuidString

    var signedIn: Bool { sign != nil }
    var canSend: Bool { signedIn && !isLoading && (!items.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }

    init() { if !signedIn { problem = "Open Atelier and sign in first." } }

    // MARK: what was shared

    func load(_ providers: [NSItemProvider]) async {
        for provider in providers.prefix(10) {
            do { try await add(provider) } catch { problem = (error as? MobileError)?.errorDescription ?? "“\(provider.suggestedName ?? "One of these")” can't be read." }
        }
        isLoading = false
    }

    private func add(_ provider: NSItemProvider) async throws {
        let types = provider.registeredContentTypes
        if types.contains(where: { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }), let url = try await provider.object(URL.self), !url.isFileURL {
            items.append(ShareItem(name: url.absoluteString, link: url))
        } else if let type = types.first(where: { $0.conforms(to: .image) }) ?? types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .plainText) && !$0.conforms(to: .url) }) {
            try add(try await provider.file(type), type: type, name: provider.suggestedName)
        } else if types.contains(where: { $0.conforms(to: .fileURL) }), let url = try await provider.object(URL.self) {
            try add(url, type: UTType(filenameExtension: url.pathExtension) ?? .data, name: url.lastPathComponent)
        } else if types.contains(where: { $0.conforms(to: .plainText) }), let shared = try await provider.object(String.self) {
            // A link some apps share as words is just that.
            text = text.isEmpty ? shared : text + "\n\n" + shared
        } else { throw MobileError.message("Atelier can't take this kind of thing.") }
    }

    func add(_ url: URL, type: UTType, name: String?) throws {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        let ending = type.preferredFilenameExtension ?? url.pathExtension
        let shown = name ?? url.lastPathComponent
        let full = (shown as NSString).pathExtension.isEmpty && !ending.isEmpty ? "\(shown).\(ending)" : shown
        if type.conforms(to: .image), let picture = ChatPhotoFile.prepare(contentsOf: url) {
            let copy = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
            try picture.data.write(to: copy)
            let ending = picture.mime == "image/png" ? "png" : picture.mime == "image/gif" ? "gif" : "jpg"
            items.append(ShareItem(name: (full as NSString).deletingPathExtension + ".\(ending)", file: copy, mime: picture.mime, preview: ChatPhotoFile.thumbnail(picture.data, side: 132)))
            return
        }
        guard size <= Self.fileLimit else { throw MobileError.message("“\(full)” is too big to share this way. Attach it in the app instead.") }
        items.append(ShareItem(name: full, file: url, mime: type.preferredMIMEType ?? "application/octet-stream"))
    }

    // MARK: sending

    func send() async -> Bool {
        guard let sign, canSend else { return false }
        isSending = true; problem = nil
        defer { isSending = false; rpc.close() }
        do {
            rpc.connect(try serverURL(sign.server), token: sign.token)
            for index in items.indices { try await upload(index) }
            if session == nil {
                var chat: [String: JSON] = ["mode": "chat"]
                if let model = await preferredModel() { chat["model"] = .string(model) }
                session = try await rpc.call("sessions.create", chat)["id"].string
            }
            _ = try await rpc.call("chat.send", ["sessionId": .string(session ?? ""), "parts": .array(parts), "clientMutationId": .string(mutation)])
            return true
        } catch {
            problem = (error as? MobileError).map { $0.errorDescription ?? "" } ?? "Your server can't be reached. Try again when it is."
            return false
        }
    }

    /// The person's default model, while it can answer; without one the server takes its own.
    private func preferredModel() async -> String? {
        guard let ref = try? await rpc.call("prefs.get")["models"]["chat"].stringOrNil, let models = try? await rpc.call("models.list").array else { return nil }
        return models.contains { $0["ref"].string == ref && !$0["hidden"].bool && $0["available"] != .bool(false) } ? ref : nil
    }

    var parts: [JSON] {
        let words = ([text.trimmingCharacters(in: .whitespacesAndNewlines)] + items.compactMap { $0.link?.absoluteString }).filter { !$0.isEmpty }.joined(separator: "\n\n")
        return items.compactMap(\.part) + (words.isEmpty ? [] : [.text(words)])
    }

    private func upload(_ index: Int) async throws {
        let item = items[index]
        guard item.part == nil, let file = item.file else { return }
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        let made = try await rpc.call("files.upload", ["name": .string(item.name), "mime": .string(item.mime), "dataBase64": .string(data.base64EncodedString())], timeout: 120)
        items[index].part = .object(["type": item.mime.hasPrefix("image/") ? "image" : "document", "blob": made["blob"], "mime": .string(item.mime), "name": .string(item.name)])
    }
}

@MainActor private extension NSItemProvider {
    func object<T: _ObjectiveCBridgeable & Sendable>(_ type: T.Type) async throws -> T? where T._ObjectiveCType: NSItemProviderReading {
        try await withCheckedThrowingContinuation { next in
            _ = loadObject(ofClass: type) { value, error in if let error { next.resume(throwing: error) } else { next.resume(returning: value) } }
        }
    }
    /// A copy of the file: the system takes its own back when the closure ends.
    func file(_ type: UTType) async throws -> URL {
        try await withCheckedThrowingContinuation { next in
            _ = loadFileRepresentation(for: type) { url, _, error in
                guard let url else { return next.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
                let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
                let copy = folder.appending(path: url.lastPathComponent)
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try FileManager.default.copyItem(at: url, to: copy)
                    next.resume(returning: copy)
                } catch { next.resume(throwing: error) }
            }
        }
    }
}
