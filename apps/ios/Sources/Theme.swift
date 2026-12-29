import SwiftUI

/// Atelier's look on iPhone and iPad: the same warm paper, ink and clay as the desktop app (design/tokens), with the
/// system's own type (SF, and New York where a person chose it or a greeting stands) and iOS 26's glass for controls.
enum Theme {
    static let clay = Color(hex: 0xC6613F)
    static let clayBright = Color(hex: 0xD97757)
    static let background = Color.adaptive(light: 0xFCFCFB, dark: 0x151515, window: 0x1E1E1D)
    /// The list beside the page on an iPad.
    static let sidebar = Color.adaptive(light: 0xFAFAF8, dark: 0x111111)
    /// Behind lists and sidebars: a step away from the page.
    static let sunken = Color.adaptive(light: 0xF9F9F7, dark: 0x0B0B0B, window: 0x1E1E1D)
    static let surface = Color.adaptive(light: 0xFFFFFF, dark: 0x1A1A19, window: 0x2A2A29)
    /// What floats over the page: the message box, panels and popovers.
    static let raised = Color.adaptive(light: 0xFFFFFF, dark: 0x20201F, window: 0x2E2E2D)
    static let ink = Color.adaptive(light: 0x0B0B0B, dark: 0xF0EFEC)
    static let inkSecondary = Color.adaptive(light: 0x52514E, dark: 0xC3C2B7)
    static let inkMuted = Color.adaptive(light: 0x686762, dark: 0x9C9A94)
    static let hairline = Color.adaptive(light: 0x0B0B0B, lightAlpha: 0.10, dark: 0xFFFFFF, darkAlpha: 0.10)
    /// A person's own message, and quiet fills.
    static let fill = Color.adaptive(light: 0x0B0B0B, lightAlpha: 0.05, dark: 0xFFFFFF, darkAlpha: 0.05)
    /// A quiet button: a little stronger than `fill` in the dark, where 5% can't be told from the page.
    static let fillButton = Color.adaptive(light: 0x0B0B0B, lightAlpha: 0.05, dark: 0xFFFFFF, darkAlpha: 0.10)
    static let fillStrong = Color.adaptive(light: 0x0B0B0B, lightAlpha: 0.10, dark: 0xFFFFFF, darkAlpha: 0.15)
    /// Words and symbols that say something failed, worked, or needs care. `dangerFill` is what stands behind white words.
    static let danger = Color.adaptive(light: 0x8E2626, dark: 0xEC7E7E)
    static let dangerFill = Color(hex: 0xD03B3B)
    static let success = Color.adaptive(light: 0x006300, dark: 0x0CA30C)
    static let warning = Color.adaptive(light: 0x734500, dark: 0xDB9300)
    /// Behind a diff's added and removed lines.
    static let added = Color.adaptive(light: 0x1E9E3C, lightAlpha: 0.20, dark: 0x32D74B, darkAlpha: 0.20)
    static let removed = Color.adaptive(light: 0xCD2054, lightAlpha: 0.20, dark: 0xFF2C56, darkAlpha: 0.20)
    /// The yellow of a dot and of a warning's background: never words, which take `warning`.
    static let waiting = Color(hex: 0xFAB219)
    /// A reply nobody has opened yet: the desktop's blue.
    static let finished = Color(hex: 0x2A78D6)

    /// Debug builds launched with `--expand` open every fold, to look at what is inside.
    static var expandedForDemo: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("--expand")
        #else
        false
        #endif
    }

    /// Page widths on iPad: a conversation reads best at about 700 points.
    static let readingWidth: CGFloat = 700
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
    /// `window`: on an iPad, in the dark, what stands over the page (a sheet, a popover) is lighter than the page, as the system does it.
    static func adaptive(light: UInt32, lightAlpha: Double = 1, dark: UInt32, darkAlpha: Double = 1, window: UInt32? = nil) -> Color {
        Color(uiColor: UIColor { traits in
            if let window, traits.userInterfaceStyle == .dark, traits.userInterfaceLevel == .elevated, traits.userInterfaceIdiom == .pad { return UIColor(hex: window, alpha: darkAlpha) }
            return traits.userInterfaceStyle == .dark ? UIColor(hex: dark, alpha: darkAlpha) : UIColor(hex: light, alpha: lightAlpha)
        })
    }
}

