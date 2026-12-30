import Foundation
import SwiftUI
import WidgetKit

@main struct AtelierWidgets: WidgetBundle { var body: some Widget { MadeWidget() } }

/// A Mac's way to the person's server: through the open Atelier app, over the socket in the folder the two share
/// (apps/desktop/src/mac-widgets.ts). One question and one answer for each connection, each a line of JSON.
struct WidgetLink: WidgetServer {
    var signedOut: Bool {
        get async { (try? await call("signedIn", [:], timeout: 3)) == .bool(false) }
    }
    /// Nil with the app closed, or signed out: then nothing is known, and what is kept stays.
    var account: String? {
        get async { (try? await call("account", [:], timeout: 3))?.stringOrNil }
    }

    func call(_ method: String, _ params: [String: JSON], timeout: Double) async throws -> JSON {
        let line = JSON.object(["method": .string(method), "params": .object(params)]).text + "\n"
        let answer = try await withCheckedThrowingContinuation { (next: CheckedContinuation<JSON, Error>) in
            DispatchQueue.global(qos: .userInitiated).async { next.resume(with: Result { try Self.ask(line, timeout: timeout) }) }
        }
        if let problem = answer["error"].stringOrNil { throw MobileError.message(problem) }
        return answer["result"]
    }

    private static func ask(_ line: String, timeout: Double) throws -> JSON {
        let away = MobileError.message("Open Atelier on this Mac first.")
        guard let group = Bundle.main.object(forInfoDictionaryKey: "AtelierGroup") as? String, let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { throw away }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let path = Array(folder.appending(path: "app.sock").path(percentEncoded: false).utf8)
        guard path.count < MemoryLayout.size(ofValue: address.sun_path) else { throw away }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path) }
        let socket = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard socket >= 0 else { throw away }
        defer { close(socket) }
        var wait = timeval(tv_sec: Int(timeout), tv_usec: 0), on: Int32 = 1
        setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(socket, SOL_SOCKET, SO_SNDTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
        let connected = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(socket, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        guard connected == 0 else { throw away }
        var left = Array(line.utf8)[...]
        while !left.isEmpty {
            let sent = left.withUnsafeBytes { send(socket, $0.baseAddress, $0.count, 0) }
            guard sent > 0 else { throw away }
            left = left.dropFirst(sent)
        }
        var data = Data(), chunk = [UInt8](repeating: 0, count: 65536)
        while data.count < 4_000_000 {
            let got = recv(socket, &chunk, chunk.count, 0)
            guard got > 0 else { break }
            data.append(contentsOf: chunk[0..<got])
        }
        guard let answer = try? JSONDecoder().decode(JSON.self, from: data) else { throw away }
        return answer
    }
}
