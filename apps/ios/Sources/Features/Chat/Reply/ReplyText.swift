import SwiftUI
import UIKit

// The words of a reply. SwiftUI's own text can only be copied whole, has no menu of its own and can't put a chip or a
// formula in the middle of a line, so this is a text view that never scrolls and can't be edited: it selects word by
// word with "Reply" in its menu, shows citations as chips and code on a soft ground, and sets formulas in the line.

/// The colours the desktop gives a reply that the app's theme has no name for.
enum ReplyColors {
    static let link = UIColor(Color.adaptive(light: 0x184F95, dark: 0x6DA7EC))
    static var linkColor: Color { Color(uiColor: link) }
}

struct ReplyText: View {
    enum Role: Equatable { case body, heading(Int), quote, cell, header }
    let source: String
    var role = Role.body
    /// Where "Find in chat" counts this text.
    var findID = ""
    var line = 0

    @Environment(\.chatFind) private var find
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.fontResolutionContext) private var fontContext
    @Environment(\.openFile) private var openFile
    @Environment(\.openPane) private var openPane
    @Environment(\.replyContext) private var context
    @Environment(\.replyQuote) private var quote
    @Environment(\.openURL) private var openURL
    @State private var chip: ReplyChip?

    var body: some View {
        let font = Self.font(role)
        let resolved = font.resolve(in: fontContext).ctFont as UIFont
        ReplyTextView(content: content(resolved), quote: quote, hugs: role == .cell || role == .header) { tapped($0) }
            .alignmentGuide(.firstTextBaseline) { _ in resolved.ascender }
            .popover(item: $chip, attachmentAnchor: .rect(.rect(chip?.place ?? .zero))) { ReplySourceCard(page: $0.page, label: $0.label, store: context?.store) { openURL($0) }.presentationCompactAdaptation(.popover) }
            .accessibilityAddTraits(isHeading ? .isHeader : [])
            #if DEBUG
            .task { if Launch.value("--sub") == "source", source.contains("/covers"), let page = context?.sources.page("https://example.com/covers") { try? await Task.sleep(for: .seconds(1)); chip = ReplyChip(page: page, label: "example.com", place: CGRect(x: 60, y: 60, width: 80, height: 20)) } }
            #endif
    }

    private var isHeading: Bool { if case .heading = role { true } else { false } }

    private func content(_ font: UIFont) -> ReplyTextContent {
        let finding = find?.open == true && !findID.isEmpty ? find?.words ?? "" : ""
        let current = find?.current.flatMap { $0.block == findID && $0.line == line ? $0.nth : nil }
        let formulas = MathText.formulas(in: source).filter { ReplyDrawings.shared.drawing(.math($0, display: false, size: font.pointSize)) != nil }.count
        return ReplyTextContent(source: source, role: role, font: font, dark: scheme == .dark, find: finding, current: finding.isEmpty ? nil : current, root: openFile?.root, panes: openPane?.knows ?? [], formulas: formulas)
    }

    /// The desktop's sizes, relative to the text: headings a little larger and bold, table cells a little smaller.
    @MainActor static func font(_ role: Role) -> Font {
        switch role {
        case .heading(1): .reading(.title2, weight: .bold)
        case .heading(2): .reading(.title3, weight: .bold)
        case .heading: .reading(.headline, weight: .bold)
        case .header: .reading(.subheadline, weight: .medium)
        case .cell: .reading(.subheadline)
        default: .reading(.body)
        }
    }

    private func tapped(_ item: ReplyTextTap) {
        switch item {
        case .file(let path): openFile?.open(path)
        case .pane(let name): openPane?.open(name)
        case .web(let url): openURL(url)
        case .source(let url, let label, let place):
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            chip = ReplyChip(page: context?.sources.page(url.absoluteString) ?? ReplySource(url: url.absoluteString), label: label, place: place)
        }
    }
}

private struct ReplyChip: Identifiable {
    let page: ReplySource
    let label: String
    let place: CGRect
    var id: String { page.url }
}

/// What is known about a cited page: its site, its title, a line about it, and the way there.
struct ReplySourceCard: View {
    let page: ReplySource
    let label: String
    var store: AppStore?
    let open: (URL) -> Void
    @Environment(\.dismiss) private var dismiss
    /// What the server knows about a page of a well-known site (`links.card`): a repository's stars, a video's picture.
    @State private var card: JSON?

