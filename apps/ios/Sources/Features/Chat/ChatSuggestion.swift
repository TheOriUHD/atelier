import SwiftUI

// The suggested reply over the message box: a tap sends it, and the pill itself becomes the message; a swipe down puts it away.

// MARK: - The pill

/// Makes room for the pill and the gap under it, as much as `open` says. The pill hangs from the top of that room, so while
/// the room closes the pill sinks behind the message box, and the page above comes down with it.
private struct SuggestionRoom: Layout {
    var open: CGFloat
    let gap: CGFloat
    var animatableData: CGFloat { get { open } set { open = newValue } }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews.first?.sizeThatFits(proposal) ?? .zero
        return CGSize(width: proposal.width ?? size.width, height: (size.height + gap) * min(1, max(0, open)))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // Pulled up it gives a little.
        subviews.first?.place(at: CGPoint(x: bounds.midX, y: bounds.minY - max(0, open - 1) * 40), anchor: .top, proposal: ProposedViewSize(width: bounds.width, height: nil))
    }
}

struct ChatSuggestionPill: View {
    /// The suggestion that stands now; nil puts the pill away.
    let text: String?
    /// Where the pill is on the screen, for the message it becomes.
    let send: (String, CGRect) -> Void
    let dismiss: () -> Void

    /// As much room as there is above it, between the reply and the pill.
    static let gap: CGFloat = 20

    @State private var shown: String
    @State private var open: CGFloat
    @State private var frame = CGRect.zero
    @State private var dragging = false
    /// It left as a message: nothing of it sinks away.
    @State private var sent = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(text: String?, send: @escaping (String, CGRect) -> Void, dismiss: @escaping () -> Void) {
        self.text = text; self.send = send; self.dismiss = dismiss
        _shown = State(initialValue: text ?? "")
        _open = State(initialValue: text == nil ? 0 : 1)
    }

    var body: some View {
        SuggestionRoom(open: open, gap: Self.gap) {
            if !shown.isEmpty {
                Button {
                    guard !dragging, text != nil else { return }
                    sent = true
                    send(shown, frame)
                } label: { SuggestionWords(text: shown).background(Theme.fill, in: Capsule()).background(Theme.background, in: Capsule()).contentShape(Capsule()) }
                    .buttonStyle(SuggestionPress())
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame = $0 }
                    .scaleEffect(0.92 + 0.08 * min(1, max(0, open)))
                    .opacity(sent ? 0 : Double(min(1, max(0, open * 1.5 - 0.2))))
                    .simultaneousGesture(swipe)
                    .accessibilityLabel("Suggested reply: \(ChatSuggestions.plain(shown))").accessibilityHint("Sends it")
                    .accessibilityAction(named: "Dismiss") { putAway() }
            }
        }
        .allowsHitTesting(text != nil)
        .accessibilityHidden(text == nil)
        .onChange(of: text) { _, new in
            if let new {
                shown = new; sent = false
                withAnimation(.smooth(duration: 0.35)) { open = 1 }
            } else { withAnimation(.smooth(duration: 0.3)) { open = 0 } }
        }
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { value in
                dragging = true
                let way = value.translation.height
                open = way >= 0 ? max(0, 1 - way / (frame.height + Self.gap)) : 1 + (1 - 1 / (1 - way / 120)) * 0.4
            }
            .onEnded { value in
                // A quick flick is enough; let go early, it comes back.
                if value.translation.height > 24 || value.predictedEndTranslation.height > 60 { putAway() }
                else { withAnimation(.snappy) { open = 1 } }
                // The button's own tap ends with the same finger.
                Task { dragging = false }
            }
    }

    private func putAway() {
        UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        dismiss()
    }
}

private struct SuggestionWords: View {
    let text: String
    var body: some View {
        HStack(spacing: 8) { Image(systemName: "sparkle").font(.system(size: 12)); Text(ChatSuggestions.styled(text)).font(.footnote).lineLimit(1) }
            .foregroundStyle(Theme.inkSecondary).padding(.horizontal, 14).padding(.vertical, 8)
    }
}

private struct SuggestionPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.97 : 1).animation(.snappy(duration: 0.18), value: configuration.isPressed)
    }
}

/// The suggestions put away, so that they stay away when the app starts again before the server has another.
enum ChatSuggestions {
    private static let key = "suggestionsPutAway"

    /// Its bold words. No other Markdown is read in it: a suggestion may name files such as `src/**/*.ts` or `__init__.py`.
    private static var bold: Regex<(Substring, Substring)> { /\*\*(?=\S)(.*?\S)\*\*/ }
    /// As it goes out: messages show what was written, stars too.
    static func plain(_ text: String) -> String { text.replacing(bold) { $0.output.1 } }
    /// As the pill shows it.
    static func styled(_ text: String) -> AttributedString {
        var styled = AttributedString(), end = text.startIndex
        for match in text.matches(of: bold) {
            var word = AttributedString(match.output.1)
            word.inlinePresentationIntent = .stronglyEmphasized
            styled += AttributedString(text[end..<match.range.lowerBound]) + word
            end = match.range.upperBound
        }
        return styled + AttributedString(text[end...])
    }

