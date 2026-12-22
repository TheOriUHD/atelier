import SwiftUI

/// What the server tells its apps, for a page that wants to hear one kind of news while it is open. The conversation and the
/// lists have their own listeners; this is for the pages of Settings.
extension Notification.Name {
    static let atelierServerEvent = Notification.Name("atelier.serverEvent")
}

@MainActor enum ServerEvents {
    /// The events a page listens for. Everything else (a reply arriving word by word) is left out, so nothing is posted for it.
    static let heard: Set<String> = ["decisions.changed", "developer.request", "account.phonePaired", "providers.changed"]

    final class Payload { let value: JSON; init(_ value: JSON) { self.value = value } }

    static func post(_ method: String, _ value: JSON) {
        guard heard.contains(method) else { return }
        NotificationCenter.default.post(name: .atelierServerEvent, object: Payload(value), userInfo: ["method": method])
    }
}

extension View {
    /// Runs while the view is on screen, for each event of this kind.
    func onServerEvent(_ method: String, perform: @escaping (JSON) -> Void) -> some View {
        onReceive(NotificationCenter.default.publisher(for: .atelierServerEvent)) { note in
            guard note.userInfo?["method"] as? String == method, let payload = note.object as? ServerEvents.Payload else { return }
            perform(payload.value)
        }
    }
}
