import SwiftUI
import Observation

/// How much of the work a Code session's transcript shows: the tool calls folded away, the model's thinking opened too, or
/// every call opened with its details.
enum TranscriptDetail: String, CaseIterable, Identifiable, Sendable {
    case normal, thinking, verbose
    var id: String { rawValue }
    var title: String {
        switch self {
        case .normal: "Normal"
        case .thinking: "Thinking"
        case .verbose: "Verbose"
        }
    }
    var symbol: String {
        switch self {
        case .normal: "text.alignleft"
        case .thinking: "brain"
        case .verbose: "list.bullet.indent"
        }
    }
    /// The model's thinking starts open.
    var opensThinking: Bool { self != .normal }
    /// The tool calls start open, each with its details.
    var opensTools: Bool { self == .verbose }

    /// The session's own pick, else the person's default (Settings › Code), else Normal. A name from a newer server is Normal.
    static func resolve(picked: TranscriptDetail?, preference: String?, isCode: Bool) -> TranscriptDetail {
        guard isCode else { return .normal }
        return picked ?? preference.flatMap(TranscriptDetail.init(rawValue:)) ?? .normal
    }
}

private struct TranscriptDetailKey: EnvironmentKey { static let defaultValue = TranscriptDetail.normal }
extension EnvironmentValues {
    /// What the transcript on screen shows. Chats are always `.normal`.
    var transcriptDetail: TranscriptDetail {
        get { self[TranscriptDetailKey.self] }
        set { self[TranscriptDetailKey.self] = newValue }
    }
}

/// The view picked for single sessions. As on the computer it lasts while the app is open; the default is the lasting choice.
@MainActor @Observable final class TranscriptDetailPicks {
    static let shared = TranscriptDetailPicks()
    private var picks: [String: TranscriptDetail] = [:]
    func pick(_ detail: TranscriptDetail, for session: String) { picks[session] = detail }
    func picked(for session: String?) -> TranscriptDetail? { session.flatMap { picks[$0] } }

    func detail(_ store: AppStore) -> TranscriptDetail {
        #if DEBUG
        // `--transcript verbose`: a view to look at.
        if let asked = Launch.value("--transcript").flatMap(TranscriptDetail.init(rawValue:)) { return asked }
        #endif
        return TranscriptDetail.resolve(picked: picked(for: store.selected), preference: ChatHub.of(store).prefs["code"]["transcriptView"].stringOrNil, isCode: CodeSession(store: store).isCode)
    }
}

/// Puts the open session's view into the environment (`\.transcriptDetail`).
struct TranscriptDetailScope: ViewModifier {
    let store: AppStore
    func body(content: Content) -> some View { content.environment(\.transcriptDetail, TranscriptDetailPicks.shared.detail(store)) }
}

/// The per-session switch, for the "…" menu.
struct TranscriptDetailMenu: View {
    let store: AppStore
    var body: some View {
        let current = TranscriptDetailPicks.shared.detail(store)
        Picker(selection: Binding(get: { current }, set: { if let id = store.selected { TranscriptDetailPicks.shared.pick($0, for: id) } })) {
            ForEach(TranscriptDetail.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
        } label: { Label("Transcript view: \(current.title)", systemImage: "text.alignleft") }
        .pickerStyle(.menu)
    }
}