    private var site: String { ReplySources.site(page.url) ?? page.url }
    private var title: String {
        if let known = card?["title"].string, !known.isEmpty { return known }
        if !page.title.isEmpty { return page.title }
        let bare = label.lowercased().filter { !$0.isWhitespace }
        if bare != site, !site.split(separator: ".").contains(where: { $0 == bare }) { return label }
        return page.url.replacingOccurrences(of: #"^https?://(www\.)?"#, with: "", options: .regularExpression)
    }
    private var snippet: String { card.map { $0["text"].string }.flatMap { $0.isEmpty ? nil : $0 } ?? page.snippet }
    private var picture: UIImage? {
        guard let source = card?["picture"]["src"].string, let comma = source.firstIndex(of: ",") else { return nil }
        return Data(base64Encoded: String(source[source.index(after: comma)...])).flatMap(UIImage.init(data:))
    }

    private static let icons = ["star": "star", "fork": "arrow.triangle.branch", "issue": "smallcircle.filled.circle", "language": "chevron.left.forwardslash.chevron.right", "license": "scalemass", "updated": "clock", "download": "arrow.down.circle", "like": "heart", "view": "eye", "answer": "text.bubble", "comment": "text.bubble", "score": "hand.thumbsup", "person": "person", "price": "tag", "version": "tag", "tag": "tag"]

    var body: some View {
        let picture = picture, shape = card?["picture"]["shape"].string ?? ""
        Button { dismiss(); if let url = URL(string: page.url) { open(url) } } label: {
            VStack(alignment: .leading, spacing: 0) {
                if let picture, shape == "wide" {
                    Image(uiImage: picture).resizable().aspectRatio(contentMode: .fill).frame(width: 290, height: 163).clipped().accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Image(systemName: "globe").font(.caption2)
                        Text(site).font(.caption).lineLimit(1)
                        Spacer(minLength: 12)
                        if let state = card?["state"]["text"].string, !state.isEmpty { Text(state).font(.caption2.weight(.medium)).padding(.horizontal, 7).padding(.vertical, 2).overlay(Capsule().strokeBorder(Theme.inkMuted.opacity(0.5))) }
                        Image(systemName: "arrow.up.right").font(.caption2.weight(.semibold))
                    }.foregroundStyle(Theme.inkMuted)
                    HStack(spacing: 10) {
                        if let picture, shape != "wide" {
                            Image(uiImage: picture).resizable().aspectRatio(contentMode: .fill).frame(width: 36, height: 36).clipShape(RoundedRectangle(cornerRadius: shape == "avatar" ? 18 : 8)).accessibilityHidden(true)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(title).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(3).multilineTextAlignment(.leading)
                            if let by = card?["by"].string, !by.isEmpty { Text(by).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) }
                        }
                    }
                    if !snippet.isEmpty { Text(snippet).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(3).multilineTextAlignment(.leading) }
                    let facts = card?["facts"].array ?? []
                    if !facts.isEmpty {
                        LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)], alignment: .leading, spacing: 4) {
                            ForEach(Array(facts.enumerated()), id: \.offset) { _, fact in
                                HStack(spacing: 5) {
                                    Image(systemName: Self.icons[fact["kind"].string] ?? "tag").font(.caption2).frame(width: 14).accessibilityHidden(true)
                                    Text(fact["text"].string).font(.caption).lineLimit(1)
                                }.foregroundStyle(Theme.inkMuted)
                            }
                        }.padding(.top, 2)
                    }
                }.padding(14)
            }
            .frame(width: 290, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the page in your browser")
        // An older server has no such call: then the card says what the conversation knows.
        .task(id: page.url) {
            guard let answer = try? await store?.rpc.call("links.card", ["url": .string(page.url)]), !answer["card"]["title"].string.isEmpty else { return }
            withAnimation(.easeOut(duration: 0.15)) { card = answer["card"] }
        }
    }
}

// MARK: - The text view

enum ReplyTextTap { case file(String), pane(String), web(URL), source(URL, label: String, place: CGRect) }

