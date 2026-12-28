import AVFoundation
import Foundation
import Observation
import SwiftUI

/// Dictation as the desktop does it: the microphone's sound goes to the server while the person speaks, and the words
/// come back while they are still talking (`dictation.update`). The text stays in the box for them to edit.
@MainActor @Observable final class Dictation {
    enum Phase { case idle, starting, listening, finishing }

    private(set) var phase: Phase = .idle
    /// Everything the server has heard so far (its last words may still change).
    private(set) var heard = ""
    /// How loud it has been: the waveform.
    let track = VoiceTrack()
    /// The dictation ended by itself (too long, no speech service, the microphone went away): its words so far, and why.
    @ObservationIgnored var onEnded: (@MainActor (_ heard: String, _ reason: String) -> Void)?

    var active: Bool { phase != .idle }

    @ObservationIgnored private var capture: DictationCapture?
    @ObservationIgnored private var sender: Task<Void, Error>?
    @ObservationIgnored private var rpc: Connection?
    @ObservationIgnored private var hub: ChatHub?
    @ObservationIgnored private var id = ""
    /// Which start this is: one that was cancelled while it waited for the server stops where it is.
    @ObservationIgnored private var run = 0
    /// Let go (or stopped) before the microphone was ready: finishes as soon as it is.
    @ObservationIgnored private var starts: [CheckedContinuation<Void, Never>] = []
    @ObservationIgnored private var interruption: NSObjectProtocol?

    /// Asks for the microphone, tells the server, and starts sending what the microphone hears.
    func start(rpc: Connection, hub: ChatHub, language: String = "auto") async throws {
        guard phase == .idle else { return }
        phase = .starting
        run += 1
        let run = run
        defer { let waiting = starts; starts = []; waiting.forEach { $0.resume() } }
        heard = ""
        track.reset()
        do {
            guard await AVAudioApplication.requestRecordPermission() else { throw MobileError.message("Allow microphone access in iOS Settings to dictate.") }
            guard run == self.run, active else { throw CancellationError() }
            let started = try await rpc.call("dictation.start", ["language": .string(language)])
            guard run == self.run, active else {
                let id = started["id"]
                Task { _ = try? await rpc.call("dictation.cancel", ["id": id]) }
                throw CancellationError()
            }
            id = started["id"].string
            self.rpc = rpc
            self.hub = hub
            hub.dictationListener = { [weak self] update in self?.receive(update) }
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .default)
            try session.setActive(true)
            let capture = try DictationCapture { [weak self] levels in Task { @MainActor in self?.push(levels) } }
            self.capture = capture
            let id = self.id
            sender = Task { [weak self, chunks = capture.chunks] in
                var sequence = 0
                do {
                    for await chunk in chunks {
                        _ = try await rpc.call("dictation.audio", ["id": .string(id), "seq": .number(Double(sequence)), "pcm": .string(chunk.base64EncodedString())])
                        sequence += 1
                    }
                } catch {
                    // While it listens nobody waits for this task: say so, and keep the words.
                    if !(error is CancellationError) { await self?.lost(id, "Dictation stopped: the connection to Atelier was interrupted.") }
                    throw error
                }
            }
            try capture.start()
            interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                guard (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
                MainActor.assumeIsolated { self?.lost(id, "Dictation stopped: something else is using the microphone.") }
            }
            phase = .listening
        } catch {
            guard run == self.run, active else { throw CancellationError() }
            if !id.isEmpty, let rpc = self.rpc { let id = id; Task { _ = try? await rpc.call("dictation.cancel", ["id": .string(id)]) } }
            teardown()
            throw error
        }
    }

    /// Stops listening and returns the final words.
    func finish() async throws -> String {
        if phase == .starting { await withCheckedContinuation { starts.append($0) } }
        guard phase == .listening, let rpc else { return heard }
        phase = .finishing
        capture?.stop()
        do {
            try await sender?.value
            let text = try await rpc.call("dictation.stop", ["id": .string(id)])["text"].string
            teardown()
            return text
        } catch {
            let id = id
            Task { _ = try? await rpc.call("dictation.cancel", ["id": .string(id)]) }
            teardown()
            throw error
        }
    }

    /// Throws away what was heard.
    func cancel() {
        guard active else { return }
        if let rpc, !id.isEmpty { let id = id; Task { _ = try? await rpc.call("dictation.cancel", ["id": .string(id)]) } }
        teardown()
    }

    /// It ended by itself: the words so far go to the box, with the reason.
    private func lost(_ id: String, _ reason: String) {
        guard phase == .listening, id == self.id else { return }
        let words = heard
        cancel()
        onEnded?(words, reason)
    }

    private func teardown() {
        if let interruption { NotificationCenter.default.removeObserver(interruption) }
        interruption = nil
        capture?.stop()
        capture = nil
        sender?.cancel()
        sender = nil
        hub?.dictationListener = nil
        hub = nil
        rpc = nil
        id = ""
        phase = .idle
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func receive(_ update: JSON) {
        guard update["id"].string == id, !id.isEmpty else { return }
        if let error = update["error"].stringOrNil, !error.isEmpty {
            let words = update["text"].stringOrNil ?? heard
            cancel()
            onEnded?(words, error)
        } else if phase == .listening || phase == .finishing {
            heard = update["text"].string
        }
    }

    private func push(_ levels: [CGFloat]) {
        guard phase == .listening else { return }
        for level in levels { track.append(level) }
    }

    #if DEBUG
    /// A listening state with words and a waveform, for looking at the screen without speaking.
    func demo(words: String) {
        phase = .listening
        heard = words
        track.reset()
        for index in 0..<VoiceTrack.kept {
            let wave = abs(sin(Double(index) * 0.35)) * abs(cos(Double(index) * 0.11))
            track.append(index % 40 > 32 ? 0 : CGFloat(0.2 + wave * 0.7))
        }
    }
    #endif
}

