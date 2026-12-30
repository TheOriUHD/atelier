import AppIntents
import SwiftUI
import WidgetKit

/// A widget the assistant made, placed on the Home Screen, the lock screen or a Mac's desktop.
struct MadeWidget: Widget {
    static var sizes: [WidgetFamily] {
        #if os(macOS)
        [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge]
        #else
        [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryRectangular, .accessoryCircular]
        #endif
    }
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: MadeWidgets.kind, intent: ChooseWidget.self, provider: MadeProvider()) { MadeEntryView(entry: $0) }
            .configurationDisplayName("Your widgets")
            .description("A widget Atelier made for you. Ask for one in a chat, then choose it here.")
            .supportedFamilies(Self.sizes)
            .contentMarginsDisabled()
    }
}

struct ChooseWidget: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Choose a widget"
    static let description = IntentDescription("The widget to show.")
    @Parameter(title: "Widget") var widget: MadeChoice?
}

struct MadeChoice: AppEntity {
    /// Shown while nothing is chosen, and that is what the widget does then.
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "The newest"
    static let defaultQuery = Choices()
    let id: String
    let title: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }

    struct Choices: EntityQuery {
        func suggestedEntities() async throws -> [MadeChoice] { await WidgetShelf.shared.list().map { MadeChoice(id: $0.id, title: $0.title) } }
        func entities(for ids: [String]) async throws -> [MadeChoice] {
            let known = await suggested()
            // One that can't be looked up now is still the one they chose.
            return ids.map { id in known.first { $0.id == id } ?? MadeChoice(id: id, title: "Widget") }
        }
        /// The newest: most often the one they just asked for.
        func defaultResult() async -> MadeChoice? { await suggested().first }
        private func suggested() async -> [MadeChoice] { (try? await suggestedEntities()) ?? [] }
    }
}

struct MadeEntry: TimelineEntry {
    enum Shows { case drawing(JSON, [String: CGImage]), words(String, String) }
    let date: Date
    var widget = ""
    let shows: Shows
}

struct MadeProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> MadeEntry { MadeEntry(date: .now, shows: .drawing(["t": "VStack", "p": [:], "c": []], [:])) }
    func snapshot(for choice: ChooseWidget, in context: Context) async -> MadeEntry { await entries(choice, context).0[0] }
    func timeline(for choice: ChooseWidget, in context: Context) async -> Timeline<MadeEntry> {
        let (entries, next) = await entries(choice, context)
        return Timeline(entries: entries, policy: .after(next))
    }

    static func name(_ family: WidgetFamily) -> String {
        switch family { case .systemSmall: "small"; case .systemMedium: "medium"; case .systemLarge: "large"; case .accessoryRectangular: "rectangular"; case .accessoryCircular: "circular"; default: "extraLarge" }
    }

    private func entries(_ choice: ChooseWidget, _ context: Context) async -> ([MadeEntry], Date) {
        let soon = Date.now.addingTimeInterval(15 * 60)
        func words(_ title: String, _ more: String) -> ([MadeEntry], Date) { ([MadeEntry(date: .now, shows: .words(title, more))], soon) }
        let shelf = WidgetShelf.shared
        if await shelf.signedOut { return words("Sign in", "Open Atelier and sign in to see your widgets.") }
        var chosen = choice.widget?.id
        if chosen == nil { chosen = await shelf.list().first?.id }
        guard let id = chosen else { return words("No widgets yet", "Ask for one in a chat in Atelier.") }
        let size = Self.name(context.family), room = context.displaySize
        guard let (widget, engine) = await shelf.ready(id, size: size, width: room.width, height: room.height) else { return words(choice.widget?.title ?? "Widget", "Your server can't be reached right now.") }
        guard let engine else { return words(widget.title, "This version has a mistake. Ask in its chat to correct it.") }
        do {
            let first = try await engine.view(WidgetShelf.context(widget, size: size, width: room.width, height: room.height))
            // Drawn again at the moments it names, and when a new day begins.
            let midnight = Calendar.current.nextDate(after: .now, matching: DateComponents(hour: 0, minute: 0, second: 1), matchingPolicy: .nextTime)
            let end = Date.now.addingTimeInterval(max(engine.refresh * 60, 15 * 60))
            let times = Set(first.times + [midnight].compactMap { $0 }).filter { $0 <= end.addingTimeInterval(24 * 3600) }.sorted().prefix(24)
            var trees = [(Date.now, first.tree)]
            for time in times { if let later = try? await engine.view(WidgetShelf.context(widget, size: size, width: room.width, height: room.height, at: time)) { trees.append((time, later.tree)) } }
            let pictures = await WidgetPictures.load(first.tree, hosts: engine.hosts)
            return (trees.map { MadeEntry(date: $0.0, widget: id, shows: .drawing($0.1, pictures)) }, engine.loads ? end : min(end.addingTimeInterval(3 * 3600), midnight ?? end))
        } catch { return words(widget.title, "This version has a mistake. Ask in its chat to correct it.") }
    }
}

struct MadeEntryView: View {
    let entry: MadeEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        let size = MadeProvider.name(family)
        switch entry.shows {
        case .drawing(let tree, let pictures):
            WidgetCanvas(tree: tree, size: size, pictures: pictures, widget: entry.widget)
                .containerBackground(for: .widget) { WidgetGround(tree: tree) }
        case .words(let title, let more):
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.7)
                if size != "circular" { Text(more).font(.footnote).foregroundStyle(.secondary) }
            }
            .padding(WidgetCanvas.onLockScreen(size) ? 0 : 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .containerBackground(for: .widget) { WidgetGround(tree: .null) }
        }
    }
}
