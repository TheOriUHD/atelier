#if DEBUG
import SwiftUI
import UIKit

/// `--demo stream`: a long conversation whose reply streams in through the same path the server's events take, over and over,
/// with a meter in the log. Sending works: every message is answered by the next streamed reply. For looking at the scrolling,
/// the pills over the message box and the way a suggestion becomes a message.
///   --turns <n>      how many answered questions stand above (default 14)
///   --length <n>     how many times as long the reply is (default 2)
///   --state idle     starts with the reply finished and a suggestion offered
///   --state offer    shows "Tell me when it's done" right away
@MainActor enum ChatStreamDemo {
    static var on: Bool { Demo.requested == "stream" }
    private static var prepared = false
    private static var seq = 0
    private static var round = 0

    private static let answer = """
    Short version: **yes**, but only where the danger is *immediate*. Here is how that is usually weighed, with the parts that matter first.

    ## What counts

    - **It moves slowly towards you:** not enough on its own, you can still walk away.
    - **It charges at a person:** an emergency may be a defence, if nothing milder would have helped in time.
    - **It already attacks:** much stronger grounds, though the response still has to fit the danger.

    Killing one without a permit is a crime in Florida, see [the state's page](https://example.com/rules). `Section 372.92` lists what is allowed.

    | Situation | Milder way | Likely view |
    |---|---|---|
    | Far away | Leave | No defence |
    | Blocks the path | Wait, make noise | No defence |
    | Attacks | None | Defence likely |

    1. Sound the horn for a long moment.
    2. Open the door on the far side and get the person in.
    3. Call 911 when somebody is in danger.

    > Being ignored by the person does not by itself give you the right to kill the animal.

    So in your case I would first make a lot of noise, help the person into the car and only then think about anything else.
    """

    private static func message(_ id: String, _ role: String, _ text: String) -> JSON {
        ["id": .string(id), "role": .string(role), "kind": "normal", "parts": text.isEmpty ? [] : [["type": "text", "text": .string(text)]], "error": .null, "model": "anthropic/opus", "createdAt": .number(Date.now.timeIntervalSince1970 * 1000)]
    }

    static func prepare(_ store: AppStore) {
        guard on, !prepared else { return }
        prepared = true
        UserDefaults.standard.removeObject(forKey: "suggestionsPutAway")
        var messages: [JSON] = []
        for i in 0..<(Launch.value("--turns").flatMap(Int.init) ?? 14) {
            messages.append(message("u\(i)", "user", "And what about case \(i + 1)?"))
            messages.append(message("a\(i)", "assistant", answer).setting("stopReason", "end"))
        }
        let session: JSON = ["id": "s4", "status": "idle", "title": "Alligators and the law", "model": "anthropic/opus", "mode": "chat"]
        store.sessions = store.sessions.map { $0.id == "s4" ? Conversation(raw: session.setting("updatedAt", .number(Date.now.timeIntervalSince1970 * 1000))) : $0 }
        store.selected = "s4"
        seq = 10
        store.transcript = Transcript(snapshot: ["session": session, "seq": 10, "messages": .array(messages), "pending": .null, "outbox": [], "todos": [], "suggestion": "And if it is already running at the person?"])
        StreamMeter.shared.start()
        if ChatDemo.state != "idle" { Task { try? await Task.sleep(for: .seconds(2)); await reply(store, to: nil) } }
    }

    static func respond(_ method: String, _ params: [String: JSON], store: AppStore) -> JSON? {
        if on, method == "sessions.subscribe" { return store.transcript.snapshot }
        guard on, method == "chat.send" else { return nil }
        let parts = params["parts"] ?? []
        Task { try? await Task.sleep(for: .milliseconds(140)); await reply(store, to: parts) }
        return ["ok": true]
    }

    private static func emit(_ store: AppStore, _ event: JSON) {
        seq += 1
        store.rpc.event?("session.event", ["sessionId": "s4", "seq": .number(Double(seq)), "event": event])
    }