/// The microphone as 16 kHz mono 16-bit sound in tenths of a second, with the loudness of each moment.
private final class DictationCapture: @unchecked Sendable {
    let chunks: AsyncStream<Data>
    private let continuation: AsyncStream<Data>.Continuation
    private let engine: AVAudioEngine
    private let converter: AVAudioConverter
    private let target: AVAudioFormat
    private let level: @Sendable ([CGFloat]) -> Void
    private let lock = NSLock()
    private var pending = Data()
    private var stopped = false

    init(level: @escaping @Sendable ([CGFloat]) -> Void) throws {
        guard let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true) else { throw MobileError.message("The microphone could not start.") }
        let engine = AVAudioEngine()
        let input = engine.inputNode.outputFormat(forBus: 0)
        guard input.sampleRate > 0, let converter = AVAudioConverter(from: input, to: target) else { throw MobileError.message("The microphone could not start.") }
        self.engine = engine
        self.target = target
        self.converter = converter
        self.level = level
        var made: AsyncStream<Data>.Continuation?
        chunks = AsyncStream { made = $0 }
        continuation = made!
    }

    func start() throws {
        let input = engine.inputNode.outputFormat(forBus: 0)
        engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: input) { [self] buffer, _ in process(buffer) }
        engine.prepare()
        try engine.start()
    }

    func stop() {
        lock.lock()
        guard !stopped else { lock.unlock(); return }
        stopped = true
        lock.unlock()
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        lock.lock()
        if !pending.isEmpty { continuation.yield(pending); pending = Data() }
        lock.unlock()
        continuation.finish()
    }

    private func process(_ buffer: AVAudioPCMBuffer) {
        level(Self.loudness(buffer))
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 32
        guard let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var supplied = false
        var failure: NSError?
        converter.convert(to: converted, error: &failure) { _, status in
            if supplied { status.pointee = .noDataNow; return nil }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        guard failure == nil, converted.frameLength > 0, let samples = converted.int16ChannelData?[0] else { return }
        let bytes = Data(bytes: samples, count: Int(converted.frameLength) * 2)
        lock.lock()
        defer { lock.unlock() }
        guard !stopped else { return }
        pending.append(bytes)
        // A tenth of a second at a time, as the computer does: the words follow the voice closely.
        while pending.count >= 3200 {
            continuation.yield(Data(pending.prefix(3200)))
            pending = Data(pending.dropFirst(3200))
        }
    }

    /// How loud it was, from 0 (quiet room) to 1 (loud speech), for each `VoiceTrack.slice` of the buffer: iOS hands over
    /// about a tenth of a second at a time, too coarse to draw one bar from.
    private static func loudness(_ buffer: AVAudioPCMBuffer) -> [CGFloat] {
        let frames = Int(buffer.frameLength)
        guard let channel = buffer.floatChannelData?[0], frames > 0 else { return [] }
        let count = max(1, Int((Double(frames) / buffer.format.sampleRate / VoiceTrack.slice).rounded()))
        return (0..<count).map { part in
            let from = frames * part / count, to = max(from + 1, frames * (part + 1) / count)
            var sum: Float = 0
            for index in from..<min(to, frames) { sum += channel[index] * channel[index] }
            let decibels = 20 * log10(max((sum / Float(to - from)).squareRoot(), 0.000_01))
            return CGFloat(min(max((decibels + 52) / 40, 0), 1))
        }
    }
}

