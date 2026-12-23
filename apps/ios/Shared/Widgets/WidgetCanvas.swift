import SwiftUI
import WidgetKit
import ImageIO

/// Draws what a widget's `view` returned, with the system's own controls. The preview in a browser follows the same rules
/// (packages/ui/artifact-runtime/widget.tsx).
struct WidgetCanvas: View {
    let tree: JSON
    var size = "small"
    var pictures: [String: CGImage] = [:]
    /// Taps in the app's own preview; on the Home Screen a button carries an intent instead.
    var tap: ((String, JSON) -> Void)?
    var widget = ""

    static func onLockScreen(_ size: String) -> Bool { size == "rectangular" || size == "circular" }

    var body: some View {
        let margin: Double = tree["p"]["padding"] == .null && !Self.onLockScreen(size) ? 16 : 0
        NodeView(node: tree, root: true)
            .padding(margin)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .environment(\.widgetDrawing, WidgetDrawing(pictures: pictures, tap: tap, widget: widget))
    }
}

/// What lies behind it all: the outermost element's background.
struct WidgetGround: View {
    let tree: JSON
    @Environment(\.colorScheme) private var scheme
    var body: some View { Rectangle().fill(WidgetPaint.style(tree["p"]["background"] == .null ? "paper" : tree["p"]["background"], dark: scheme == .dark)) }
}

struct WidgetDrawing { var pictures: [String: CGImage] = [:]; var tap: ((String, JSON) -> Void)?; var widget = "" }
/// What an element passes on to those inside it.
struct WidgetType { var size = 15.0; var weight = Font.Weight.regular; var design = Font.Design.default }
private struct DrawingKey: EnvironmentKey { static var defaultValue: WidgetDrawing { WidgetDrawing() } }
private struct TypeKey: EnvironmentKey { static let defaultValue = WidgetType() }
extension EnvironmentValues {
    var widgetDrawing: WidgetDrawing { get { self[DrawingKey.self] } set { self[DrawingKey.self] = newValue } }
    var widgetType: WidgetType { get { self[TypeKey.self] } set { self[TypeKey.self] = newValue } }
}

enum WidgetPaint {
    private static let named: [String: (UInt32, UInt32)] = [
        "ink": (0x1C1B19, 0xF5F3EE), "muted": (0x6F6B64, 0xA8A39A), "accent": (0xC15F3C, 0xD97757), "paper": (0xFFFFFF, 0x1F1E1C),
        "red": (0xE5383B, 0xFF5A5F), "orange": (0xE8790C, 0xFF9F2E), "yellow": (0xE0A800, 0xFFD43B), "green": (0x2B9348, 0x4CCB6C), "mint": (0x00A99D, 0x5FE0D3), "teal": (0x0F8FA3, 0x4BC4D8), "blue": (0x0A78E6, 0x3D9BFF), "indigo": (0x5552D6, 0x7D7AFF), "purple": (0xA14AD0, 0xC77DFF), "pink": (0xE0326C, 0xFF5C93), "brown": (0x96714F, 0xB9936C), "gray": (0x8A8A8E, 0x98989D),
        "white": (0xFFFFFF, 0xFFFFFF), "black": (0x000000, 0x000000),
    ]

    static func color(_ value: JSON, dark: Bool) -> Color {
        if case .object = value { return color(dark ? value["dark"] : value["light"], dark: dark) }
        let name = value.string
        if name == "clear" { return .clear }
        if name == "faint" { return hex(dark ? 0xF5F3EE : 0x1C1B19, dark ? 0.16 : 0.12) }
        if let pair = named[name] { return hex(dark ? pair.1 : pair.0) }
        guard name.hasPrefix("#"), let number = UInt64(name.dropFirst(), radix: 16) else { return hex(dark ? 0xF5F3EE : 0x1C1B19) }
        return name.count == 9 ? hex(UInt32(number >> 8), Double(number & 0xFF) / 255) : hex(UInt32(number))
    }