/// Everything a text looks different for: it is built again only when one of these changes.
struct ReplyTextContent: Equatable {
    let source: String
    let role: ReplyText.Role
    let font: UIFont
    let dark: Bool
    var find = ""
    var current: Int?
    var root: String?
    var panes: Set<String> = []
    var formulas = 0
}

extension NSAttributedString.Key {
    /// The soft ground behind a run: "code" or "chip".
    static let replyGround = NSAttributedString.Key("atelierGround")
    /// What a run stands for when it is copied or quoted: a formula's source.
    static let replySource = NSAttributedString.Key("atelierSource")
}

enum ReplyTextBuilder {
    /// Links the reply made for files and panes travel under schemes of the app's own.
    static let fileScheme = "atelier-file", paneScheme = "atelier-pane", mathScheme = "atelier-math"

    static func url(_ scheme: String, _ value: String) -> URL { URL(string: "\(scheme):\(Data(value.utf8).base64EncodedString().replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "=", with: ""))") ?? URL(string: "\(scheme):")! }
    static func value(_ url: URL) -> String? {
        var text = url.absoluteString.split(separator: ":", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
        text = text.replacingOccurrences(of: "_", with: "/").replacingOccurrences(of: "-", with: "+")
        while text.count % 4 != 0 { text += "=" }
        return Data(base64Encoded: text).map { String(decoding: $0, as: UTF8.self) }
    }

    @MainActor static func build(_ content: ReplyTextContent) -> NSAttributedString {
        let traits = UITraitCollection(userInterfaceStyle: content.dark ? .dark : .light)
        let ink = UIColor(content.role == .quote ? Theme.inkSecondary : Theme.ink).resolvedColor(with: traits)
        let secondary = UIColor(Theme.inkSecondary).resolvedColor(with: traits)
        let link = ReplyColors.link.resolvedColor(with: traits)
        let text = MarkdownInline.attributed(content.source, formulas: true)
        let result = NSMutableAttributedString()

        for (target, range) in text.runs[\.link] {
            let label = String(text[range].characters)
            if let target, target.scheme == mathScheme {
                result.append(formula(value(target) ?? label, plain: label, content: content, ink: ink))
                continue
            }
            var place = target.flatMap { destination($0, label: label, content: content) }
            if case .source(let url)? = place, ReplySources.isWord(before: String(text[..<range.lowerBound].characters), after: String(text[range.upperBound...].characters)) { place = .link(url) }
            if case .source(let url)? = place {
                // A space at each end is the chip's own margin. No line breaks at it, nor in the chip (`ReplyLayoutManager`).
                let name = label.count > 26 ? String(label.prefix(25)).trimmingCharacters(in: .whitespaces) + "…" : label
                let small = UIFont.systemFont(ofSize: (content.font.pointSize * 0.76).rounded())
                result.append(NSAttributedString(string: "\u{00A0}" + name.replacingOccurrences(of: " ", with: "\u{00A0}") + "\u{00A0}", attributes: [.font: small, .foregroundColor: secondary, .link: url, .replyGround: "chip", .baselineOffset: content.font.pointSize * 0.06]))
                continue
            }
            for run in text[range].runs {
                let words = String(text[run.range].characters)
                let intent = run.inlinePresentationIntent ?? []
                var attributes: [NSAttributedString.Key: Any] = [.font: content.font, .foregroundColor: ink]
                if intent.contains(.code) {
                    attributes[.font] = UIFont.monospacedSystemFont(ofSize: content.font.pointSize * 0.875, weight: .regular)
                    attributes[.replyGround] = "code"
                    if place == nil, let root = content.root, ReplyPaths.looksLikePath(words), let path = ReplyPaths.inFolder(words, root: root) {
                        attributes[.link] = url(fileScheme, path)
                        attributes[.foregroundColor] = link
                    }
                } else {
                    var wanted = content.font.fontDescriptor.symbolicTraits
                    if intent.contains(.stronglyEmphasized) { wanted.insert(.traitBold) }
                    if intent.contains(.emphasized) { wanted.insert(.traitItalic) }
                    if wanted != content.font.fontDescriptor.symbolicTraits, let descriptor = content.font.fontDescriptor.withSymbolicTraits(wanted) { attributes[.font] = UIFont(descriptor: descriptor, size: content.font.pointSize) }
                }
                if intent.contains(.strikethrough) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
                if case .link(let url)? = place {
                    attributes[.link] = url
                    attributes[.foregroundColor] = link
                    attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue
                    attributes[.underlineColor] = link.withAlphaComponent(0.45)
                }
                if case .link(let url)? = place, url.scheme == paneScheme, run.range.lowerBound == range.lowerBound, let icon = UIImage(systemName: ReplySurface.panes[value(url)?.split(separator: "/").first.map(String.init) ?? ""]?.symbol ?? "rectangle.on.rectangle", withConfiguration: UIImage.SymbolConfiguration(font: content.font, scale: .small)) {
                    let mark = NSMutableAttributedString(attachment: NSTextAttachment(image: icon.withTintColor(link, renderingMode: .alwaysOriginal)))
                    mark.append(NSAttributedString(string: "\u{00A0}"))
                    mark.addAttributes([.link: url, .font: content.font, .replySource: ""], range: NSRange(location: 0, length: mark.length))
                    result.append(mark)
                }
                result.append(NSAttributedString(string: words, attributes: attributes))
            }
        }

        let paragraph = NSMutableParagraphStyle()
        let compact = content.role == .cell || content.role == .header
        paragraph.lineSpacing = compact ? 2 : isHeading(content.role) ? 2 : content.font.pointSize * 0.3
        let backwards = MarkdownInline.isRightToLeft(content.source)
        paragraph.baseWritingDirection = backwards ? .rightToLeft : .leftToRight
        paragraph.alignment = backwards ? .right : .left
        paragraph.lineBreakStrategy = .standard
        result.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: result.length))

