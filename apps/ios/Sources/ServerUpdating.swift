import Foundation

/// The server told its apps it is restarting into a new version (`server.updating`). For the next minute or so an unreachable
/// server is an update in progress and not a failure, and the app says so calmly.
struct ServerUpdating: Equatable {
    /// How long after the notice a missing server still counts as installing: the restart takes seconds, the download is done already.
    static let window: TimeInterval = 90

    /// The version it installs, when it said so.
    let version: String?

    init(version: String?) { self.version = version }
    /// Nil when the event says that the update is off again.
    init?(_ event: JSON) {
        guard event["installing"].bool else { return nil }
        version = event["version"].stringOrNil
    }

    var words: String { "Atelier is installing an update\(version.map { " (\($0))" } ?? ""). This app reconnects in a moment." }
}