    static func style(_ value: JSON, dark: Bool) -> AnyShapeStyle {
        if case .array(let colors) = value { return AnyShapeStyle(LinearGradient(colors: colors.map { color($0, dark: dark) }, startPoint: .top, endPoint: .bottom)) }
        return AnyShapeStyle(color(value, dark: dark))
    }

    private static func hex(_ value: UInt32, _ opacity: Double = 1) -> Color {
        Color(.sRGB, red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255, opacity: opacity)
    }
}

enum WidgetIcons {
    /// Apple's symbol for each name.
    static let symbols: [String: String] = {
        guard let url = Bundle(for: Token.self).url(forResource: "widget-icons", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }()
    private final class Token {}
}

private struct NodeView: View {
    let node: JSON
    var root = false
    @Environment(\.widgetDrawing) private var drawing
    @Environment(\.widgetType) private var type
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode

    private var p: JSON { node["p"] }
    private var kind: String { node["t"].string }
    private var dark: Bool { scheme == .dark }
    private var kids: [JSON] { node["c"].array }
    private func color(_ value: JSON, or name: String) -> Color { WidgetPaint.color(value == .null ? .string(name) : value, dark: dark) }

    /// What is written in this element, and in those inside it.
    private var own: WidgetType {
        var t = type
        if kind != "Ring", let size = p["size"].doubleOrNil { t.size = size }
        switch p["weight"].string { case "light": t.weight = .light; case "regular": t.weight = .regular; case "medium": t.weight = .medium; case "semibold": t.weight = .semibold; case "bold": t.weight = .bold; case "heavy": t.weight = .heavy; default: break }
        switch p["font"].string { case "rounded": t.design = .rounded; case "serif": t.design = .serif; case "mono": t.design = .monospaced; default: break }
        return t
    }
    private var font: Font { .system(size: own.size, weight: own.weight, design: own.design).monospacedDigit() }

    private var sides: (h: HorizontalAlignment, v: VerticalAlignment) {
        let words = p["align"].string.split(whereSeparator: { $0 == " " || $0 == "-" })
        return (words.contains("left") ? .leading : words.contains("right") ? .trailing : .center, words.contains("top") ? .top : words.contains("bottom") ? .bottom : .center)
    }
    private var alignment: Alignment { Alignment(horizontal: sides.h, vertical: sides.v) }
    private var gap: Double { p["gap"].doubleOrNil ?? 6 }
    private var grows: (w: Bool, h: Bool) { root ? (true, true) : (p["grow"].bool || p["grow"].string == "width", p["grow"].bool || p["grow"].string == "height") }

    var body: some View {
        framed
            .environment(\.widgetType, own)
            .modifier(Inked(color: ["Bar", "Ring", "Chart"].contains(kind) || p["color"] == .null ? (root ? color(.null, or: "ink") : nil) : color(p["color"], or: "ink")))
            .opacity(p["opacity"].doubleOrNil ?? 1)
            .privacySensitive(p["private"].bool)
            .modifier(Spoken(label: p["label"].stringOrNil, whole: ["Ring", "Bar", "Chart", "Icon", "Image"].contains(kind)))
    }