/// The loudness behind the waveform. The microphone hands it over in uneven lumps; `head` turns them into an even
/// movement, a moment behind, so the bars glide instead of hopping.
@MainActor final class VoiceTrack {
    /// The time one bar stands for, in seconds.
    nonisolated static let slice = 0.05
    /// Bars kept: more than the widest box shows.
    static let kept = 240
    /// How many bars the drawing stays behind the microphone, to bridge the gaps between its lumps.
    private static let behind = 3.0

    private var levels: [CGFloat] = []
    private(set) var count = 0
    private var smooth: CGFloat = 0
    private var head = 0.0
    private var drawn: Date?

    func reset() {
        levels = []
        count = 0
        smooth = 0
        head = 0
        drawn = nil
    }

    /// Quick to rise with the voice, slower to fall, as an ear hears it.
    func append(_ level: CGFloat) {
        smooth += (level - smooth) * (level > smooth ? 0.65 : 0.3)
        levels.append(smooth)
        count += 1
        if levels.count > Self.kept { levels.removeFirst(levels.count - Self.kept) }
    }

    /// The bar numbered `index` since the start; nothing before the start or after the newest.
    func level(_ index: Int) -> CGFloat {
        let at = index - (count - levels.count)
        return levels.indices.contains(at) ? levels[at] : 0
    }

    /// Where the right edge stands at `now`, in bars: moves with the clock, and gently towards the sound when it drifts.
    func head(at now: Date) -> Double {
        let target = Double(count) - Self.behind
        guard let before = drawn else {
            drawn = now
            head = target
            return head
        }
        let passed = min(max(now.timeIntervalSince(before), 0), 0.25)
        drawn = now
        let drift = target - head
        if abs(drift) > 20 { head = target } else { head += max(0, passed / Self.slice + drift * min(1, passed * 2)) }
        // Never past the newest sound: it would show silence that wasn't there.
        head = min(head, max(Double(count), head - passed / Self.slice))
        return head
    }
}

/// The sound as it comes in, gliding from right to left: tall where there is speech, dots where it is quiet.
struct VoiceWave: View {
    let track: VoiceTrack
    var moving = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let pitch: CGFloat = 5
    private static let bar: CGFloat = 3

    var body: some View {
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.25 : nil, paused: !moving)) { timeline in
            Canvas { context, size in
                let head = track.head(at: timeline.date)
                let newest = Int(head.rounded(.down))
                let shift = CGFloat(head - Double(newest)) * Self.pitch
                for step in 0...Int(size.width / Self.pitch) + 1 {
                    let x = size.width - CGFloat(step) * Self.pitch - shift
                    guard x > 0 else { break }
                    let level = track.level(newest - step)
                    let height = max(Self.bar, level * size.height)
                    // Both ends fade, so no bar pops in or out.
                    let edge = min(1, min(x, size.width - x) / 14)
                    let rect = CGRect(x: x - Self.bar / 2, y: (size.height - height) / 2, width: Self.bar, height: height)
                    context.opacity = Double(max(0, edge)) * (0.35 + 0.65 * Double(min(1, level / 0.25)))
                    context.fill(Path(roundedRect: rect, cornerRadius: Self.bar / 2), with: .color(Theme.ink))
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Listening")
    }
}

/// What was heard so far, over the message field while someone speaks: a field without the cursor in it stays at its first
/// lines, however much is added. This stays at the newest words, and can be scrolled back to the earlier ones.
struct DictatedWords: ViewModifier {
    /// Nil when nobody dictates.
    let words: String?
    func body(content: Content) -> some View {
        let shown = words.map { !$0.isEmpty } ?? false
        content.opacity(shown ? 0 : 1).accessibilityHidden(shown)
            .overlay(alignment: .topLeading) {
                if shown, let words {
                    ScrollView { Text(words).font(.system(.body)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading) }
                        .defaultScrollAnchor(.bottom, for: .initialOffset).defaultScrollAnchor(.bottom, for: .sizeChanges)
                        .scrollBounceBehavior(.basedOnSize).scrollIndicators(.automatic)
                        .accessibilityIdentifier("dictated")
                }
            }
    }
}
