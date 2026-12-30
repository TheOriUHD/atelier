import SwiftUI
import Observation

// MARK: - Co-op tracks: the parts of the work people in a shared session do side by side, each on a branch of its own. Read-only here.

struct CodeTrack: Identifiable, Equatable, Sendable {
    let id: String, title: String, participant: String, branch: String, status: String
    init(_ json: JSON) {
        id = json["id"].string; title = json["title"].string; participant = json["participantId"].string; branch = json["branch"].string; status = json["status"].string
    }
    /// A status from a newer server says nothing rather than its raw name.
    var statusWord: String? {
        switch status {
        case "working": "Working…"
        case "done": "Ready to merge"
        case "merged": "Merged"
        case "closed": "Closed"
        default: nil
        }
    }
}

/// The tracks of the shared session on screen, read again every few seconds while it is open.
@MainActor @Observable final class CodeTracks {
    static let shared = CodeTracks()
    private(set) var list: [CodeTrack] = []
    private var session: String?

    func follow(_ store: AppStore) async {
        guard let session = CodeSession(store: store).summary, session.mode == "code", session.isShared else { list = []; return }
        if self.session != session.id { list = []; self.session = session.id }
        while !Task.isCancelled {
            // A server without tracks has nothing to show.
            guard let answer = try? await store.rpc.call("coop.tracks", ["sessionId": .string(session.id)]) else { return }
            if Task.isCancelled { return }
            list = answer.array.map(CodeTrack.init)
            try? await Task.sleep(for: .seconds(10))
        }
    }
}

/// The section of the co-op sheet. Nothing while there are no tracks.
struct CodeTracksSection: View {
    let store: AppStore
    var people: [JSON] = []
    @Environment(\.wideWindow) private var wide

    var body: some View {
        let tracks = CodeTracks.shared.list
        if !tracks.isEmpty {
            Section {
                ForEach(tracks) { track in
                    if wide {
                        // An iPad shows this list in a small panel at its button: no place to read a diff.
                        Button {
                            CodePresenter.present(CodePanelFrame(title: track.title.isEmpty ? "Track" : track.title, store: store) { CodeTrackDiffView(store: store, track: track) }, roomy: true)
                        } label: {
                            HStack(spacing: 8) {
                                row(track)
                                Spacer(minLength: 4)
                                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkMuted)
                            }.contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    } else {
                        NavigationLink { CodeTrackDiffView(store: store, track: track) } label: { row(track) }
                    }
                }
            } header: { Text("Tracks") } footer: { Text("Open one to see its changes. Tracks are started, merged and closed on a computer.") }
        }
    }

    private func row(_ track: CodeTrack) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(track.title.isEmpty ? track.branch : track.title).foregroundStyle(Theme.ink).lineLimit(2)
            Text([people.first { $0["id"].string == track.participant }?["name"].string, track.statusWord].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(track.status == "done" ? Theme.clay : Theme.inkMuted)
        }
    }
}

/// What a track changed, file by file.
private struct CodeTrackDiffView: View {
    let store: AppStore
    let track: CodeTrack
    @State private var files: [CodeDiffFile]?
    @State private var truncated = false
    @State private var problem: String?
    @State private var closed: Set<String> = []
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Group {
            if let problem { ScrollView { InlineError(message: problem) { Task { await load() } }.padding(.top, 60) } }
            else if let files {
                if files.isEmpty { EmptyState(title: "No changes yet", symbol: "plusminus", message: "This track hasn't changed any files.").frame(maxHeight: .infinity) }
                else {
                    ScrollView {
                        LazyVStack(spacing: 12) {
                            ForEach(files, id: \.path) { file in
                                CodeDiffCard(file: CodeChanged(path: file.path, status: file.status, staged: nil, diff: file), theme: CodeAppearance.shared.theme(dark: scheme == .dark), rejectable: false, busy: false, expanded: !closed.contains(file.path), toggle: { withAnimation(.snappy) { closed.formSymmetricDifference([file.path]) } }, stage: { _ in }, reject: { _ in })
                            }
                            if truncated { Text("Only the beginning of these changes is shown.").font(.footnote).foregroundStyle(Theme.inkMuted) }
                        }.padding(16)
                    }
                }
            } else { ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .background(Theme.sunken)
        .navigationTitle(track.title.isEmpty ? "Track" : track.title).navigationBarTitleDisplayMode(.inline)
        .task { await CodeAppearance.shared.load(store: store); await load() }
    }

    private func load() async {
        problem = nil
        do {
            let answer = try await codeCall(store, "coop.trackDiff", ["sessionId": .string(store.selected ?? ""), "trackId": .string(track.id)])
            let text = answer["diff"].string
            files = await Task.detached(priority: .userInitiated) { CodeDiff.parse(text) }.value
            truncated = answer["truncated"].bool
        } catch is CancellationError {} catch { problem = error.localizedDescription }
    }
}