    /// Its room, and what lies behind it. On a tinted or clear Home Screen every colour becomes one: a full background
    /// would swallow what stands on it, so it only shimmers there.
    private var framed: some View {
        let pad = p["padding"], round = p["radius"].string == "round"
        let shape = RoundedRectangle(cornerRadius: CGFloat(round ? 999 : p["radius"].double), style: .continuous)
        let isRing = kind == "Ring", ownHeight = isRing || kind == "Bar"
        let width: CGFloat? = isRing ? nil : p["width"].doubleOrNil.map { CGFloat($0) }
        let height: CGFloat? = ownHeight ? nil : p["height"].doubleOrNil.map { CGFloat($0) }
        let wide: CGFloat? = grows.w ? .infinity : nil, tall: CGFloat? = grows.h ? .infinity : nil
        let clip: RoundedRectangle? = p["radius"] == .null || root ? nil : shape
        return element
            .padding(EdgeInsets(top: pad["top"].double, leading: pad["left"].double, bottom: pad["bottom"].double, trailing: pad["right"].double))
            .frame(width: width, height: height, alignment: alignment)
            .frame(maxWidth: wide, maxHeight: tall, alignment: alignment)
            .background { ground(shape) }
            .modifier(Clipped(shape: clip))
            .overlay { edge(shape) }
    }
    @ViewBuilder private func ground(_ shape: RoundedRectangle) -> some View {
        if !root, p["background"] != .null { shape.fill(WidgetPaint.style(p["background"], dark: dark)).opacity(mode == .fullColor ? 1 : 0.2) }
    }
    @ViewBuilder private func edge(_ shape: RoundedRectangle) -> some View {
        if p["border"] != .null { shape.strokeBorder(color(p["border"]["color"], or: "faint"), lineWidth: CGFloat(p["border"]["width"].double)) }
    }

    @ViewBuilder private var element: some View {
        switch kind {
        case "Text": words
        case "Time": moment
        case "Icon": Image(systemName: WidgetIcons.symbols[p["name"].string] ?? "circle").symbolVariant(p["fill"].bool ? .fill : .none).font(font).frame(height: CGFloat(own.size * 1.15))
        case "Image": picture
        case "Spacer": Spacer(minLength: CGFloat(p["min"].double))
        case "Divider": Rectangle().fill(faint).frame(maxWidth: .infinity).frame(height: 1)
        case "Bar": bar
        case "Ring": ring
        case "Chart": WidgetChart(p: p, tint: color(p["color"], or: "accent"), muted: color(.null, or: "muted"))
        default: holder
        }
    }

    @ViewBuilder private var holder: some View {
        switch kind {
        case "Grid": grid
        case "HStack": HStack(alignment: sides.v, spacing: gap) { children }
        case "ZStack": ZStack(alignment: alignment) { children }
        case "Button": button
        case "Link": link
        default: VStack(alignment: sides.h, spacing: gap) { children }
        }
    }

    private var faint: Color { color(.null, or: "faint") }
    private var most: Int? { p["lines"].doubleOrNil.map { max(1, Int($0)) } }

    private var words: some View {
        let fit = p["fit"].bool
        let limit: Int? = fit ? 1 : most
        let text = Text(p["text"].string).font(font).strikethrough(p["strike"].bool)
        return text.textCase(p["caps"].bool ? .uppercase : nil).lineLimit(limit).minimumScaleFactor(fit ? 0.4 : 1).multilineTextAlignment(textAlignment)
    }

    private var moment: some View {
        let style: Text.DateStyle = switch p["style"].string { case "timer": .timer; case "date": .date; case "time": .time; default: .relative }
        return Text(Date(timeIntervalSince1970: p["at"].double / 1000), style: style).font(font).lineLimit(most ?? 1).minimumScaleFactor(0.6).multilineTextAlignment(textAlignment)
    }

    private var bar: some View {
        let tint = color(p["color"], or: "accent"), part = share
        return Capsule().fill(color(p["track"], or: "faint"))
            .overlay { GeometryReader { box in Capsule().fill(tint).frame(width: box.size.width * part).widgetAccentable() } }
            .clipShape(Capsule()).frame(height: CGFloat(p["height"].doubleOrNil ?? 6))
    }

    private var ring: some View {
        let side = CGFloat(p["size"].doubleOrNil ?? 44), line = CGFloat(p["line"].doubleOrNil ?? 5)
        return ZStack {
            Circle().inset(by: line / 2).stroke(color(p["track"], or: "faint"), lineWidth: line)
            Circle().inset(by: line / 2).trim(from: 0, to: share).stroke(color(p["color"], or: "accent"), style: StrokeStyle(lineWidth: line, lineCap: .round)).rotationEffect(.degrees(-90)).widgetAccentable()
            children
        }.frame(width: side, height: side)
    }

