import Foundation
import Security

@MainActor final class Connection {
    private var socket: URLSessionWebSocketTask?
    private var pending: [String: CheckedContinuation<JSON, Error>] = [:]
    var event: ((String, JSON) -> Void)?
    var disconnected: (() -> Void)?
    private var generation = UUID()
    /// Said when there is no connection to begin with: nothing was sent.
    nonisolated static let notConnected = "Not connected. Your draft is kept; reconnect before sending."
    func connect(_ url: URL, token: String?) {
        close()
        let generation = generation
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        components.scheme = url.scheme == "http" ? "ws" : "wss"; components.path = "/api/ws"
        var request = URLRequest(url: components.url!)
        request.setValue("Atelier Mobile iOS", forHTTPHeaderField: "User-Agent")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        let session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        let socket = session.webSocketTask(with: request)
        // Conversation snapshots include full message history and tool results.
        socket.maximumMessageSize = 64 * 1024 * 1024
        self.socket = socket
        socket.resume()
        Task { [weak self] in
            defer { session.invalidateAndCancel() }
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    guard let self, self.generation == generation else { return }
                    let data: Data
                    switch message { case .data(let d): data = d; case .string(let s): data = Data(s.utf8); @unknown default: continue }
                    let value = try await Self.read(data)
                    guard self.generation == generation else { return }
                    let id = value["id"].string
                    if let continuation = self.pending.removeValue(forKey: id) {
                        if value["error"] != .null {
                            let error = value["error"]
                            continuation.resume(throwing: MobileError.rpc(code: error["code"].int, appCode: error["data"]["code"].string, message: error["message"].string, fix: error["data"]["fix"].stringOrNil))
                        }
                        else { continuation.resume(returning: value["result"]) }
                    } else if !value["method"].string.isEmpty { self.event?(value["method"].string, value["params"]) }
                }
            } catch {
                guard let self, self.generation == generation else { return }
                self.failPending(error: error); self.socket = nil; self.disconnected?()
            }
        }
    }
    #if DEBUG
    /// Debug builds: canned answers for `--demo` screens, so the real views can be looked at without a server.
    /// Return nil for a method it doesn't know; throw to show an error state.
    var stub: ((String, [String: JSON]) throws -> JSON?)?
    #endif
    /// The developer request log, in the app.
    static var observe: ((String, ContinuousClock.Instant, Error?) -> Void)?
    /// One call to the server, timed for the developer request log.
    func call(_ method: String, _ params: [String: JSON] = [:], timeout: Double = 30) async throws -> JSON {
        let started = ContinuousClock.now
        do {
            let result = try await perform(method, params, timeout: timeout)
            Self.observe?(method, started, nil)
            return result
        } catch {
            Self.observe?(method, started, error)
            throw error
        }
    }

    private func perform(_ method: String, _ params: [String: JSON], timeout: Double) async throws -> JSON {
        #if DEBUG
        if let stub, let result = try stub(method, params) { return result }
        #endif
        guard let socket else { throw MobileError.message(Self.notConnected) }
        let id = UUID().uuidString
        let data = try JSONEncoder().encode(JSON.object(["jsonrpc": .string("2.0"), "id": .string(id), "method": .string(method), "params": .object(params)]))
        return try await withCheckedThrowingContinuation { continuation in
            pending[id] = continuation
            Task { [weak self] in
                do { try await socket.send(.string(String(decoding: data, as: UTF8.self))) }
                catch { self?.pending.removeValue(forKey: id)?.resume(throwing: error) }
            }
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(timeout))
                self?.pending.removeValue(forKey: id)?.resume(throwing: MobileError.message("The server did not acknowledge the request. Refresh before retrying an action."))
            }
        }
    }
    /// Away from the main thread, which draws the page meanwhile; one message after the other, so they stay in order.
    @concurrent private nonisolated static func read(_ data: Data) async throws -> JSON { try JSONDecoder().decode(JSON.self, from: data) }
    func close() {
        generation = UUID(); socket?.cancel(with: .goingAway, reason: nil); socket = nil; failPending()
    }
    private func failPending(error: Error? = nil) {
        let requests = pending; pending.removeAll()
        let detail = error.map { " \($0.localizedDescription)" } ?? ""
        for c in requests.values { c.resume(throwing: MobileError.message("Connection interrupted.\(detail) An action may have reached the server; refresh before retrying.")) }
    }
}

final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum CredentialStore {
    static func read(_ server: String) -> String? {
        var query = base(server); query[kSecReturnData as String] = true; query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ token: String, server: String) throws {
        remove(server)
        var query = base(server)
        query[kSecValueData as String] = Data(token.utf8)
        query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw MobileError.message("Could not securely store this sign-in (Keychain \(status)).") }
    }
    static func remove(_ server: String) { SecItemDelete(base(server) as CFDictionary) }
    /// The server the app is signed in to, for the parts that run without the app: the share sheet, an answer from a notification.
    static func current() -> (server: String, token: String)? {
        guard let server = read(currentServer), let token = read(server) else { return nil }
        return (server, token)
    }
    /// Certain that nobody is signed in: a locked phone keeps its answer to itself, which isn't that.
    static var nobody: Bool {
        var query = base(currentServer); query[kSecMatchLimit as String] = kSecMatchLimitOne
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecItemNotFound
    }
    static func setCurrent(_ server: String?) { if let server { try? save(server, server: currentServer) } else { remove(currentServer) } }
    private static let currentServer = "current server"
    private static func base(_ server: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.atelier.mobile", kSecAttrAccount as String: server]
    }
}