    private static func reply(_ store: AppStore, to parts: JSON?) async {
        round += 1
        let id = "r\(round)"
        emit(store, ["type": "suggestion", "text": .null])
        emit(store, ["type": "status", "status": "running", "runStartedAt": .number(Date.now.timeIntervalSince1970 * 1000)])
        emit(store, ["type": "message", "message": message("q\(round)", "user", "").setting("parts", parts ?? [["type": "text", "text": "Tell me again, in full."]])])
        emit(store, ["type": "phase", "phase": "thinking"])
        try? await Task.sleep(for: .seconds(Launch.value("--think").flatMap(Double.init) ?? (ChatDemo.state == "offer" ? 6 : 2.5)))
        emit(store, ["type": "message", "message": message(id, "assistant", "")])
        emit(store, ["type": "phase", "phase": .null])
        StreamMeter.shared.phase = "streaming"
        // Words in uneven bursts, as they come from a network: about 45 pieces a second.
        var generator = SystemRandomNumberGenerator()
        for piece in Array(repeating: answer, count: Launch.value("--length").flatMap(Int.init) ?? 2).joined(separator: "\n\n").split(separator: " ", omittingEmptySubsequences: false) {
            emit(store, ["type": "delta", "messageId": .string(id), "index": 0, "kind": "text", "text": .string(piece + " ")])
            if Int.random(in: 0..<3, using: &generator) > 0 { try? await Task.sleep(for: .milliseconds(Int.random(in: 8...50, using: &generator))) }
        }
        emit(store, ["type": "done", "messageId": .string(id), "stopReason": "end", "error": .null, "usage": .null])
        emit(store, ["type": "status", "status": "idle"])
        StreamMeter.shared.phase = "idle"
        try? await Task.sleep(for: .seconds(1))
        emit(store, ["type": "suggestion", "text": "And if it is already running at the person?"])
    }
}

/// Writes a line a second to the log: how evenly frames came, how busy the main thread was, and how the page moved.
@MainActor final class StreamMeter: NSObject {
    static let shared = StreamMeter()
    var phase = "idle"
    private var link: CADisplayLink?
    private weak var scroll: UIScrollView?
    private var last: CFTimeInterval = 0, since: CFTimeInterval = 0
    private var frames = 0, late = 0, worst = 0.0
    nonisolated(unsafe) private static var busy = 0.0
    nonisolated(unsafe) private static var woke = CACurrentMediaTime()
    private var offset: CGFloat = 0, up = 0, biggest: CGFloat = 0, jerk: CGFloat = 0, step: CGFloat = 0

    func start() {
        guard link == nil else { return }
        let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity([.beforeWaiting, .afterWaiting]).rawValue, true, 0) { _, activity in
            let now = CACurrentMediaTime()
            if activity == .afterWaiting { StreamMeter.woke = now } else { StreamMeter.busy += now - StreamMeter.woke }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    private func find(_ view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, !(view is UITextView), scroll.bounds.height > 300, scroll.contentSize.height > scroll.bounds.height { return scroll }
        for sub in view.subviews.reversed() { if let found = find(sub) { return found } }
        return nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        let now = CACurrentMediaTime()
        if last > 0 { let gap = now - last; frames += 1; worst = max(worst, gap); if gap > 0.025 { late += 1 } }
        last = now
        if scroll == nil { scroll = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first.flatMap(find); offset = scroll?.contentOffset.y ?? 0 }
        if let y = scroll?.layer.presentation()?.bounds.minY ?? scroll?.contentOffset.y {
            let moved = y - offset
            if moved < -0.5 { up += 1 }
            biggest = max(biggest, abs(moved)); jerk = max(jerk, abs(moved - step)); step = moved; offset = y
        }
        if now - since >= 1 {
            let content = scroll.map { $0.contentSize.height + $0.adjustedContentInset.bottom - $0.bounds.height - $0.contentOffset.y } ?? 0
            print("METER \(phase) frames=\(frames) late=\(late) worst=\(Int(worst * 1000))ms busy=\(Int(Self.busy / (now - since) * 100))% up=\(up) step=\(Int(biggest)) jerk=\(Int(jerk)) toEnd=\(Int(content))"); fflush(stdout)
            since = now; frames = 0; late = 0; worst = 0; Self.busy = 0; up = 0; biggest = 0; jerk = 0
        }
    }
}
#endif