        if !content.find.isEmpty {
            let plain = result.string
            for (nth, range) in ChatFind.ranges(of: content.find, in: plain).enumerated() {
                let place = NSRange(range, in: plain)
                result.addAttribute(.backgroundColor, value: UIColor(Theme.waiting).withAlphaComponent(nth == content.current ? 1 : 0.35), range: place)
                if nth == content.current { result.addAttribute(.foregroundColor, value: UIColor.black, range: place) }
            }
        }
        return result
    }

    private static func isHeading(_ role: ReplyText.Role) -> Bool { if case .heading = role { true } else { false } }

    enum Destination: Equatable { case link(URL), source(URL) }
    /// Where a link goes, or nil when nothing here can open it: then its words are plain words.
    static func destination(_ target: URL, label: String, content: ReplyTextContent) -> Destination? {
        let address = target.relativeString
        if address.hasPrefix("#pane/") {
            let pane = String(address.dropFirst(6))
            return content.panes.contains(pane.split(separator: "/").first.map(String.init) ?? pane) ? .link(url(paneScheme, pane)) : nil
        }
        switch target.scheme?.lowercased() {
        case "http", "https": return ReplySources.isSource(label, address) ? .source(target) : .link(target)
        case "mailto", "tel": return .link(target)
        default:
            guard let root = content.root, let path = ReplyPaths.link(address, root: root) else { return nil }
            return .link(url(fileScheme, path))
        }
    }

    /// A formula set by KaTeX once it is drawn; until then, and if it can't be, its Unicode reading.
    @MainActor private static func formula(_ tex: String, plain: String, content: ReplyTextContent, ink: UIColor) -> NSAttributedString {
        if let drawing = ReplyDrawings.shared.drawing(.math(tex, display: false, size: content.font.pointSize)) {
            let attachment = NSTextAttachment(image: drawing.image(ink))
            attachment.bounds = CGRect(x: 0, y: -drawing.depth, width: drawing.size.width, height: drawing.size.height)
            attachment.accessibilityLabel = plain
            let text = NSMutableAttributedString(attachment: attachment)
            text.addAttributes([.font: content.font, .replySource: "$\(tex)$"], range: NSRange(location: 0, length: text.length))
            return text
        }
        let italic = content.font.fontDescriptor.withSymbolicTraits(content.font.fontDescriptor.symbolicTraits.union(.traitItalic)).map { UIFont(descriptor: $0, size: content.font.pointSize) } ?? content.font
        return NSAttributedString(string: plain, attributes: [.font: italic, .foregroundColor: ink, .replySource: "$\(tex)$"])
    }

    /// A selection as text to copy or quote: chips without their margins, formulas as they were written.
    static func plain(_ text: NSAttributedString, _ range: NSRange) -> String {
        var result = ""
        text.enumerateAttributes(in: range) { attributes, place, _ in
            if let source = attributes[.replySource] as? String { result += source }
            else if attributes[.replyGround] as? String == "chip" { result += (text.string as NSString).substring(with: place).replacingOccurrences(of: "\u{00A0}", with: " ").trimmingCharacters(in: .whitespaces) }
            else { result += (text.string as NSString).substring(with: place) }
        }
        return result
    }
}