    static func putAway(_ text: String, in session: String, defaults: UserDefaults = .standard) {
        var list = (defaults.array(forKey: key) as? [String] ?? []).filter { !$0.hasPrefix("\(session) ") }
        list.append("\(session) \(text)")
        defaults.set(Array(list.suffix(40)), forKey: key)
    }
    static func isPutAway(_ text: String, in session: String, defaults: UserDefaults = .standard) -> Bool {
        (defaults.array(forKey: key) as? [String] ?? []).contains("\(session) \(text)")
    }
}

// MARK: - From the pill to the message

/// A suggestion on its way to its place in the conversation. The message is there from the start, unseen, and says where it
/// is, so the pill arrives where the message really stands, also when the page moves or is scrolled meanwhile.
@MainActor @Observable final class ChatFlight: NSObject {
    struct Message: Equatable, Identifiable {
        let id = UUID()
        let text: String
        let from: CGRect
        /// The messages that were there before it.
        let known: Set<String>
    }
    private(set) var message: Message?
    fileprivate var landing: CGRect?
    /// From 0, the pill, to 1, the message.
    private(set) var progress: CGFloat = 0
    @ObservationIgnored private var speed: CGFloat = 0
    @ObservationIgnored private var link: CADisplayLink?
    @ObservationIgnored private var began = Date.distantPast

    func begin(_ text: String, from: CGRect, known: Set<String>) {
        end()
        message = Message(text: text, from: from, known: known)
        began = .now
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }
    func end() {
        link?.invalidate(); link = nil
        if message != nil { message = nil }
        landing = nil; progress = 0; speed = 0
    }

    /// It has a clock of its own: when laying out the page takes a moment, the movement waits for it instead of skipping ahead.
    @objc private func tick(_ link: CADisplayLink) {
        // Its place never came (the page was scrolled far away): the message simply shows.
        guard landing != nil else { if Date.now.timeIntervalSince(began) > 1.2 { end() }; return }
        (progress, speed) = ChatPageFollower.step(progress, speed, to: 1, after: min(1.0 / 40, link.targetTimestamp - link.timestamp), stiffness: 13)
        if progress > 0.998 { end() }
    }

    /// Whether this message is the one on its way: first the one waiting for the server, then the server's own.
    func carries(_ text: String, id: String? = nil) -> Bool {
        guard let message, message.text == text else { return false }
        return id.map { !message.known.contains($0) } ?? true
    }
}

extension View {
    /// The place a message on its way lands on: hidden until it has arrived.
    func landing(_ flight: ChatFlight?, _ carried: Bool) -> some View {
        opacity(carried ? 0 : 1)
            .onGeometryChange(for: CGRect?.self) { carried ? $0.frame(in: .global) : nil } action: { place in
                if let place { flight?.landing = place }
            }
    }
}

/// Draws the message on its way, over the page.
struct ChatFlightLayer: View {
    let flight: ChatFlight
    /// The page is on its way to the message. Until the message's place has come up to where the pill was, it waits there instead
    /// of diving after it; when a finger has the page, it goes wherever the page goes.
    let homing: Bool

    static func target(_ landing: CGRect?, from: CGRect, homing: Bool) -> CGRect {
        guard var place = landing else { return from }
        if homing { place.origin.y = min(place.minY, from.maxY - place.height) }
        return place
    }

    var body: some View {
        GeometryReader { space in
            if let message = flight.message {
                let origin = space.frame(in: .global).origin
                FlyingMessage(text: message.text, from: message.from.offsetBy(dx: -origin.x, dy: -origin.y), to: Self.target(flight.landing, from: message.from, homing: homing).offsetBy(dx: -origin.x, dy: -origin.y), progress: flight.progress)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct FlyingMessage: View {
    let text: String
    let from: CGRect
    let to: CGRect
    let progress: CGFloat

    private func between(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * progress }

    var body: some View {
        #if DEBUG
        if ChatStreamDemo.on { let _ = print("FLIGHT t=\(Int(CACurrentMediaTime() * 1000) % 100_000) p=\(Int(progress * 1000)) y=\(Int(between(from.midY, to.midY))) to=\(Int(to.midY))"); let _ = fflush(stdout) }
        #endif
        let shape = RoundedRectangle(cornerRadius: between(from.height / 2, min(22, to.height / 2)), style: .continuous)
        ZStack {
            shape.fill(Theme.background)
            shape.fill(Theme.fill)
            SuggestionWords(text: text)
                .frame(width: from.width, height: from.height)
                .scaleEffect(between(1, 1.3))
                .opacity(Double(1 - progress * 2.6))
            Text(text).font(.system(.body)).foregroundStyle(Theme.ink)
                .padding(.horizontal, 16).padding(.vertical, 11)
                .frame(width: to.width).fixedSize(horizontal: false, vertical: true)
                .scaleEffect(between(0.77, 1))
                .opacity(Double((progress - 0.22) / 0.5))
        }
        .frame(width: max(1, between(from.width, to.width)), height: max(1, between(from.height, to.height)))
        .clipShape(shape)
        .environment(\.layoutDirection, MarkdownInline.isRightToLeft(text) ? .rightToLeft : .leftToRight)
        .position(x: between(from.midX, to.midX), y: between(from.midY, to.midY))
    }
}
