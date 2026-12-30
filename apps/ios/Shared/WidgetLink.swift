import CryptoKit
import Foundation

/// The iPhone's and iPad's way to the server: a connection of its own, with the app's sign-in from the keychain.
struct WidgetLink: WidgetServer {
    var signedOut: Bool { CredentialStore.nobody }
    var account: String? { CredentialStore.current().map { sign in SHA256.hash(data: Data("\(sign.server) \(sign.token)".utf8)).map { String(format: "%02x", $0) }.joined() } }

    func call(_ method: String, _ params: [String: JSON], timeout: Double) async throws -> JSON { try await Self.once(method, params, timeout) }

    @MainActor private static func once(_ method: String, _ params: [String: JSON], _ timeout: Double) async throws -> JSON {
        guard let sign = CredentialStore.current() else { throw MobileError.message("Open Atelier and sign in first.") }
        let link = Connection()
        defer { link.close() }
        link.connect(try serverURL(sign.server), token: sign.token)
        return try await link.call(method, params, timeout: timeout)
    }
}