private extension UIColor {
    convenience init(hex: UInt32, alpha: Double = 1) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

extension Font {
    /// What the assistant writes, in the person's chat font (Settings › General). The logo, greetings and page titles
    /// are New York whatever it is, as on the computer.
    @MainActor static func reading(_ style: Font.TextStyle = .body, weight: Font.Weight = .regular) -> Font {
        let scale = Theme.replyScale
        // The size set in iOS, times the account's own.
        let points = UIFont.preferredFont(forTextStyle: style.uiKit).pointSize * scale
        return switch ChatFont.shared.choice {
        case .sans, .system: scale == 1 ? .system(style, weight: weight) : .system(size: points, weight: weight)
        case .serif: scale == 1 ? .system(style, design: .serif, weight: weight) : .system(size: points, weight: weight, design: .serif)
        case .dyslexic: .custom("OpenDyslexic", size: UIFont.preferredFont(forTextStyle: style.uiKit, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)).pointSize * 0.94 * scale, relativeTo: style).weight(weight == .regular ? .regular : .bold)
        }
    }
    static func mono(_ style: Font.TextStyle = .footnote) -> Font { .system(style, design: .monospaced) }
}

private extension Font.TextStyle {
    var uiKit: UIFont.TextStyle {
        switch self {
        case .largeTitle: .largeTitle
        case .title: .title1
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .subheadline: .subheadline
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption1
        case .caption2: .caption2
        default: .body
        }
    }
}

/// The font replies are set in: the account's `appearance.chatFont`, kept on the device so the first screen has it too.
@MainActor @Observable final class ChatFont {
    enum Choice: String { case sans, serif, system, dyslexic }
    static let shared = ChatFont()
    private static let key = "chatFont"
    private(set) var choice = Choice(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .sans

    func take(_ value: String) {
        // A name from a newer server, or none from an older one, is the default.
        let next = Choice(rawValue: value) ?? .sans
        guard next != choice else { return }
        choice = next
        UserDefaults.standard.set(next.rawValue, forKey: Self.key)
    }
}

/// How large the conversation's text is: the account's `appearance.textSize`, kept on the device like the chat font. It comes on
/// top of the text size set in iOS.
@MainActor @Observable final class ReplySize {
    enum Choice: String { case s, m, l
        /// The computer's 14, 15 and 16 points, as a share of the middle one.
        var scale: CGFloat { switch self { case .s: 14.0 / 15; case .m: 1; case .l: 16.0 / 15 } }
    }
    static let shared = ReplySize()
    private static let key = "replySize"
    private(set) var choice = Choice(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .m

    func take(_ value: String) {
        let next = Choice(rawValue: value) ?? .m
        guard next != choice else { return }
        choice = next
        UserDefaults.standard.set(next.rawValue, forKey: Self.key)
    }
}

extension Theme {
    /// What a conversation's text sizes are multiplied by (Settings › General › Transcript text size). Reading it in a view's
    /// body keeps the view up to date when the choice changes.
    @MainActor static var replyScale: CGFloat { ReplySize.shared.choice.scale }
}

/// The clay rounded square with the palette mark: Atelier's icon.
struct AtelierMark: View {
    var size: CGFloat = 56
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.225, style: .continuous)
            .fill(LinearGradient(colors: [Color(hex: 0xDE8463), Color(hex: 0xC6613F)], startPoint: .top, endPoint: .bottom))
            .overlay(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous).stroke(.black.opacity(0.08), lineWidth: 0.5))
            .overlay(Image(systemName: "paintpalette.fill").font(.system(size: size * 0.46, weight: .regular)).foregroundStyle(Color(hex: 0xFBF8F2)))
            .frame(width: size, height: size)
            .shadow(color: Theme.clay.opacity(0.28), radius: size * 0.18, y: size * 0.07)
            .accessibilityHidden(true)
    }
}

