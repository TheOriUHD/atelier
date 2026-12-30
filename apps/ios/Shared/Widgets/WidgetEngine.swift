import Foundation
import JavaScriptCore

/// Runs a widget's script on this device (packages/protocol/src/widget-runtime.ts says how it talks). It has a queue of its
/// own: a script that never ends holds up nothing but itself, and whoever waits is told after a few seconds.
final class WidgetEngine: @unchecked Sendable {
    struct Problem: LocalizedError { let message: String; var errorDescription: String? { message } }
    struct Drawing: Sendable { var tree: JSON; var times: [Date] }

    private let queue = DispatchQueue(label: "dev.atelierhq.widget")
    private let context = JSContext()!
    private let ask: @Sendable (String, String?) async throws -> String
    private var ended: ((Bool, JSON) -> Void)?
    private(set) var hosts: [String] = []
    private(set) var refresh = 60.0
    private(set) var loads = false

    init(code: String, ask: @escaping @Sendable (String, String?) async throws -> String) async throws {
        self.ask = ask
        guard let url = Bundle(for: Token.self).url(forResource: "widget-runtime", withExtension: "js"), let runtime = try? String(contentsOf: url, encoding: .utf8) else { throw Problem(message: "Part of the app is missing. Install it again.") }
        let about = try await within(4) { [self] in
            let emit: @convention(block) (Int, String, String) -> Void = { [weak self] id, kind, json in self?.emitted(id, kind, json) }
            context.setObject(emit, forKeyedSubscript: "__emit" as NSString)
            context.evaluateScript(runtime)
            context.evaluateScript(code)
            try check()
            return try read(call("__about"))
        }
        hosts = about["hosts"].array.map(\.string)
        refresh = max(15, about["refresh"].double)
        loads = about["loads"].bool
    }
    private final class Token {}

    func view(_ ctx: JSON) async throws -> Drawing {
        let value = try await within(4) { [self] in try read(call("__view", ctx.text)) }
        return Drawing(tree: value["tree"], times: value["times"].array.map { Date(timeIntervalSince1970: $0.double / 1000) })
    }

    /// What load returned: the widget's data.
    func load(_ ctx: JSON) async throws -> JSON { try await start("load", ctx)["data"] }

    /// The state after an action, and whether it wants its data loaded again.
    func act(_ ctx: JSON, _ name: String, with argument: JSON) async throws -> (state: JSON, reload: Bool) {
        let end = try await start("action", ctx, name, argument)
        return (end["state"], end["reload"].bool)
    }

    // MARK: inside the queue

    private func start(_ kind: String, _ ctx: JSON, _ name: String = "", _ argument: JSON = .null) async throws -> JSON {
        try await withCheckedThrowingContinuation { next in
            let once = Once(next)
            queue.async { [self] in
                ended = { ok, value in ok ? once.give(.success(value)) : once.give(.failure(Problem(message: value.string))) }
                _ = call("__start", kind, ctx.text, name, argument.text)
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 20) { once.give(.failure(Problem(message: "The widget took too long."))) }
        }
    }

    private func call(_ name: String, _ arguments: Any...) -> JSValue? { context.objectForKeyedSubscript(name)?.call(withArguments: arguments) }

    private func check() throws {
        guard let problem = context.exception else { return }
        context.exception = nil
        throw Problem(message: problem.toString() ?? "The widget has a mistake.")
    }

    private func read(_ value: JSValue?) throws -> JSON {
        try check()
        guard let text = value?.toString(), let json = try? JSONDecoder().decode(JSON.self, from: Data(text.utf8)) else { throw Problem(message: "The widget has a mistake.") }
        return json
    }

    private func emitted(_ id: Int, _ kind: String, _ json: String) {
        let value = (try? JSONDecoder().decode(JSON.self, from: Data(json.utf8))) ?? .null
        if id == 0 { ended?(kind == "done", value); ended = nil; return }
        let hosts = hosts
        Task { [weak self, ask] in
            let ok: Bool, answer: JSON
            do {
                answer = kind == "ask" ? .object(["text": .string(try await ask(value["prompt"].string, value["system"].stringOrNil))]) : try await WidgetWeb.answer(value, hosts: hosts)
                ok = true
            } catch { ok = false; answer = .string(error.localizedDescription) }
            guard let self else { return }
            queue.async { _ = self.call("__settle", id, ok, answer.text) }
        }
    }

    private func within<T: Sendable>(_ seconds: Double, _ work: @escaping @Sendable () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { next in
            let once = Once(next)
            queue.async { once.give(Result { try work() }) }
            DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { once.give(.failure(Problem(message: "The widget never finished drawing."))) }
        }
    }
}

/// The first answer counts; what comes after it is late.
private final class Once<T: Sendable>: @unchecked Sendable {
    private var next: CheckedContinuation<T, Error>?
    private let lock = NSLock()
    init(_ next: CheckedContinuation<T, Error>) { self.next = next }
    func give(_ result: Result<T, Error>) {
        lock.lock(); let waiting = next; next = nil; lock.unlock()
        waiting?.resume(with: result)
    }
}

/// What a widget may get from the web: over HTTPS, from the hosts it names, without cookies or sign-ins.
enum WidgetWeb {
    static let most = 2_000_000

    static func allowed(_ address: String, hosts: [String]) -> URL? {
        guard let url = URL(string: address), url.scheme == "https", url.user == nil, url.password == nil, url.port == nil, let host = url.host()?.lowercased(), hosts.contains(where: { $0.lowercased() == host }) else { return nil }
        return url
    }

    static func answer(_ request: JSON, hosts: [String]) async throws -> JSON {
        guard let url = allowed(request["url"].string, hosts: hosts) else { throw WidgetEngine.Problem(message: "\(URL(string: request["url"].string)?.host() ?? "That address") is not in the widget's hosts.") }
        var wanted = URLRequest(url: url, timeoutInterval: 10)
        if request["method"].string == "POST" { wanted.httpMethod = "POST"; wanted.httpBody = Data(request["body"].string.utf8) }
        if case .object(let headers) = request["headers"] { for (name, value) in headers where ["accept", "accept-language", "content-type"].contains(name.lowercased()) { wanted.setValue(value.string, forHTTPHeaderField: name) } }
        let (data, status) = try await get(wanted)
        return .object(["status": .number(Double(status)), "body": .string(String(decoding: data, as: UTF8.self))])
    }

    static func get(_ request: URLRequest) async throws -> (Data, Int) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        let session = URLSession(configuration: configuration, delegate: Stay(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (bytes, response) = try await session.bytes(for: request)
        guard response.expectedContentLength <= most else { throw WidgetEngine.Problem(message: "The answer is too large for a widget.") }
        var data = Data()
        for try await byte in bytes { data.append(byte); if data.count > most { throw WidgetEngine.Problem(message: "The answer is too large for a widget.") } }
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    /// A page that moved to another host isn't followed.
    private final class Stay: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
            request.url?.scheme == "https" && request.url?.host() == task.originalRequest?.url?.host() ? request : nil
        }
    }
}

extension JSON {
    /// As text, for what crosses into the script.
    var text: String { (try? String(data: JSONEncoder().encode(self), encoding: .utf8)) ?? "null" }
}
