import SwiftUI
import UIKit

/// Keeps a conversation at its end while the reply grows. Lines arrive unevenly, and an animation started for each of them
/// cuts off the one before, which shows as little hops. Here one movement goes on for as long as there is a way to go: it
/// keeps its speed when the end moves on, and it never touches the page while a finger does.
@MainActor final class ChatPageFollower: NSObject {
    fileprivate(set) weak var scroll: UIScrollView? {
        didSet {
            guard scroll !== oldValue else { return }
            velocity = 0
            watching = scroll?.observe(\.contentOffset) { [weak self] _, _ in MainActor.assumeIsolated { self?.fingerMoved(); self?.look() } }
            growing = scroll?.observe(\.contentSize) { [weak self] _, _ in MainActor.assumeIsolated { self?.look() } }
            wake()
        }
    }
    var following = true { didSet { if following { wake() } else { stop() } } }
    /// Until then the page is being laid out: it is placed at its end, not moved there.
    var settled = Date.distantPast
    var reduceMotion = false
    /// A reply is on its way, so the end keeps moving.
    var live = false
    /// The person brought the page back to its end: it follows again.
    var cameHome: (() -> Void)?

    /// Told when the page comes to its end or leaves it. Read from the scroll view itself: SwiftUI's own report leaves out what
    /// the message box covers, and keeps to a wrong answer after the page was placed.
    var place: ((ChatPageEnd) -> Void)? { didSet { told = nil; look() } }
    private var told: ChatPageEnd?

    private var watching: NSKeyValueObservation?, growing: NSKeyValueObservation?
    /// Where the finger met the end of the page, until it goes back up.
    private var met: CGFloat?
    /// The finger let go and the page still glides by itself.
    private var gliding = false
    /// It was let go on its way to the end.
    private var homeward = false
    private var glideFrom: CGFloat = 0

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
        look()
        guard following, let scroll, !scroll.isTracking, !scroll.isDecelerating else { return }
        if Date.now < settled || reduceMotion { jump() }
        guard link == nil else { return }
        position = scroll.contentOffset.y
        start()
    }

    /// The keyboard moves the box: the page goes with it, step for step.
    func shift(by distance: CGFloat) {
        guard following, let scroll, !scroll.isTracking, Self.end(of: scroll) > Self.start(of: scroll) + 1 else { return }
        position = (link == nil ? scroll.contentOffset.y : position) + distance
        scroll.contentOffset.y = max(Self.start(of: scroll), position)
    }

    /// Outside the layout this may be called from, and as things are by then.
    private func look() {
        guard place != nil else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let scroll else { return }
            let now = ChatPageEnd(scroll)
            guard now != told else { return }
            told = now
            place?(now)
        }
    }

    private func jump() {
        guard let scroll else { return }
        velocity = 0
        scroll.contentOffset.y = Self.end(of: scroll)
    }

    private func stop() { link?.invalidate(); link = nil; velocity = 0; gliding = false }

    private func start() {
        guard link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    // MARK: back to the end by hand

    private func fingerMoved() {
        guard let scroll, scroll.isTracking else { return }
        let y = scroll.contentOffset.y
        if Self.end(of: scroll) - y < 2 { met = max(met ?? y, y) }
        else if let was = met, y < was - Self.near { met = nil }
    }

    func touched() { met = nil; gliding = false }

    /// The finger left the page. While a reply is on its way the end moves on, so where the page comes to rest says little: what
    /// counts is whether it was on its way there.
    func released() {
        guard live, let scroll else { return }
        // Upwards is away from the end, however near it still is.
        let speed = -scroll.panGestureRecognizer.velocity(in: scroll).y
        guard met != nil || speed > -120 else { return }
        homeward = met != nil || Self.reaches(distance: Self.end(of: scroll) - scroll.contentOffset.y, speed: speed)
        gliding = true; still = 0
        glideFrom = scroll.contentOffset.y; velocity = speed
        start()
    }

    /// Whether a page let go at this speed gets to its end by itself (it loses 0.2 % of its speed each millisecond).
    static func reaches(distance: CGFloat, speed: CGFloat) -> Bool { distance < near || speed > 0 && speed / 2 > distance - near }

    /// The moment to go over from gliding to following: when the glide is as fast as following would be from here, so that the one
    /// goes on where the other ends.
    static func joins(distance: CGFloat, speed: CGFloat, homeward: Bool, resting: Bool) -> Bool {
        distance <= 1 || speed > 0 && speed >= pace * distance || homeward && abs(speed) < 240 || resting && (homeward || distance < near)
    }

    private func glide(_ link: CADisplayLink, _ scroll: UIScrollView) {
        let y = scroll.contentOffset.y, away = Self.end(of: scroll) - y, resting = !scroll.isDecelerating
        let time = max(0.004, min(0.05, link.targetTimestamp - link.timestamp))
        still += 1
        // On the first frame the page may not have moved yet.
        if still > 1 { velocity = (y - glideFrom) / time }
        glideFrom = y
        if still > 1 || resting, Self.joins(distance: away, speed: velocity, homeward: homeward, resting: resting) {
            scroll.stopScrollingAndZooming()
            // Stopped this way its scroll bar would stay; this lets it fade.
            scroll.flashScrollIndicators()
            gliding = false; met = nil; still = 0
            position = y
            velocity = away > 0 ? min(max(0, velocity), Self.pace * away) : 0
            following = true
            cameHome?()
        } else if resting { stop() }
    }

    @objc private func tick(_ link: CADisplayLink) {
        if gliding {
            guard let scroll, scroll.window != nil, !scroll.isTracking else { stop(); return }
            glide(link, scroll)
            return
        }
        guard following, let scroll, scroll.window != nil, !scroll.isTracking, !scroll.isDecelerating else { stop(); return }
        let end = Self.end(of: scroll)
        // The page was moved by something else (the system keeps it inside its content).
        if abs(scroll.contentOffset.y - position) > 1 { position = scroll.contentOffset.y }
        let jumps = Date.now < settled || reduceMotion
        if jumps || abs(end - position) < 0.3 && abs(velocity) < 4 {
            if scroll.contentOffset.y != end { jump() }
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

    /// This close to its end the page is at its end. Anywhere above, it stays where the person left it.
    static let near: CGFloat = 4
    /// How fast following closes in on the end.
    static let pace: CGFloat = 18

    /// One step of a spring that settles without swinging, and doesn't run past an end it was moving towards.
    static func step(_ position: CGFloat, _ velocity: CGFloat, to end: CGFloat, after time: CGFloat, stiffness: CGFloat = pace) -> (CGFloat, CGFloat) {
        let away = position - end, pull = velocity + stiffness * away, fade = exp(-stiffness * time)
        let next = end + (away + pull * time) * fade
        if away < 0, next > end { return (end, 0) }
        return (next, (velocity - stiffness * pull * time) * fade)
    }
}

/// How close a page is to its end, counting what the message box covers.
struct ChatPageEnd: Equatable {
    /// The last lines are on the screen.
    let near: Bool
    /// The page stands at its very end.
    let reached: Bool

    @MainActor init(_ scroll: UIScrollView) {
        let left = ChatPageFollower.end(of: scroll) - scroll.contentOffset.y
        near = left < 56
        reached = left < ChatPageFollower.near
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