/// A conversation's state at a glance: working (grey), waiting for an answer (yellow), stopped by an error (red), or a reply you haven't seen (blue).
struct StatusDot: View {
    enum Kind {
        case running, waiting, failed, finished
        var label: String {
            switch self {
            case .running: "Running"
            case .waiting: "Needs your attention"
            case .failed: "Stopped by an error"
            case .finished: "Finished"
            }
        }
        var color: Color {
            switch self {
            case .running: Theme.inkMuted
            case .waiting: Theme.waiting
            case .failed: Theme.dangerFill
            case .finished: Theme.finished
            }
        }
        var pulses: Bool { self == .running || self == .failed }
    }
    let kind: Kind
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        let pulses = kind.pulses && !still
        Circle()
            .fill(kind.color)
            .frame(width: 8, height: 8)
            .opacity(pulses && pulse ? 0.35 : 1)
            .animation(pulses ? .easeInOut(duration: 0.9).repeatForever(autoreverses: true) : .default, value: pulse)
            .onAppear { pulse = true }
            .accessibilityLabel(kind.label)
    }
}

/// A person's initial on clay, for the account button.
struct Avatar: View {
    let name: String
    var size: CGFloat = 30
    /// A fine light edge, so the circle holds its shape against any background.
    var ring = false
    var body: some View {
        Text(name.trimmingCharacters(in: .whitespaces).first.map { String($0).uppercased() } ?? "A")
            .font(.system(size: size * 0.46, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Theme.clay.gradient, in: Circle())
            .overlay(Circle().strokeBorder(.white.opacity(ring ? 0.35 : 0), lineWidth: 1))
            .shadow(color: Theme.clay.opacity(ring ? 0.28 : 0), radius: 5, y: 2)
            .contentShape(Circle())
            .accessibilityHidden(true)
    }
}

/// The main action: clay, full width, with a spinner while it works.
struct ClayButtonStyle: ButtonStyle {
    var busy = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            configuration.label
            if busy { ProgressView().tint(.white) }
        }
        .font(.system(.body, weight: .semibold))
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, minHeight: 50)
        .background(Theme.clay.opacity(enabled ? 1 : 0.38), in: Capsule())
        .scaleEffect(configuration.isPressed ? 0.985 : 1)
        .animation(.spring(duration: 0.2), value: configuration.isPressed)
        .pointer(Capsule(), on: enabled)
    }
}

/// A quiet second action beside the main one.
struct QuietButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.body, weight: .medium))
            .foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Theme.fillButton, in: Capsule())
            // One that can't be pressed now looks like it.
            .opacity(enabled ? 1 : 0.4)
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .animation(.spring(duration: 0.2), value: configuration.isPressed)
            .pointer(Capsule(), on: enabled)
    }
}

/// A rounded card on the page: the surface colour with a hairline, as the desktop's popovers.
struct CardBackground: ViewModifier {
    var radius: CGFloat = 20
    func body(content: Content) -> some View {
        content
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
    }
}
/// See `pointer(_:on:)`.
private struct PointerLight<S: Shape>: ViewModifier {
    let shape: S
    let on: Bool
    @State private var under = false
    func body(content: Content) -> some View {
        content
            .overlay { if under && on { shape.fill(Theme.ink.opacity(0.09)).allowsHitTesting(false).accessibilityHidden(true).transition(.opacity) } }
            .onHover { inside in withAnimation(.smooth(duration: 0.14)) { under = inside } }
            .hoverEffectDisabled()
    }
}

extension View {
    /// Lights up under a trackpad's pointer in the shape it is drawn in. The light is drawn by the button itself and not with
    /// the system's `hoverEffect`: that one lies above the whole screen, and stayed there, on top of the window the button had
    /// just opened, for as long as the pointer rested.
    func pointer<S: Shape>(_ shape: S, on: Bool = true) -> some View { modifier(PointerLight(shape: shape, on: on)) }

    /// The name of a button that shows only a symbol: read aloud, and shown when the pointer rests on it.
    func called(_ words: String, hint: String = "") -> some View {
        // The tooltip would be read aloud as the hint, too: the same words twice.
        help(words).accessibilityLabel(words).accessibilityHint(hint)
    }

    func card(radius: CGFloat = 20) -> some View { modifier(CardBackground(radius: radius)) }
}

extension View {
    /// A raised surface for the message box and the panels that replace it. It is solid on purpose: glass picks a light or a dark
    /// look from what is behind it, and over a moving conversation that showed as a flash of the other mode.
    func raisedBox(radius: CGFloat = 28) -> some View {
        self
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
            .shadow(color: .black.opacity(0.10), radius: 14, y: 4)
    }
}
