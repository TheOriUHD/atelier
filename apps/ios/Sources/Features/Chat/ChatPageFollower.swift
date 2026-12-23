import SwiftUI
import UIKit

/// Keeps a conversation at its end while the reply grows. Lines arrive unevenly, and an animation started for each of them
/// cuts off the one before, which shows as little hops. Here one movement goes on for as long as there is a way to go: it
/// keeps its speed when the end moves on, and it never touches the page while a finger does.
@MainActor final class ChatPageFollower: NSObject {
    fileprivate(set) weak var scroll: UIScrollView? { didSet { if scroll !== oldValue { velocity = 0; wake() } } }
    var following = true { didSet { if following { wake() } else { stop() } } }
    /// Until then the page is being laid out: it is placed at its end, not moved there.
    var settled = Date.distantPast
    var reduceMotion = false

    private var link: CADisplayLink?
    /// Finer than the pixels the page can stand on.
    private var position: CGFloat = 0
    private var velocity: CGFloat = 0

    /// Frames in which there was nothing to do.
    private var still = 0

    /// Something changed its size: go on if the end is somewhere else now. The page is told of a new size before the scroll view
    /// has it, so the next few frames are looked at as well.
    func wake() {
        still = 0
        guard following, let scroll, !scroll.isTracking, !scroll.isDecelerating else { return }
        if Date.now < settled || reduceMotion { place() }
        guard link == nil else { return }
        position = scroll.contentOffset.y
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    /// The keyboard moves the box: the page goes with it, step for step.
    func shift(by distance: CGFloat) {
        guard following, let scroll, !scroll.isTracking, Self.end(of: scroll) > Self.start(of: scroll) + 1 else { return }
        position = (link == nil ? scroll.contentOffset.y : position) + distance
        scroll.contentOffset.y = max(Self.start(of: scroll), position)
    }

    private func place() {
        guard let scroll else { return }
        velocity = 0
        scroll.contentOffset.y = Self.end(of: scroll)
    }

    private func stop() { link?.invalidate(); link = nil; velocity = 0 }

    @objc private func tick(_ link: CADisplayLink) {
        guard following, let scroll, scroll.window != nil, !scroll.isTracking, !scroll.isDecelerating else { stop(); return }
        let end = Self.end(of: scroll)
        // The page was moved by something else (the system keeps it inside its content).
        if abs(scroll.contentOffset.y - position) > 1 { position = scroll.contentOffset.y }
        let jumps = Date.now < settled || reduceMotion
        if jumps || abs(end - position) < 0.3 && abs(velocity) < 4 {
            if scroll.contentOffset.y != end { place() }
            position = scroll.contentOffset.y; velocity = 0; still += 1
            if still > 6 { stop() }
            return
        }
        still = 0
        // From far away only the last stretch is a movement.
        position = max(position, end - scroll.bounds.height * 1.5)
        (position, velocity) = Self.step(position, velocity, to: end, after: min(0.05, link.targetTimestamp - link.timestamp))
        scroll.contentOffset.y = position
    }

    static func start(of scroll: UIScrollView) -> CGFloat { -scroll.adjustedContentInset.top }
    static func end(of scroll: UIScrollView) -> CGFloat {
        max(start(of: scroll), scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
    }

    /// One step of a spring that settles without swinging, and doesn't run past an end it was moving towards.
    static func step(_ position: CGFloat, _ velocity: CGFloat, to end: CGFloat, after time: CGFloat, stiffness: CGFloat = 18) -> (CGFloat, CGFloat) {
        let away = position - end, pull = velocity + stiffness * away, fade = exp(-stiffness * time)
        let next = end + (away + pull * time) * fade
        if away < 0, next > end { return (end, 0) }
        return (next, (velocity - stiffness * pull * time) * fade)
    }
}

/// Lies in the page and tells the follower which scroll view it is in.
struct ChatPageProbe: UIViewRepresentable {
    let follower: ChatPageFollower

    final class Probe: UIView {
        weak var follower: ChatPageFollower?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var view = superview
            while let above = view, !(above is UIScrollView) { view = above.superview }
            if let scroll = view as? UIScrollView { follower?.scroll = scroll }
        }
    }

    func makeUIView(context: Context) -> Probe {
        let probe = Probe()
        probe.follower = follower
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = false
        return probe
    }
    func updateUIView(_ probe: Probe, context: Context) { probe.follower = follower }
}
