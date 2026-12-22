import SwiftUI
import Observation
import PhotosUI
import UniformTypeIdentifiers

// MARK: - The message box of the new Code session page
//
// The session does not exist yet, so this box keeps its own words and files (the chat box's belong to the conversation that is
// open). What it is made of is the chat box's: its chips, camera, photo handling, dictation, `/` menu and `@` list.

/// What is written and attached for a session that has not started.
@MainActor @Observable final class CodeStartDraft {
    var text = ""
    var attachments: [JSON] = []
    private(set) var uploading: [ChatUpload] = []
    /// How many files did not make it, so a message that waited for them stays in the box.
    private(set) var failures = 0
    @ObservationIgnored private var base = ""

    var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments.isEmpty }

    func clear() { text = ""; attachments = [] }

    func add(_ original: Data, name originalName: String, mime originalMime: String, store: AppStore) async {
        var data = original, name = originalName, mime = originalMime
        if mime.hasPrefix("image/"), let prepared = ChatPhotoFile.prepare(original), prepared.data.count < original.count {
            data = prepared.data
            mime = prepared.mime
            name = (originalName as NSString).deletingPathExtension + (mime == "image/png" ? ".png" : ".jpg")
        }
        let preview = mime.hasPrefix("image/") ? UIImage(data: data).flatMap { $0.preparingThumbnail(of: CGSize(width: 720, height: 720)) ?? $0 } : nil
        let thumbnail = preview.flatMap { $0.preparingThumbnail(of: CGSize(width: 160, height: 160)) ?? $0 }
        let item = ChatUpload(name: name, thumbnail: thumbnail, bytes: data.count)
        withAnimation(.smooth(duration: 0.25)) { uploading.append(item) }
        do {
            let file = try await store.uploadFile(data, name: name, mime: mime)
            if let thumbnail { ChatHub.of(store).thumbnails[file["blob"].string] = thumbnail }
            if let preview { ChatBlobs.shared.setPreview(preview, sha: file["blob"].string) }
            attachments.append(file)
        } catch is CancellationError {} catch {
            failures += 1
            store.error = ChatError.text(error)
        }
        uploading.removeAll { $0.id == item.id }
    }

    func add(_ url: URL, store: AppStore) async {
        do {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let data = try Data(contentsOf: url)
            await add(data, name: url.lastPathComponent, mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream", store: store)
        } catch { store.error = ChatError.text(error) }
    }

    func add(_ items: [PhotosPickerItem], store: AppStore) {
        for item in items {
            Task {
                do {
                    guard let file = try await ChatPhotoFile.load(item) else { store.error = "That photo's format isn't supported."; return }
                    await add(file.data, name: file.name, mime: file.mime, store: store)
                } catch is CancellationError {} catch { store.error = ChatError.text(error) }
            }
        }
    }

    /// Dictation: the words heard follow what was there.
    func beginDictation() { base = text }
    func heard(_ words: String) { text = ChatComposer.join(base, words) }
    func dropDictation() { text = base }
}

struct CodeStartBox<Chips: View>: View {
    let store: AppStore
    @Bindable var draft: CodeStartDraft
    /// The folder chosen for the session; `@` lists its files and `/` its skills. Nil with no folder.
    let folder: String?
    let ready: Bool
    let busy: Bool
    @Binding var focused: Bool
    let options: () -> Void
    let start: () -> Void
    @ViewBuilder var chips: Chips

    @FocusState private var typing: Bool
    @State private var dictation = Dictation()
    @State private var folderSlash: [JSON]?
    @State private var files = false
    @State private var camera = false
    @State private var photoPicker = false
    @State private var photos: [PhotosPickerItem] = []
    /// Start was tapped while files were on their way: it goes by itself when they are there.
    @State private var waiting = false
    @State private var failuresAtTap = 0
    @Environment(\.scenePhase) private var phase

    private var hub: ChatHub { ChatHub.of(store) }
    private var commands: [ChatSlashCommand] { CodeStart.commands(hub: hub, folder: folderSlash) }
    private var matches: [ChatSlashCommand] { ChatSlash.menuQuery(draft.text).map { ChatSlash.filter(commands, query: $0) } ?? [] }
    private var mention: String? { folder == nil ? nil : ChatSlash.mention(in: draft.text) }
    private var skills: [ChatSlashCommand] { commands.filter { $0.kind == .skill } }