    private var grid: some View {
        let columns = max(1, Int(p["columns"].doubleOrNil ?? 2)), kids = kids, rows = (kids.count + columns - 1) / columns
        return Grid(alignment: alignment, horizontalSpacing: gap, verticalSpacing: gap) {
            ForEach(0..<rows, id: \.self) { row in
                GridRow { ForEach(0..<columns, id: \.self) { column in cell(kids, row * columns + column) } }
            }
        }
    }
    @ViewBuilder private func cell(_ kids: [JSON], _ index: Int) -> some View {
        if index < kids.count { NodeView(node: kids[index]).frame(maxWidth: .infinity, alignment: alignment) } else { Color.clear.frame(maxWidth: .infinity).frame(height: 0) }
    }

    @ViewBuilder private var link: some View {
        let inside = HStack(alignment: sides.v, spacing: gap) { children }
        if let url = URL(string: p["url"].string), url.scheme == "https" { Link(destination: url) { inside } } else { inside }
    }

    private var children: some View { ForEach(kids.indices, id: \.self) { NodeView(node: kids[$0]) } }
    private var share: Double { min(1, max(0, p["value"].double)) }
    private var textAlignment: TextAlignment {
        switch p["textAlign"].stringOrNil ?? (sides.h == .leading ? "left" : sides.h == .trailing ? "right" : "") { case "center": .center; case "right": .trailing; case "left": .leading; default: .center }
    }

    /// All of a button takes the tap, so its room is made here, inside the label.
    @ViewBuilder private var button: some View {
        let pad = p["padding"]
        let label = HStack(alignment: sides.v, spacing: gap) { children }
            .frame(minWidth: p["width"].doubleOrNil.map { max(0, $0 - pad["left"].double - pad["right"].double) }, maxWidth: grows.w ? .infinity : nil, minHeight: p["height"].doubleOrNil.map { max(0, $0 - pad["top"].double - pad["bottom"].double) }, maxHeight: grows.h ? .infinity : nil, alignment: alignment)
            .contentShape(Rectangle())
        if let tap = drawing.tap { Button { tap(p["do"].string, p["with"]) } label: { label }.buttonStyle(.plain) }
        else { Button(intent: WidgetTap(widget: drawing.widget, action: p["do"].string, argument: p["with"].text)) { label }.buttonStyle(.plain) }
    }

    /// A photo stays a photo on a tinted Home Screen.
    @ViewBuilder private static func coloured(_ image: Image) -> some View {
        if #available(iOS 18, macOS 15, *) { image.widgetAccentedRenderingMode(.fullColor) } else { image }
    }
    @ViewBuilder private var picture: some View {
        if let image = drawing.pictures[p["url"].string] {
            Color.clear.overlay { Self.coloured(Image(decorative: image, scale: 1).resizable()).aspectRatio(contentMode: p["fit"].string == "contain" ? .fit : .fill) }
                .frame(minWidth: 0, maxWidth: p["width"] == .null ? .infinity : nil).clipped()
        } else { Rectangle().fill(faint) }
    }
}

private struct Inked: ViewModifier { let color: Color?; func body(content: Content) -> some View { if let color { content.foregroundStyle(color) } else { content } } }
private struct Clipped: ViewModifier { let shape: RoundedRectangle?; func body(content: Content) -> some View { if let shape { content.clipShape(shape) } else { content } } }
private struct Spoken: ViewModifier {
    let label: String?, whole: Bool
    func body(content: Content) -> some View {
        if let label { if whole { content.accessibilityElement(children: .ignore).accessibilityLabel(label) } else { content.accessibilityLabel(label) } } else { content }
    }
}

private struct WidgetChart: View {
    let p: JSON, tint: Color, muted: Color