/// Draws the rounded grounds behind inline code and chips, and keeps a chip in one piece: it goes to the next line whole.
final class ReplyLayoutManager: NSLayoutManager, NSLayoutManagerDelegate {
    override init() { super.init(); delegate = self }
    required init?(coder: NSCoder) { fatalError("made in code only") }

    func layoutManager(_ layoutManager: NSLayoutManager, shouldBreakLineByWordBeforeCharacterAt index: Int) -> Bool {
        guard index > 0, let storage = textStorage, index < storage.length else { return true }
        guard storage.attribute(.replyGround, at: index, effectiveRange: nil) as? String == "chip" else { return true }
        var chip = NSRange()
        _ = storage.attribute(.link, at: index, longestEffectiveRange: &chip, in: NSRange(location: 0, length: storage.length))
        return index == chip.location
    }

    override func drawBackground(forGlyphRange glyphs: NSRange, at origin: CGPoint) {
        super.drawBackground(forGlyphRange: glyphs, at: origin)
        guard let storage = textStorage, let container = textContainers.first else { return }
        let characters = characterRange(forGlyphRange: glyphs, actualGlyphRange: nil)
        storage.enumerateAttribute(.replyGround, in: characters) { value, range, _ in
            guard let kind = value as? String, let font = storage.attribute(.font, at: range.location, effectiveRange: nil) as? UIFont else { return }
            let chip = kind == "chip"
            let offset = storage.attribute(.baselineOffset, at: range.location, effectiveRange: nil) as? CGFloat ?? 0
            let run = glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            enumerateLineFragments(forGlyphRange: run) { fragment, _, _, line, _ in
                let part = NSIntersectionRange(line, run)
                guard part.length > 0 else { return }
                let box = self.boundingRect(forGlyphRange: part, in: container)
                let baseline = fragment.minY + self.location(forGlyphAt: part.location).y
                let up = chip ? 3.0 : 1.5, across = chip ? 1.0 : 2.5
                let ground = CGRect(x: box.minX - across, y: baseline - offset - font.ascender - up + (chip ? 1 : 0), width: box.width + across * 2, height: font.ascender - font.descender + up * 2 - (chip ? 1 : 0)).offsetBy(dx: origin.x, dy: origin.y)
                UIColor(chip ? Theme.fillStrong : Theme.fill).setFill()
                UIBezierPath(roundedRect: ground, cornerRadius: chip ? ground.height / 2 : 4.5).fill()
            }
        }
    }
}

final class ReplyUITextView: UITextView {
    override func copy(_ sender: Any?) { UIPasteboard.general.string = ReplyTextBuilder.plain(attributedText, selectedRange) }

    /// A long press on words selects them. The menu around the whole reply opens from its margins and its "…" button.
    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        if recognizer is UILongPressGestureRecognizer, let view = recognizer.view, view !== self, !view.isDescendant(of: self) { return false }
        return super.gestureRecognizerShouldBegin(recognizer)
    }
}

struct ReplyTextView: UIViewRepresentable {
    let content: ReplyTextContent
    var quote: ReplyQuote?
    /// As wide as its words (a table's cell), rather than the whole column.
    var hugs = false
    let tap: (ReplyTextTap) -> Void
    /// A cell's widest line before it wraps.
    static let widestCell: CGFloat = 260