    var body: some View {
        VStack(spacing: 8) {
            if !matches.isEmpty { ChatSlashMenu(commands: matches, shrinks: true, pick: pick).transition(.move(edge: .bottom).combined(with: .opacity)) }
            if let mention { FileMentionList(store: store, query: mention, folder: folder) { draft.text = ChatSlash.replacingMention(in: draft.text, with: $0) } }
            box
        }
        .animation(.snappy, value: matches.count)
        .environment(\.chatServer, store.address)
        .task(id: folder) {
            folderSlash = nil
            // With no folder: the person's own skills and commands, as on the computer.
            folderSlash = (try? await store.rpc.call("slash.list", folder.map { ["workspaceId": .string($0)] } ?? [:]))?.array
        }
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 4) {
            attachmentRow
            TextField(dictation.active ? "Listening…" : "Describe a task or ask a question…", text: $draft.text, axis: .vertical)
                .onAppear { if draft.text.isEmpty { draft.text = store.text(ofDraft: "new:code") } }
                .onChange(of: draft.text) { _, text in store.saveDraft(text, key: "new:code") }
                .onReceive(NotificationCenter.default.publisher(for: .atelierDraftChanged)) { if $0.object as? String == "new:code", !dictation.active { draft.text = store.text(ofDraft: "new:code") } }
                .lineLimit(1...8).focused($typing).font(.body)
                .allowsHitTesting(!dictation.active)
                .onKeyPress(.return, phases: .down) { press in
                    if press.modifiers.contains(.shift) || press.modifiers.contains(.option) { return .ignored }
                    go()
                    return .handled
                }
                .padding(.horizontal, 18).padding(.top, 14).padding(.bottom, 4)
                .accessibilityLabel("What the session should do")
            if dictation.active { voiceControls.transition(.opacity) } else { controls.transition(.opacity) }
        }
        .animation(.snappy(duration: 0.2), value: dictation.active)
        .raisedBox()
        .fullScreenCover(isPresented: $camera) { CameraView { data in Task { await draft.add(data, name: "Camera.jpg", mime: "image/jpeg", store: store) } } }
        .fileImporter(isPresented: $files, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): for url in urls { Task { await draft.add(url, store: store) } }
            case .failure(let error): store.error = error.localizedDescription
            }
        }
        .photosPicker(isPresented: $photoPicker, selection: $photos, maxSelectionCount: 20, matching: .images)
        .onChange(of: photos) { _, items in if !items.isEmpty { photos = []; draft.add(items, store: store) } }
        .dropDestination(for: URL.self) { urls, _ in
            for url in urls { Task { await draft.add(url, store: store) } }
            return !urls.isEmpty
        }
        .onChange(of: focused) { _, value in if typing != value { typing = value } }
        .onChange(of: typing) { _, value in if focused != value { focused = value } }
        .onChange(of: phase) { _, value in if value == .background { keepDictation() } }
        .onChange(of: dictation.heard) { _, words in if dictation.active { draft.heard(words) } }
        .onChange(of: draft.uploading.isEmpty) { _, none in
            guard none, waiting else { return }
            waiting = false
            if draft.failures == failuresAtTap { start() }
        }
        .onAppear {
            typing = focused
            dictation.onEnded = { words, message in draft.heard(words); store.error = message }
        }
        .onDisappear { keepDictation() }
    }

    @ViewBuilder private var attachmentRow: some View {
        if !draft.attachments.isEmpty || !draft.uploading.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(draft.attachments.enumerated()), id: \.offset) { index, attachment in
                        AttachmentChip(attachment: attachment, thumbnail: hub.thumbnails[attachment["blob"].string]) { draft.attachments.remove(at: index) }
                    }
                    ForEach(draft.uploading) { UploadingChip(upload: $0).transition(.opacity.combined(with: .scale(scale: 0.9))) }
                }.padding(.horizontal, 14).padding(.top, 12)
            }
        }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            Menu {
                if UIImagePickerController.isSourceTypeAvailable(.camera) { Button("Camera", systemImage: "camera") { camera = true } }
                Button("Photos", systemImage: "photo.on.rectangle") { photoPicker = true }
                Button("Add files", systemImage: "doc.badge.arrow.up") { files = true }
                if !skills.isEmpty { Menu("Skills", systemImage: "text.book.closed") { ForEach(skills) { skill in Button(skill.name) { pick(skill) } } } }
                Divider()
                Button("Session options…", systemImage: "slider.horizontal.3") { options() }
            } label: {
                Image(systemName: "plus").font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.inkSecondary).frame(width: 36, height: 36).background(Theme.fill, in: Circle())
            }.menuStyle(.button).buttonStyle(.plain).accessibilityLabel("Add files and more")
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { chips } }.scrollBounceBehavior(.basedOnSize)
            Spacer(minLength: 0)
            if hub.dictationOn {
                Button { startDictation() } label: { round("mic") }.buttonStyle(.plain).disabled(dictation.phase == .starting).accessibilityLabel("Dictate")
            }
            Button { go() } label: {
                ZStack {
                    Circle().fill(waiting ? Theme.fillStrong : Theme.clay.opacity(ready ? 1 : 0.35))
                    if waiting { ProgressView().tint(Theme.inkSecondary) } else if busy { ProgressView().tint(.white) } else { Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(.white) }
                }.frame(width: 36, height: 36)
            }.buttonStyle(.plain).disabled(!ready && !waiting).accessibilityLabel(waiting ? "Starts when the upload is done. Tap to cancel" : "Start session")
        }.padding(.horizontal, 10).padding(.bottom, 10).padding(.top, 2)
    }

    private func round(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.inkSecondary).frame(width: 36, height: 36).background(Theme.fill, in: Circle())
    }

    private var voiceControls: some View {
        let finishing = dictation.phase == .finishing
        return HStack(spacing: 10) {
            Button { cancelDictation() } label: { round("xmark") }.buttonStyle(.plain).disabled(finishing).accessibilityLabel("Cancel dictation")
            VoiceWave(track: dictation.track, moving: !finishing).frame(height: 36).frame(maxWidth: .infinity)
            Button { finishDictation() } label: {
                if finishing { ProgressView().frame(width: 36, height: 36).background(Theme.fill, in: Circle()) } else { round("stop.fill") }
            }.buttonStyle(.plain).disabled(finishing).accessibilityLabel("Stop dictation and keep the words")
        }.padding(.horizontal, 10).padding(.bottom, 10).padding(.top, 2)
    }

    private func go() {
        if waiting { waiting = false; return }
        guard ready else { return }
        if !draft.uploading.isEmpty { failuresAtTap = draft.failures; waiting = true; return }
        typing = false
        start()
    }

    private func pick(_ command: ChatSlashCommand) {
        draft.text = command.kind == .prompt ? command.text : "/\(command.name) "
        typing = true
    }

    private func startDictation() {
        typing = false
        draft.beginDictation()
        Task { do { try await dictation.start(rpc: store.rpc, hub: hub, language: hub.prefs["dictation"]["language"].stringOrNil ?? "auto") } catch is CancellationError {} catch { store.error = ChatError.text(error) } }
    }
    private func cancelDictation() {
        guard dictation.active else { return }
        dictation.cancel()
        draft.dropDictation()
    }
    /// The app went away while someone was speaking: what was heard so far stays.
    private func keepDictation() {
        guard dictation.active else { return }
        let words = dictation.heard
        dictation.cancel()
        draft.heard(words)
    }
    private func finishDictation() {
        Task { do { draft.heard(try await dictation.finish()) } catch is CancellationError {} catch { store.error = ChatError.text(error) } }
    }
}

/// Starting a session with its first message.
@MainActor enum CodeStart {
    /// What `/` offers before there is a session: the goal, saved prompts, and the folder's skills and commands.
    static func commands(hub: ChatHub, folder: [JSON]?) -> [ChatSlashCommand] {
        [CodeGoal.command] + ChatSend.commands(session: nil, mode: "code", hub: hub, folder: folder).filter { $0.kind != .builtIn && $0.name != CodeGoal.command.name }
    }

    /// Opens the new session and sends what was written. What could not be sent stays in the session's own box, with the reason.
    static func send(_ text: String, attachments: [JSON], session id: String, store: AppStore) async throws {
        try await store.open(id)
        store.attachments = attachments
        store.draft = text
        do {
            if let command = ChatSlash.parse(text), command.name == CodeGoal.command.name, case .set(let goal) = CodeGoal.parse(command.args) {
                try await CodeGoal.save(goal, session: id, store: store)
                store.draft = goal
            }
            try await store.send()
        } catch is CancellationError {} catch { store.error = ChatError.text(error) }
    }
}