    var body: some View {
        let values = p["values"].array.map(\.doubleOrNil), real = values.compactMap { $0 }, goal = p["goal"].doubleOrNil
        let kind = p["type"].stringOrNil ?? "bar", bars = kind == "bar", labels = p["labels"].array.map(\.string)
        let all = real + (goal.map { [$0] } ?? []) + (bars ? [0] : [])
        let top = all.max() ?? 1, low = all.min() ?? 0, span = top - low == 0 ? 1 : top - low
        VStack(spacing: 3) {
            GeometryReader { box in
                let w = box.size.width, h = box.size.height
                let y = { (v: Double) in bars ? h - (v - low) / span * h : h * 0.96 - (v - low) / span * h * 0.92 }
                let step = w / Double(max(1, bars ? values.count : values.count - 1))
                let points = values.enumerated().compactMap { i, v in v.map { CGPoint(x: Double(i) * step, y: y($0)) } }
                if bars {
                    ForEach(values.indices, id: \.self) { i in
                        if let v = values[i] {
                            let tall = max(1.5, abs(y(v) - y(0)))
                            RoundedRectangle(cornerRadius: min(4, step * 0.2), style: .continuous).fill(tint).opacity(p["highlight"] == .null || p["highlight"].int == i ? 1 : 0.35)
                                .frame(width: step * 0.7, height: tall).position(x: (Double(i) + 0.5) * step, y: min(y(v), y(0)) + tall / 2)
                        }
                    }
                } else if points.count > 1 {
                    let line = Path { $0.addLines(points) }
                    if kind == "area" { Path { path in path.addLines(points); path.addLine(to: CGPoint(x: points.last!.x, y: h)); path.addLine(to: CGPoint(x: points[0].x, y: h)); path.closeSubpath() }.fill(tint.opacity(0.18)) }
                    line.stroke(tint, style: StrokeStyle(lineWidth: p["line"].doubleOrNil ?? 2, lineCap: .round, lineJoin: .round))
                }
                if let goal { Path { $0.move(to: CGPoint(x: 0, y: y(goal))); $0.addLine(to: CGPoint(x: w, y: y(goal))) }.stroke(muted, style: StrokeStyle(lineWidth: 1, dash: [3, 3])) }
            }
            .widgetAccentable()
            if !labels.isEmpty {
                HStack(spacing: 0) { ForEach(labels.indices, id: \.self) { i in Text(labels[i]).font(.system(size: 10)).foregroundStyle(muted).lineLimit(1).minimumScaleFactor(0.6).frame(maxWidth: .infinity, alignment: bars ? .center : i == 0 ? .leading : i == labels.count - 1 ? .trailing : .center) } }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .frame(minHeight: 24)
        .accessibilityElement(children: .ignore)
    }
}

enum WidgetPictures {
    /// The pictures a drawing shows, each small enough for the little memory a widget has.
    static func load(_ tree: JSON, hosts: [String]) async -> [String: CGImage] {
        var addresses: [String] = []
        func walk(_ node: JSON) { if node["t"].string == "Image", !addresses.contains(node["p"]["url"].string) { addresses.append(node["p"]["url"].string) }; node["c"].array.forEach(walk) }
        walk(tree)
        return await withTaskGroup(of: (String, CGImage?).self) { group in
            for address in addresses.prefix(8) {
                group.addTask {
                    guard let url = WidgetWeb.allowed(address, hosts: hosts), let (data, status) = try? await WidgetWeb.get(URLRequest(url: url, timeoutInterval: 10)), status == 200, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return (address, nil) }
                    return (address, CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 600] as CFDictionary))
                }
            }
            var found: [String: CGImage] = [:]
            for await (address, image) in group { if let image { found[address] = image } }
            return found
        }
    }
}