    func makeUIView(context: Context) -> ReplyUITextView {
        let storage = NSTextStorage(), layout = ReplyLayoutManager()
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        let view = ReplyUITextView(frame: .zero, textContainer: container)
        context.coordinator.storage = storage
        view.isEditable = false
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.clipsToBounds = false
        view.linkTextAttributes = [:]
        view.textDragInteraction?.isEnabled = false
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: ReplyUITextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.tap = tap
        coordinator.quote = quote
        guard coordinator.content != content else { return }
        // Words that only grow at the end keep a selection made before.
        let selected = view.selectedRange, grows = coordinator.content.map { content.source.hasPrefix($0.source) } ?? false
        coordinator.content = content
        coordinator.sizes = [:]
        view.attributedText = ReplyTextBuilder.build(content)
        if selected.length > 0, grows, NSMaxRange(selected) <= view.attributedText.length { view.selectedRange = selected }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: ReplyUITextView, context: Context) -> CGSize? {
        var width = proposal.width ?? .infinity
        if width <= 0 { return CGSize(width: 0, height: content.font.lineHeight) }
        if let known = context.coordinator.sizes[width] { return known }
        let asked = width
        if hugs { width = min(width, Self.widestCell) }
        let room = width.isFinite ? width : 10_000
        let fitted = uiView.sizeThatFits(CGSize(width: room, height: .greatestFiniteMagnitude))
        let natural = min(room, fitted.width.rounded(.up))
        let size = CGSize(width: hugs || !width.isFinite ? natural : width, height: fitted.height.rounded(.up))
        context.coordinator.sizes[asked] = size
        return size
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    @MainActor final class Coordinator: NSObject, UITextViewDelegate {
        var content: ReplyTextContent?
        var sizes: [CGFloat: CGSize] = [:]
        var storage: NSTextStorage?
        var tap: (ReplyTextTap) -> Void = { _ in }
        var quote: ReplyQuote?

        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case .link(let url) = textItem.content else { return nil }
            let range = textItem.range
            return UIAction { [weak self, weak textView] _ in
                guard let self, let textView, NSMaxRange(range) <= textView.attributedText.length else { return }
                switch url.scheme {
                case ReplyTextBuilder.fileScheme: if let path = ReplyTextBuilder.value(url) { tap(.file(path)) }
                case ReplyTextBuilder.paneScheme: if let pane = ReplyTextBuilder.value(url) { tap(.pane(pane)) }
                default:
                    if textView.attributedText.attribute(.replyGround, at: range.location, effectiveRange: nil) as? String == "chip" {
                        let glyphs = textView.layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
                        tap(.source(url, label: ReplyTextBuilder.plain(textView.attributedText, range), place: textView.layoutManager.boundingRect(forGlyphRange: glyphs, in: textView.textContainer)))
                    } else { tap(.web(url)) }
                }
            }
        }

        func textView(_ textView: UITextView, menuConfigurationFor textItem: UITextItem, defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? {
            guard case .link(let url) = textItem.content, url.scheme == ReplyTextBuilder.fileScheme || url.scheme == ReplyTextBuilder.paneScheme else { return UITextItem.MenuConfiguration(menu: defaultMenu) }
            guard url.scheme == ReplyTextBuilder.fileScheme, let path = ReplyTextBuilder.value(url) else { return nil }
            let whole = content?.root.map { ($0.hasSuffix("/") ? $0 : $0 + "/") + path } ?? path
            return UITextItem.MenuConfiguration(menu: UIMenu(children: [
                UIAction(title: "Open", image: UIImage(systemName: "doc")) { [weak self] _ in self?.tap(.file(path)) },
                UIAction(title: "Copy path", image: UIImage(systemName: "doc.on.doc")) { _ in UIPasteboard.general.string = whole },
                UIAction(title: "Copy relative path", image: UIImage(systemName: "doc.on.doc")) { _ in UIPasteboard.general.string = path },
                UIAction(title: "Copy name", image: UIImage(systemName: "textformat")) { _ in UIPasteboard.general.string = CodePath.name(path) },
            ]))
        }

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let quote, range.length > 0 else { return UIMenu(children: suggestedActions) }
            let reply = UIAction(title: "Reply", image: UIImage(systemName: "arrowshape.turn.up.left")) { [weak textView] _ in
                guard let textView, NSMaxRange(range) <= textView.attributedText.length else { return }
                quote.quote(ReplyTextBuilder.plain(textView.attributedText, range))
                textView.selectedRange = NSRange(location: 0, length: 0)
            }
            return UIMenu(children: [reply] + suggestedActions)
        }
    }
}
