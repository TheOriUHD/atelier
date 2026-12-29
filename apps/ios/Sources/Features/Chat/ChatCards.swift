import SwiftUI
import MapKit
import AVFoundation
import NaturalLanguage

// The cards of the `Show` tool. The server looks everything up and keeps it with the result, so these only draw it.

struct ShownCardView: View {
    let step: ToolStep
    let running: Bool
    /// Puts words into the message box; the person sends them or not.
    let say: (String) -> Void
    private var shown: JSON { step.result?["shown"] ?? .null }
    private static let room: [String: CGFloat] = ["pictures": 208, "products": 288, "places": 320, "weather": 176, "quiz": 256, "sounds": 128, "timer": 224, "markup": 320, "recipe": 384, "trip": 448, "video": 128, "listen": 208]

    var body: some View {
        switch shown["kind"].string {
        case "pictures": PicturesCard(shown: shown)
        case "products": ProductsCard(shown: shown)
        case "sounds": SoundsCard(shown: shown, id: step.id)
        case "quiz": QuizCard(shown: shown, id: step.id, say: say)
        case "places": PlacesCard(shown: shown)
        case "weather": WeatherCard(shown: shown)
        case "timer": TimerCard(shown: shown, id: step.id)
        case "markup": MarkupCard(shown: shown)
        case "recipe": RecipeCard(shown: shown, id: step.id)
        case "trip": TripCard(shown: shown, id: step.id, say: say)
        case "video": VideosCard(shown: shown)
        case "listen": ListenCard(shown: shown, id: step.id)
        case "" where !step.finished && running:
            // About as tall as the card will be, so the text below moves little.
            RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.fill).frame(height: Self.room[step.call["input"]["kind"].string] ?? 160)
                .overlay { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Making a card").font(.footnote).foregroundStyle(Theme.inkMuted) } }
        case "": EmptyView()
        default: Label("This card needs a newer version of the app.", systemImage: "arrow.down.app").font(.footnote).foregroundStyle(Theme.inkMuted)
        }
    }
}

// MARK: - What the cards share

/// What a person did with a card, kept while the app runs: a list lets go of cards that scroll away.
@MainActor @Observable final class CardMemory {
    static let shared = CardMemory()
    var picks: [String: [Int]] = [:]
    var numbers: [String: Int] = [:]
    var trips: [String: [JSON]] = [:]
}

/// Celsius or Fahrenheit: the phone's own setting, until the person taps a temperature.
@MainActor @Observable final class CardDegrees {
    static let shared = CardDegrees()
    var fahrenheit = UnitTemperature(forLocale: .current, usage: .weather) == .fahrenheit
}

private struct CardFrame<Content: View>: View {
    var title: String = ""
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !title.isEmpty { Text(title).font(.headline).accessibilityAddTraits(.isHeader) }
            content
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).card(radius: 18)
    }
}

enum CardText {
    static func clock(_ seconds: Int) -> String {
        let (h, m, s) = (seconds / 3600, seconds % 3600 / 60, seconds % 60)
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
    /// An amount as a cook would say it: 1½, 0.3 kg, 335 g.
    static func amount(_ n: Double, unit: String) -> String {
        if n >= 100 { return String(Int((n / 5).rounded()) * 5) }
        if n >= 10 || (n >= 1 && abs(n - n.rounded()) < 0.05) { return String(Int(n.rounded())) }
        if ["g", "kg", "ml", "cl", "dl", "l", "mg"].contains(unit.lowercased()) { return short((n * 100).rounded() / 100) }
        let whole = Int(n + 0.02), rest = n - Double(whole)
        let parts: [(Double, String)] = [(0.25, "¼"), (1.0 / 3, "⅓"), (0.5, "½"), (2.0 / 3, "⅔"), (0.75, "¾")]
        if let part = parts.min(by: { abs($0.0 - rest) < abs($1.0 - rest) }), abs(part.0 - rest) < 0.07 { return (whole > 0 ? "\(whole)" : "") + part.1 }
        return short(max(0.1, (n * 10).rounded() / 10))
    }
    private static func short(_ n: Double) -> String { n == n.rounded() ? String(Int(n)) : String(n) }
    @MainActor static func temperature(_ celsius: Double) -> String { "\(Int((CardDegrees.shared.fahrenheit ? celsius * 9 / 5 + 32 : celsius).rounded()))°" }
    /// Metres a second as this person reads them.
    @MainActor static func wind(_ speed: Double) -> String { CardDegrees.shared.fahrenheit ? "\(Int((speed * 2.237).rounded())) mph" : "\(Int((speed * 3.6).rounded())) km/h" }
    static func day(_ date: String, long: Bool = false) -> String {
        guard let day = try? Date(date, strategy: .iso8601.year().month().day()) else { return date }
        var style = Date.FormatStyle(locale: Locale(identifier: "en_US")).weekday(long ? .wide : .abbreviated)
        style.timeZone = .gmt
        return long ? day.formatted(style.month(.abbreviated).day()) : day.formatted(style)
    }
    static func weekday(_ date: String) -> String {
        guard let day = try? Date(date, strategy: .iso8601.year().month().day()) else { return date }
        var style = Date.FormatStyle(locale: Locale(identifier: "en_US")).weekday(.wide)
        style.timeZone = .gmt
        return day.formatted(style)
    }
    static func sky(_ sky: String, night: Bool = false) -> (icon: String, word: String) {
        switch sky {
        case "clear": (night ? "moon.stars.fill" : "sun.max.fill", night ? "Clear night" : "Clear")
        case "partly": (night ? "cloud.moon.fill" : "cloud.sun.fill", "Partly cloudy")
        case "fog": ("cloud.fog.fill", "Fog")
        case "rain": ("cloud.rain.fill", "Rain")
        case "showers": ("cloud.sun.rain.fill", "Showers")
        case "sleet": ("cloud.sleet.fill", "Sleet")
        case "snow": ("cloud.snow.fill", "Snow")
        case "thunder": ("cloud.bolt.rain.fill", "Thunderstorms")
        default: ("cloud.fill", "Cloudy")
        }
    }
}

private struct SkyIcon: View {
    let sky: String
    var night = false
    var body: some View {
        let look = CardText.sky(sky, night: night)
        // Colours of its own: the system's coloured symbols have white clouds, which a light card swallows.
        let colors = tints
        Image(systemName: look.icon).symbolRenderingMode(.palette).foregroundStyle(colors.0, colors.1, colors.2).accessibilityLabel(look.word)
    }
    private var tints: (Color, Color, Color) {
        let cloud = Color(.systemGray2), sun = night ? Color.indigo : .yellow
        return switch sky {
        case "clear": (sun, sun, sun)
        case "partly": (cloud, sun, sun)
        case "showers": (cloud, sun, .cyan)
        case "thunder": (cloud, .yellow, .cyan)
        case "fog": (cloud, cloud, cloud)
        default: (cloud, .cyan, .cyan)
        }
    }
}

/// Only ordinary web addresses are opened: these come from the web and from the model.
private func web(_ text: String) -> URL? {
    guard let url = URL(string: text), url.scheme == "https" || url.scheme == "http" else { return nil }
    return url
}

/// A picture that fills its frame, cut to it.
private struct Cover: View {
    let photo: JSON
    var body: some View {
        Color.clear.overlay { BlobImage(blob: photo["blob"].string, mime: photo["mime"].string, corner: 0, fill: true) }.clipped().contentShape(Rectangle())
    }
}

private struct FullPhoto: Identifiable { let id = UUID(); let photo: JSON }

private struct PhotoCover: View {
    let photo: JSON
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            GeometryReader { room in
                BlobImage(blob: photo["blob"].string, mime: photo["mime"].string, maxHeight: room.size.height, maxWidth: room.size.width, corner: 0).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Button("Close", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly).font(.headline).foregroundStyle(.white).frame(width: 44, height: 44).background(.black.opacity(0.4), in: Circle()).keyboardShortcut(.escape, modifiers: []).padding()
        }
        .overlay(alignment: .bottom) {
            if let url = web(photo["url"].string) { Link(photo["site"].string.isEmpty ? "Open its page" : photo["site"].string, destination: url).font(.footnote).foregroundStyle(.white).padding(10).background(.black.opacity(0.5), in: Capsule()).padding(.bottom, 12) }
        }
    }
}

// MARK: - Pictures and products

private struct PicturesCard: View {
    let shown: JSON
    @State private var open: FullPhoto?
    @State private var split = 0.5

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !shown["title"].string.isEmpty { Text(shown["title"].string).font(.headline) }
            let rows = shown["rows"].array
            if shown["compare"].bool, rows.count == 2, let before = rows[0]["photos"].array.first, let after = rows[1]["photos"].array.first {
                compare(before, after, names: (rows[0]["name"].string, rows[1]["name"].string))
            } else {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(row["name"].string).font(.subheadline.weight(.medium))
                        if !row["note"].string.isEmpty { Text(row["note"].string).font(.footnote).foregroundStyle(Theme.inkSecondary) }
                        HStack(spacing: 6) {
                            ForEach(Array(row["photos"].array.enumerated()), id: \.offset) { _, photo in
                                Button { open = FullPhoto(photo: photo) } label: { Cover(photo: photo).frame(height: row["photos"].array.count == 1 ? 210 : 120).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)) }
                                    .buttonStyle(.plain).accessibilityLabel("\(row["name"].string), photo from \(photo["site"].string)")
                            }
                        }
                    }
                }
            }
        }
        .fullScreenCover(item: $open) { PhotoCover(photo: $0.photo) }
    }

    private func compare(_ before: JSON, _ after: JSON, names: (String, String)) -> some View {
        VStack(spacing: 6) {
            GeometryReader { room in
                ZStack(alignment: .leading) {
                    Cover(photo: after)
                    Cover(photo: before).mask(alignment: .leading) { Rectangle().frame(width: room.size.width * split) }
                    Rectangle().fill(.white).frame(width: 2).shadow(radius: 2).offset(x: room.size.width * split - 1)
                    Image(systemName: "arrow.left.and.right").font(.footnote.weight(.bold)).foregroundStyle(.black).frame(width: 34, height: 34).background(.white, in: Circle()).shadow(radius: 3).offset(x: room.size.width * split - 17)
                }
                .gesture(DragGesture(minimumDistance: 4).onChanged { split = min(1, max(0, $0.location.x / room.size.width)) })
            }
            .frame(height: 240).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            HStack { Text(names.0); Spacer(); Text(names.1) }.font(.footnote).foregroundStyle(Theme.inkSecondary)
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("\(names.0) and \(names.1), compared")
        .accessibilityValue("\(Int(split * 100)) percent").accessibilityAdjustableAction { split = min(1, max(0, split + ($0 == .increment ? 0.1 : -0.1))) }
    }
}

private struct ProductsCard: View {
    let shown: JSON
    @State private var open: FullPhoto?
    private var items: [JSON] { shown["items"].array }
    /// Every fact any of them has, in the order they come up: the same line in every column, to compare across.
    private var labels: [String] { ProductFacts.labels(items) }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !shown["title"].string.isEmpty { Text(shown["title"].string).font(.headline) }
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(Array(items.enumerated()), id: \.offset) { _, item in product(item) }
                }.scrollTargetLayout()
            }.scrollIndicators(.hidden).scrollTargetBehavior(.viewAligned)
        }
        .fullScreenCover(item: $open) { PhotoCover(photo: $0.photo) }
    }

    private func product(_ item: JSON) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            // The whole product on white, as a shop shows it.
            if items.contains(where: { $0["photo"] != .null }) {
                Color.white.frame(height: 150).overlay {
                    if item["photo"] != .null { BlobImage(blob: item["photo"]["blob"].string, mime: item["photo"]["mime"].string, maxHeight: 138, maxWidth: 184, corner: 0) } else { Image(systemName: "photo").foregroundStyle(.gray) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(alignment: .topLeading) { badge(item).padding(7) }
                .contentShape(Rectangle()).onTapGesture { if item["photo"] != .null { open = FullPhoto(photo: item["photo"]) } }
                .accessibilityElement(children: .ignore).accessibilityLabel("Photo of \(item["name"].string)").accessibilityAddTraits(.isButton).accessibilityHidden(item["photo"] == .null)
            } else if let first = items.first(where: { !$0["badge"].string.isEmpty }) {
                // Its room is kept in every column, so the names stand on one line.
                if item["badge"].string.isEmpty { badge(first).hidden() } else { badge(item) }
            }
            Text(item["name"].string).font(.subheadline.weight(.semibold)).lineLimit(2, reservesSpace: items.count > 1)
            if !item["price"].string.isEmpty { Text(item["price"].string).font(.title3.weight(.medium).monospacedDigit()) }
            ForEach(labels, id: \.self) { label in
                VStack(alignment: .leading, spacing: 1) {
                    Text(label).font(.caption).foregroundStyle(Theme.inkMuted)
                    Text(ProductFacts.value(item, label) ?? "–").font(.footnote).foregroundStyle(ProductFacts.value(item, label) == nil ? Theme.inkMuted : Theme.ink).lineLimit(1).minimumScaleFactor(0.8)
                }
            }
            if !item["note"].string.isEmpty { Text(item["note"].string).font(.footnote).foregroundStyle(Theme.inkSecondary) }
            if let url = web(item["url"].string) {
                Link(destination: url) { Label(item["shop"].string.isEmpty ? url.host() ?? "Open" : item["shop"].string, systemImage: "arrow.up.right").font(.footnote.weight(.medium)).lineLimit(1).frame(maxWidth: .infinity, minHeight: 36) }
                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous)).foregroundStyle(Theme.ink).padding(.top, 2)
            }
        }
        .padding(12).frame(width: 220, alignment: .topLeading).card(radius: 16)
    }

    @ViewBuilder private func badge(_ item: JSON) -> some View {
        if !item["badge"].string.isEmpty { Text(item["badge"].string).font(.caption.weight(.semibold)).foregroundStyle(Theme.background).lineLimit(1).padding(.horizontal, 9).padding(.vertical, 4).background(Theme.ink, in: Capsule()) }
    }
}

enum ProductFacts {
    static func labels(_ items: [JSON]) -> [String] {
        var labels: [String] = []
        for item in items { for fact in item["facts"].array where !labels.contains(fact["label"].string) { labels.append(fact["label"].string) } }
        return labels
    }
    static func value(_ item: JSON, _ label: String) -> String? { item["facts"].array.first { $0["label"].string == label }?["value"].stringOrNil }
}

// MARK: - Sounds

private struct SoundsCard: View {
    let shown: JSON
    let id: String
    @State private var memory = CardMemory.shared
    private var items: [JSON] { shown["items"].array }
    private var hidden: Bool { shown["blind"].bool && memory.numbers[id] == nil }

    var body: some View {
        CardFrame(title: shown["title"].string) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(hidden ? "Sound \(index + 1)" : item["name"].string).font(.subheadline.weight(.medium))
                        if memory.numbers[id] == index { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.success).accessibilityLabel("Your pick") }
                        Spacer()
                        if hidden { Button("Pick this") { memory.numbers[id] = index }.font(.footnote.weight(.medium)).tint(Theme.clay) }
                    }
                    SoundPlayer(item: item)
                }
            }
        }
    }
}

// MARK: - Quiz

private struct QuizCard: View {
    let shown: JSON
    let id: String
    let say: (String) -> Void
    @State private var memory = CardMemory.shared
    @State private var hinted = -1
    @State private var saving = false
    @State private var trouble: String?
    @Environment(\.replyContext) private var context
    private var questions: [JSON] { shown["questions"].array }
    private var picks: [Int] { memory.picks[id] ?? [] }
    private var at: Int { memory.numbers["\(id):at"] ?? 0 }

    var body: some View {
        CardFrame(title: shown["title"].string) {
            if at < questions.count {
                let question = questions[at], answer = question["answer"].int
                let picked = picks.count > at ? picks[at] : nil
                Text("\(at + 1) of \(questions.count)").font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit()
                Text(question["question"].string).font(.reading(.body, weight: .medium))
                ForEach(Array(question["options"].array.enumerated()), id: \.offset) { index, option in
                    let right = picked != nil && index == answer, wrong = picked == index && index != answer
                    Button { memory.picks[id] = picks + [index] } label: {
                        HStack { Text(option.string).multilineTextAlignment(.leading); Spacer(minLength: 8); if right || wrong { Image(systemName: right ? "checkmark" : "xmark").foregroundStyle(right ? Theme.success : Theme.danger).accessibilityLabel(right ? "Right" : "Wrong") } }
                            .font(.subheadline).foregroundStyle(Theme.ink).padding(12).background(right ? Theme.added : wrong ? Theme.removed : Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }.buttonStyle(.plain).disabled(picked != nil)
                }
                if picked == nil, !question["hint"].string.isEmpty {
                    if hinted == at { Text(question["hint"].string).font(.footnote).foregroundStyle(Theme.inkSecondary) }
                    else { Button("Hint", systemImage: "lightbulb") { withAnimation(.snappy) { hinted = at } }.font(.footnote.weight(.medium)).tint(Theme.inkSecondary).frame(minHeight: 32) }
                }
                if picked != nil {
                    if !question["why"].string.isEmpty { Text(question["why"].string).font(.footnote).foregroundStyle(Theme.inkSecondary) }
                    Button(at + 1 == questions.count ? "See result" : "Next") { memory.numbers["\(id):at"] = at + 1 }.buttonStyle(QuietButtonStyle())
                }
            } else {
                let missed = QuizResult.missed(picks, questions), right = questions.count - missed.count
                Text("\(right) of \(questions.count) right").font(.title3.weight(.semibold))
                ForEach(Array(missed.enumerated()), id: \.offset) { _, entry in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.question["question"].string).font(.subheadline)
                        Label(entry.question["options"].array[safe: entry.question["answer"].int]?.string ?? "", systemImage: "checkmark").font(.footnote).foregroundStyle(Theme.success)
                    }
                }
                if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.danger) }
                VStack(alignment: .leading, spacing: 8) {
                    Button("Put result in my message") { say(QuizResult.words(picks, questions, title: shown["title"].string)) }.buttonStyle(QuietButtonStyle())
                    if !missed.isEmpty, let store = context?.store {
                        if memory.numbers["\(id):practice"] == 1 { Label("They come back tomorrow", systemImage: "checkmark").font(.footnote).foregroundStyle(Theme.inkSecondary).frame(minHeight: 32) }
                        else { Button(saving ? "Saving…" : "Ask me these again") { practise(missed.map(\.question), store: store) }.buttonStyle(QuietButtonStyle()).disabled(saving) }
                    }
                    Button("Start over") { memory.picks[id] = []; memory.numbers["\(id):at"] = 0; hinted = -1 }.buttonStyle(QuietButtonStyle())
                }
            }
        }
    }

    private func practise(_ questions: [JSON], store: AppStore) {
        saving = true
        trouble = nil
        Task {
            defer { saving = false }
            let cards = questions.map { question -> JSON in
                var card: [String: JSON] = ["question": question["question"], "options": question["options"], "answer": question["answer"]]
                if !question["why"].string.isEmpty { card["why"] = question["why"] }
                if !shown["title"].string.isEmpty { card["topic"] = .string(String(shown["title"].string.prefix(120))) }
                return .object(card)
            }
            do { _ = try await store.rpc.call("practice.add", ["cards": .array(cards)]); memory.numbers["\(id):practice"] = 1 } catch { trouble = ChatError.text(error) }
        }
    }
}

enum QuizResult {
    static func missed(_ picks: [Int], _ questions: [JSON]) -> [(question: JSON, pick: Int)] { zip(picks, questions).filter { $0 != $1["answer"].int }.map { ($1, $0) } }
    static func words(_ picks: [Int], _ questions: [JSON], title: String) -> String {
        let missed = missed(picks, questions)
        let list = missed.map { "- \($0.question["question"].string) I said \($0.question["options"].array[safe: $0.pick]?.string ?? "nothing"); it is \($0.question["options"].array[safe: $0.question["answer"].int]?.string ?? "")." }
        return "I got \(questions.count - missed.count) of \(questions.count) right\(title.isEmpty ? "" : " in “\(title)”")." + (list.isEmpty ? "" : "\nMissed:\n" + list.joined(separator: "\n"))
    }
}

// MARK: - Maps

private struct Stop: Identifiable {
    let id: Int
    let json: JSON
    var at: CLLocationCoordinate2D { .init(latitude: json["lat"].double, longitude: json["lon"].double) }
}

private struct StopMap: View {
    let stops: [Stop]
    var route = false
    @Binding var chosen: Int?
    @State private var camera: MapCameraPosition = .automatic
    var body: some View {
        Map(position: $camera, selection: $chosen) {
            if route, stops.count > 1 { MapPolyline(coordinates: stops.map(\.at)).stroke(Theme.clay, style: StrokeStyle(lineWidth: 3, lineCap: .round, dash: [1, 7])) }
            ForEach(stops) { stop in Marker(stop.json["name"].string, monogram: Text("\(stop.id + 1)"), coordinate: stop.at).tint(Theme.clay).tag(stop.id) }
        }
        .frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .onChange(of: chosen) { _, index in
            guard let index, let stop = stops.first(where: { $0.id == index }) else { return }
            withAnimation { camera = .region(MKCoordinateRegion(center: stop.at, latitudinalMeters: 700, longitudinalMeters: 700)) }
        }
    }
}

private struct StopRow: View {
    let stop: Stop
    let chosen: Bool
    let choose: () -> Void
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button(action: choose) {
                HStack(alignment: .top, spacing: 10) {
                    Text("\(stop.id + 1)").font(.footnote.weight(.semibold)).foregroundStyle(.white).frame(width: 22, height: 22).background(Theme.clay, in: Circle())
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            if !stop.json["time"].string.isEmpty { Text(stop.json["time"].string).foregroundStyle(Theme.inkSecondary).monospacedDigit() }
                            Text(stop.json["name"].string).fontWeight(.medium)
                        }.font(.subheadline)
                        if !stop.json["note"].string.isEmpty { Text(stop.json["note"].string).font(.footnote).foregroundStyle(Theme.inkSecondary) }
                        if !stop.json["address"].string.isEmpty { Text(stop.json["address"].string).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) }
                    }.multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityAddTraits(chosen ? .isSelected : [])
            Menu {
                Button("Directions", systemImage: "arrow.triangle.turn.up.right.diamond") { StopMaps.open([stop]) }
                if let url = web(stop.json["url"].string) { Link(destination: url) { Label("Website", systemImage: "safari") } }
            } label: { Image(systemName: "ellipsis").foregroundStyle(Theme.inkMuted).frame(width: 36, height: 36) }.called("More for \(stop.json["name"].string)")
        }
    }
}

@MainActor private enum StopMaps {
    /// Apple Maps with the way there, through every stop in order.
    static func open(_ stops: [Stop]) {
        let items = stops.map { stop in
            let item = MKMapItem(location: CLLocation(latitude: stop.at.latitude, longitude: stop.at.longitude), address: nil)
            item.name = stop.json["name"].string
            return item
        }
        MKMapItem.openMaps(with: items, launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }
}

private struct PlacesCard: View {
    let shown: JSON
    @State private var chosen: Int?
    private var stops: [Stop] { shown["items"].array.enumerated().map { Stop(id: $0, json: $1) } }
    var body: some View {
        CardFrame(title: shown["title"].string) {
            StopMap(stops: stops, chosen: $chosen)
            ForEach(stops) { stop in StopRow(stop: stop, chosen: chosen == stop.id) { chosen = stop.id } }
        }
    }
}

// MARK: - Trip

private struct TripCard: View {
    let shown: JSON
    let id: String
    let say: (String) -> Void
    @State private var memory = CardMemory.shared
    @State private var day = 0
    @State private var chosen: Int?
    private var days: [JSON] { memory.trips[id] ?? shown["days"].array }
    private var stops: [Stop] { days.indices.contains(day) ? days[day]["stops"].array.enumerated().map { Stop(id: $0, json: $1) } : [] }
    private func name(_ index: Int) -> String { let date = days[index]["date"].string; return date.isEmpty ? "Day \(index + 1)" : CardText.day(date, long: true) }

    var body: some View {
        CardFrame(title: shown["title"].string) {
            HStack {
                if days.count > 1 {
                    Menu { ForEach(days.indices, id: \.self) { index in Button(name(index)) { day = index; chosen = nil } } } label: { Label(name(day), systemImage: "chevron.up.chevron.down").font(.subheadline.weight(.medium)) }.tint(Theme.ink)
                } else { Text(name(day)).font(.subheadline.weight(.medium)) }
                Spacer()
                let weather = days[day]["weather"]
                if weather != .null { HStack(spacing: 5) { SkyIcon(sky: weather["sky"].string); Text(CardText.temperature(weather["max"].double)); Text(CardText.temperature(weather["min"].double)).foregroundStyle(Theme.inkMuted) }.font(.subheadline.monospacedDigit()) }
            }
            StopMap(stops: stops, route: true, chosen: $chosen).id(day)
            ForEach(stops) { stop in
                StopRow(stop: stop, chosen: chosen == stop.id) { chosen = stop.id }
                    .draggable(String(stop.id)) { Text(stop.json["name"].string).padding(10).background(Theme.surface, in: Capsule()) }
                    .dropDestination(for: String.self) { items, _ in
                        guard let from = items.first.flatMap(Int.init) else { return false }
                        move(from, to: stop.id); return true
                    }
                    .accessibilityAction(named: "Move up") { move(stop.id, to: stop.id - 1) }
                    .accessibilityAction(named: "Move down") { move(stop.id, to: stop.id + 1) }
            }
            HStack {
                if stops.count > 1 { Button("Whole route", systemImage: "location") { StopMaps.open(stops) } }
                if days.contains(where: { !$0["date"].string.isEmpty }), let file = TripPlan.file(title: shown["title"].string, days: days) { ShareLink(item: file) { Label("Calendar", systemImage: "calendar.badge.plus") } }
                if memory.trips[id] != nil { Button("Tell Atelier", systemImage: "text.bubble") { say(changes) } }
            }.buttonStyle(QuietButtonStyle()).font(.footnote).lineLimit(1)
        }
    }

    private var changes: String { "I changed the order:\n" + days.indices.map { "- \(name($0)): \(days[$0]["stops"].array.map { $0["name"].string }.joined(separator: ", "))" }.joined(separator: "\n") }
    private func move(_ from: Int, to: Int) {
        let before = days[day]["stops"].array
        let after = TripPlan.move(before, from: from, to: to)
        guard after != before else { return }
        var all = days
        guard case .object(var object) = all[day] else { return }
        object["stops"] = .array(after); all[day] = .object(object)
        withAnimation { memory.trips[id] = all; chosen = nil }
    }
}

enum TripPlan {
    /// The stops with one moved. The times stay where they were: the first stop is still at nine.
    static func move(_ stops: [JSON], from: Int, to: Int) -> [JSON] {
        guard from != to, stops.indices.contains(from), stops.indices.contains(to) else { return stops }
        var next = stops
        next.insert(next.remove(at: from), at: to)
        return next.enumerated().map { index, stop in
            guard case .object(var object) = stop else { return stop }
            object["time"] = stops[index]["time"].string.isEmpty ? nil : stops[index]["time"]
            return .object(object)
        }
    }

    /// An iCalendar text: a stop with a time takes until the next one (at most two hours), one without is for the whole day.
    static func calendar(title: String, days: [JSON], now: Date = .now) -> String {
        func safe(_ text: String) -> String { text.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ";", with: "\\;").replacingOccurrences(of: ",", with: "\\,").replacingOccurrences(of: "\n", with: "\\n").replacingOccurrences(of: "\r", with: "") }
        func minutes(_ time: String) -> Int? { let p = time.split(separator: ":").compactMap { Int($0) }; return p.count == 2 ? p[0] * 60 + p[1] : nil }
        let stamp = now.formatted(.iso8601.dateSeparator(.omitted).timeSeparator(.omitted))
        var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Atelier//Trip//EN", "X-WR-CALNAME:\(safe(title))"]
        for (d, day) in days.enumerated() where !day["date"].string.isEmpty {
            let date = day["date"].string.replacingOccurrences(of: "-", with: ""), stops = day["stops"].array
            func clock(_ m: Int) -> String { "\(date)T" + String(format: "%02d%02d00", m / 60, m % 60) }
            for (i, stop) in stops.enumerated() {
                lines += ["BEGIN:VEVENT", "UID:\(date)-\(d)-\(i)-\(abs(Int(stop["lat"].double * 10_000)))@atelierhq.dev", "DTSTAMP:\(stamp)"]
                if let from = minutes(stop["time"].string) {
                    let next = stops.dropFirst(i + 1).lazy.compactMap { minutes($0["time"].string) }.first ?? .max
                    lines += ["DTSTART:\(clock(from))", "DTEND:\(clock(min(from + 120, 24 * 60 - 1, next > from ? next : .max)))"]
                } else { lines.append("DTSTART;VALUE=DATE:\(date)") }
                lines.append("SUMMARY:\(safe(stop["name"].string))")
                if !stop["address"].string.isEmpty { lines.append("LOCATION:\(safe(stop["address"].string))") }
                if !stop["note"].string.isEmpty { lines.append("DESCRIPTION:\(safe(stop["note"].string))") }
                lines.append("END:VEVENT")
            }
        }
        return (lines + ["END:VCALENDAR", ""]).joined(separator: "\r\n")
    }

    static func file(title: String, days: [JSON]) -> URL? {
        let name = title.filter { $0.isLetter || $0.isNumber || $0 == " " || $0 == "-" }.trimmingCharacters(in: .whitespaces)
        let url = FileManager.default.temporaryDirectory.appending(path: "\(name.isEmpty ? "Trip" : name).ics")
        do { try Data(calendar(title: title.isEmpty ? "Trip" : title, days: days).utf8).write(to: url); return url } catch { return nil }
    }
}

// MARK: - Weather

private struct TightLabel: LabelStyle { func makeBody(configuration: Configuration) -> some View { HStack(spacing: 3) { configuration.icon; configuration.title } } }

private struct WeatherCard: View {
    let shown: JSON
    @State private var chosen = 0
    @State private var degrees = CardDegrees.shared
    private var days: [JSON] { shown["days"].array }
    var body: some View {
        CardFrame {
            HStack(spacing: 12) {
                let now = shown["now"]
                SkyIcon(sky: now["sky"].string, night: now["night"].bool).font(.system(size: 34))
                VStack(alignment: .leading) { Text(shown["place"].string).font(.headline); HStack(spacing: 8) { Text(CardText.sky(now["sky"].string, night: now["night"].bool).word); if now["wind"] != .null { Label(CardText.wind(now["wind"].double), systemImage: "wind").labelStyle(TightLabel()).accessibilityLabel("Wind \(CardText.wind(now["wind"].double))") } }.font(.footnote).foregroundStyle(Theme.inkSecondary) }
                Spacer()
                Button { degrees.fahrenheit.toggle() } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 1) { Text(CardText.temperature(now["temperature"].double)).font(.system(size: 36, weight: .light)); Text(degrees.fahrenheit ? "F" : "C").font(.subheadline).foregroundStyle(Theme.inkMuted) }.monospacedDigit().contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityHint("Shows it in \(degrees.fahrenheit ? "Celsius" : "Fahrenheit")")
            }
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(days.indices, id: \.self) { index in
                        Button { chosen = index } label: {
                            VStack(spacing: 6) {
                                Text(index == 0 ? "Today" : CardText.day(days[index]["date"].string)).font(.footnote).foregroundStyle(Theme.inkSecondary)
                                SkyIcon(sky: days[index]["sky"].string).font(.title3).frame(height: 24)
                                Text(CardText.temperature(days[index]["max"].double)).font(.subheadline.weight(.medium))
                                Text(CardText.temperature(days[index]["min"].double)).font(.footnote).foregroundStyle(Theme.inkMuted)
                            }.monospacedDigit().frame(width: 58).padding(.vertical, 8).background(chosen == index ? Theme.fill : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }.buttonStyle(.plain).accessibilityAddTraits(chosen == index ? .isSelected : [])
                    }
                }
            }.scrollIndicators(.hidden)
            if days.indices.contains(chosen), !days[chosen]["hours"].array.isEmpty {
                Divider()
                ScrollView(.horizontal) {
                    HStack(spacing: 16) {
                        ForEach(Array(days[chosen]["hours"].array.enumerated()), id: \.offset) { _, hour in
                            VStack(spacing: 5) { Text(hour["time"].string).foregroundStyle(Theme.inkMuted); SkyIcon(sky: hour["sky"].string, night: hour["night"].bool).frame(height: 18); Text(CardText.temperature(hour["temperature"].double)); if days[chosen]["hours"].array.contains(where: { $0["rain"].double >= 0.1 }) { Text(hour["rain"].double >= 0.1 ? String(format: "%.1f", hour["rain"].double) : " ").font(.caption2).foregroundStyle(ReplyColors.linkColor).accessibilityLabel(hour["rain"].double >= 0.1 ? String(format: "%.1f millimetres of rain", hour["rain"].double) : "") } }.font(.footnote.monospacedDigit())
                        }
                    }
                }.scrollIndicators(.hidden)
            }
            HStack(spacing: 4) {
                if days.indices.contains(chosen), days[chosen]["rain"].double >= 0.1 { Text("\(days[chosen]["rain"].double.formatted(.number.precision(.fractionLength(0...1)))) mm on \(CardText.weekday(days[chosen]["date"].string)) ·") }
                Link("Forecast from MET Norway", destination: URL(string: "https://www.yr.no")!)
            }.font(.caption2).foregroundStyle(Theme.inkMuted)
        }
    }
}

// MARK: - Timers

/// Timers go by the clock, so one is right again after the phone was locked, and a notification rings when it ends then.
@MainActor @Observable final class CardTimers {
    static let shared = CardTimers()
    struct Clock { var startedAt: Date?; var before: TimeInterval = 0; var step = 0 }
    private(set) var clocks: [String: Clock] = [:]
    private var watch: [String: Task<Void, Never>] = [:]

    func elapsed(_ id: String, now: Date = .now) -> TimeInterval { let c = clocks[id]; return (c?.before ?? 0) + (c?.startedAt.map { now.timeIntervalSince($0) } ?? 0) }
    func running(_ id: String) -> Bool { clocks[id]?.startedAt != nil }

    static func place(_ steps: [Int], _ elapsed: TimeInterval) -> (index: Int, left: Int) {
        var rest = elapsed
        for (index, seconds) in steps.enumerated() { if rest < Double(seconds) { return (index, Int((Double(seconds) - rest).rounded(.up))) }; rest -= Double(seconds) }
        return (steps.count, 0)
    }

    func start(_ id: String, steps: [Int], name: String) {
        let total = Double(steps.reduce(0, +))
        var clock = clocks[id] ?? Clock()
        if clock.before >= total { clock.before = 0 }
        clock.startedAt = .now
        clock.step = Self.place(steps, clock.before).index
        clocks[id] = clock
        PhoneNotices.ring(id: "timer:\(id)", title: name, in: total - clock.before)
        watch[id]?.cancel()
        watch[id] = Task {
            while !Task.isCancelled, running(id) {
                try? await Task.sleep(for: .milliseconds(200))
                guard !Task.isCancelled else { return }
                let index = Self.place(steps, elapsed(id)).index
                if index != clocks[id]?.step { clocks[id]?.step = index; AudioServicesPlayAlertSound(1005) }
                if index >= steps.count { halt(id, at: total); return }
            }
        }
        UIApplication.shared.isIdleTimerDisabled = true
    }
    func pause(_ id: String) { halt(id, at: elapsed(id)) }
    func go(_ id: String, to elapsed: TimeInterval, steps: [Int], name: String) { let on = running(id); halt(id, at: elapsed); if on, elapsed < Double(steps.reduce(0, +)) { start(id, steps: steps, name: name) } }
    private func halt(_ id: String, at elapsed: TimeInterval) {
        watch[id]?.cancel(); watch[id] = nil
        clocks[id] = Clock(startedAt: nil, before: elapsed)
        PhoneNotices.cancel("timer:\(id)")
        if !clocks.values.contains(where: { $0.startedAt != nil }) { UIApplication.shared.isIdleTimerDisabled = false }
    }
}

private struct TimerCard: View {
    let shown: JSON
    let id: String
    @State private var timers = CardTimers.shared
    private var steps: [JSON] { shown["steps"].array }
    private var seconds: [Int] { steps.map { $0["seconds"].int } }
    private var name: String { shown["title"].string.isEmpty ? "Timer" : shown["title"].string }
    var body: some View {
        CardFrame(title: shown["title"].string) {
            TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                let place = CardTimers.place(seconds, timers.elapsed(id)), over = place.index >= steps.count
                VStack(spacing: 12) {
                    Text(over ? "Done" : steps[place.index]["name"].string).font(.headline)
                    Text(CardText.clock(place.left)).font(.system(size: 54, weight: .light)).monospacedDigit().contentTransition(.numericText(countsDown: true))
                    if !over, place.index + 1 < steps.count { Text("Next: \(steps[place.index + 1]["name"].string)").font(.footnote).foregroundStyle(Theme.inkMuted) }
                    ProgressView(value: min(1, timers.elapsed(id) / Double(max(1, seconds.reduce(0, +))))).tint(Theme.clay)
                    HStack(spacing: 28) {
                        Button("Step back", systemImage: "backward.end.fill") { jump(place.index - 1) }.disabled(place.index == 0)
                        Button(timers.running(id) ? "Pause" : "Start", systemImage: timers.running(id) ? "pause.fill" : "play.fill") { timers.running(id) ? timers.pause(id) : timers.start(id, steps: seconds, name: name) }
                            .font(.title2).foregroundStyle(.white).frame(width: 60, height: 60).background(Theme.clay, in: Circle())
                        Button("Next step", systemImage: "forward.end.fill") { jump(place.index + 1) }.disabled(over)
                    }.labelStyle(.iconOnly).buttonStyle(.plain)
                }.frame(maxWidth: .infinity)
            }
        }
    }
    private func jump(_ index: Int) { timers.go(id, to: Double(seconds.prefix(max(0, index)).reduce(0, +)), steps: seconds, name: name) }
}

// MARK: - Recipe

private struct RecipeCard: View {
    let shown: JSON
    let id: String
    @State private var memory = CardMemory.shared
    @State private var cooking = false
    private var servings: Int { memory.numbers[id] ?? max(1, shown["servings"].int) }
    var body: some View {
        CardFrame {
            if shown["photo"] != .null { Cover(photo: shown["photo"]).frame(height: 170).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)).accessibilityHidden(true) }
            Text(shown["title"].string.isEmpty ? "Recipe" : shown["title"].string).font(.title3.weight(.semibold))
            Stepper(value: Binding(get: { servings }, set: { memory.numbers[id] = $0 }), in: 1...100) { Text("For \(servings)").monospacedDigit() }
            RecipeIngredients(shown: shown, servings: servings)
            Divider()
            ForEach(Array(shown["steps"].array.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 10) { Text("\(index + 1)").foregroundStyle(Theme.inkMuted).monospacedDigit(); Text(step["text"].string) }.font(.subheadline)
            }
            Button("Start cooking", systemImage: "play.fill") { cooking = true }.buttonStyle(ClayButtonStyle())
        }
        .fullScreenCover(isPresented: $cooking) { CookView(shown: shown, id: id, servings: servings) }
    }
}

private struct RecipeIngredients: View {
    let shown: JSON
    let servings: Int
    var body: some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 10, verticalSpacing: 5) {
            ForEach(Array(shown["ingredients"].array.enumerated()), id: \.offset) { _, item in
                GridRow {
                    let amount = item["amount"].double, unit = item["unit"].string
                    Text(amount > 0 ? CardText.amount(amount * Double(servings) / Double(max(1, shown["servings"].int)), unit: unit) + (unit.isEmpty ? "" : " \(unit)") : "").fontWeight(.medium).monospacedDigit().gridColumnAlignment(.trailing)
                    Text(item["name"].string).foregroundStyle(Theme.inkSecondary)
                }
            }
        }.font(.subheadline)
    }
}

/// One large step at a time; the screen stays on, and a step's timer goes on beside later ones.
private struct CookView: View {
    let shown: JSON
    let id: String
    let servings: Int
    @Environment(\.dismiss) private var dismiss
    @State private var memory = CardMemory.shared
    @State private var timers = CardTimers.shared
    @State private var list = false
    private var steps: [JSON] { shown["steps"].array }
    private var at: Int { min(memory.numbers["\(id):step"] ?? 0, max(0, steps.count - 1)) }
    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                TabView(selection: Binding(get: { at }, set: { memory.numbers["\(id):step"] = $0 })) {
                    ForEach(steps.indices, id: \.self) { index in
                        ScrollView { Text(steps[index]["text"].string).font(.system(size: 30, weight: .medium)).multilineTextAlignment(.center).padding(24).frame(maxWidth: 760).frame(maxWidth: .infinity) }.defaultScrollAnchor(.center, for: .alignment).tag(index)
                    }
                }.tabViewStyle(.page(indexDisplayMode: .never))
                TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                    HStack { ForEach(steps.indices.filter { clockShows($0) }, id: \.self) { clock($0) } }
                }
                HStack(spacing: 12) {
                    Button("Back") { step(-1) }.buttonStyle(QuietButtonStyle()).disabled(at == 0).opacity(at == 0 ? 0.4 : 1)
                    Button(at + 1 == steps.count ? "Done" : "Next step") { if at + 1 == steps.count { memory.numbers["\(id):step"] = 0; dismiss() } else { step(1) } }.buttonStyle(ClayButtonStyle())
                }.frame(maxWidth: 560).padding(.horizontal, 20).padding(.bottom, 12)
            }
            .background(Theme.background)
            .navigationTitle("Step \(at + 1) of \(steps.count)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button("Ingredients", systemImage: "list.bullet") { list = true } }
            }
            .sheet(isPresented: $list) { ScrollView { RecipeIngredients(shown: shown, servings: servings).font(.body).padding(24).frame(maxWidth: .infinity, alignment: .leading) }.sheetHeights([.medium, .large]) }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { if !timers.clocks.values.contains(where: { $0.startedAt != nil }) { UIApplication.shared.isIdleTimerDisabled = false } }
    }
    private func step(_ by: Int) { withAnimation { memory.numbers["\(id):step"] = at + by } }
    private func clockShows(_ index: Int) -> Bool { steps[index]["seconds"].int > 0 && (index == at || timers.running("\(id):\(index)")) }
    private func clock(_ index: Int) -> some View {
        let key = "\(id):\(index)", seconds = [steps[index]["seconds"].int], left = CardTimers.place(seconds, timers.elapsed(key)).left, on = timers.running(key)
        return Button { on ? timers.pause(key) : timers.start(key, steps: seconds, name: "Step \(index + 1) is done") } label: {
            Label("\(index == at ? "" : "Step \(index + 1) · ")\(left == 0 ? "Time’s up" : CardText.clock(left))", systemImage: on ? "pause.fill" : left == 0 ? "arrow.counterclockwise" : "play.fill").monospacedDigit()
        }.buttonStyle(QuietButtonStyle())
    }
}

// MARK: - Marks on a picture

private struct MarkupCard: View {
    let shown: JSON
    @State private var open: FullPhoto?
    var body: some View {
        let marks = shown["marks"].array
        VStack(alignment: .leading, spacing: 8) {
            Button { open = FullPhoto(photo: shown["photo"]) } label: {
                BlobImage(blob: shown["photo"]["blob"].string, mime: shown["photo"]["mime"].string, maxHeight: 460, corner: 12)
                    .overlay { GeometryReader { room in ForEach(marks.indices, id: \.self) { MarkOn(mark: marks[$0], number: $0 + 1, room: room.size) } }.allowsHitTesting(false) }
            }.buttonStyle(.plain).accessibilityLabel("Picture with marks: \(marks.map { $0["label"].string }.joined(separator: ", "))")
            ForEach(marks.indices, id: \.self) { index in
                HStack(spacing: 8) { MarkNumber(number: index + 1); Text(marks[index]["label"].string).font(.subheadline) }.accessibilityHidden(true)
            }
        }
        .fullScreenCover(item: $open) { PhotoCover(photo: $0.photo) }
    }
}

private let markColor = Color(hex: 0xEA580C)

struct MarkNumber: View {
    let number: Int
    var body: some View { Text("\(number)").font(.caption.weight(.semibold)).foregroundStyle(.white).frame(width: 22, height: 22).background(markColor, in: Circle()).overlay(Circle().stroke(.white, lineWidth: 1.5)) }
}

private struct MarkOn: View {
    let mark: JSON
    let number: Int
    let room: CGSize
    var body: some View {
        let x = mark["x"].double / 100 * room.width, y = mark["y"].double / 100 * room.height
        let right: CGFloat = mark["x"].double < 50 ? 1 : -1, below: CGFloat = mark["y"].double < 50 ? 1 : -1
        if mark["shape"].string == "arrow" {
            Path { p in
                p.move(to: CGPoint(x: x + 38 * right, y: y + 38 * below)); p.addLine(to: CGPoint(x: x, y: y))
                p.move(to: CGPoint(x: x, y: y + 15 * below)); p.addLine(to: CGPoint(x: x, y: y)); p.addLine(to: CGPoint(x: x + 15 * right, y: y))
            }.stroke(markColor, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round)).shadow(color: .white, radius: 1).shadow(color: .black.opacity(0.4), radius: 2)
            MarkNumber(number: number).position(x: x + 46 * right, y: y + 46 * below)
        } else {
            let w = mark["w"].double / 100 * room.width, h = mark["h"].double / 100 * room.height
            RoundedRectangle(cornerRadius: mark["shape"].string == "circle" ? 1000 : 6).stroke(markColor, lineWidth: 3).frame(width: w, height: h).shadow(color: .white, radius: 1).shadow(color: .black.opacity(0.4), radius: 2).position(x: x, y: y)
            MarkNumber(number: number).position(x: min(room.width - 12, max(12, x + w / 2 * right)), y: min(room.height - 12, max(12, y + h / 2 * below)))
        }
    }
}

// MARK: - Videos

private struct VideosCard: View {
    let shown: JSON
    var body: some View {
        CardFrame(title: shown["title"].string) {
            ForEach(Array(shown["items"].array.enumerated()), id: \.offset) { _, item in
                if let url = web(item["url"].string + (item["start"].int > 0 ? "&t=\(item["start"].int)s" : "")) {
                    Link(destination: url) {
                        HStack(alignment: .top, spacing: 12) {
                            ZStack {
                                if item["photo"] != .null { Cover(photo: item["photo"]) } else { Theme.fill }
                                Image(systemName: "play.fill").foregroundStyle(.white).frame(width: 34, height: 34).background(.black.opacity(0.6), in: Circle())
                            }
                            .frame(width: 128, height: 72).clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item["name"].string).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(2)
                                if !item["channel"].string.isEmpty { Text(item["channel"].string).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) }
                                let about = [item["note"].string, item["chapter"].string].first { !$0.isEmpty } ?? ""
                                if !about.isEmpty { Text(about).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(2) }
                                if item["start"].int > 0 { Text("from \(CardText.clock(item["start"].int))").font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit() }
                            }.multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Listen

/// Reads the chapters with the phone's own voice, also with the screen off; one card at a time.
@MainActor @Observable final class CardVoice: NSObject, AVSpeechSynthesizerDelegate {
    static let shared = CardVoice()
    static let paces = [1, 1.25, 1.5, 0.8]
    private(set) var id: String?
    private(set) var chapter = 0
    private(set) var playing = false
    /// What is being read, and how far into the chapter's text.
    private(set) var word = 0
    private(set) var pace = 1.0
    private var chapters: [String] = []
    private let voice = AVSpeechSynthesizer()
    private var current: ObjectIdentifier?
    /// Where in the chapter the voice began: a change of pace goes on from the word it had reached.
    private var began = 0
    override private init() { super.init(); voice.delegate = self }

    func toggle(_ card: String, _ texts: [String]) {
        if id == card, playing { voice.pauseSpeaking(at: .word); playing = false }
        else if id == card, voice.isPaused { voice.continueSpeaking(); playing = true }
        else { speak(card, texts, id == card ? chapter : 0) }
    }
    func speak(_ card: String, _ texts: [String], _ index: Int, from: Int = 0) {
        current = nil
        voice.stopSpeaking(at: .immediate)
        guard texts.indices.contains(index) else { playing = false; chapter = 0; word = 0; return }
        (id, chapters, chapter, playing, word, began) = (card, texts, index, true, from, from)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        let words = AVSpeechUtterance(string: (texts[index] as NSString).substring(from: min(from, (texts[index] as NSString).length)))
        // The voice's rate is not a multiple of anything: these steps are what sounds like it.
        words.rate = AVSpeechUtteranceDefaultSpeechRate * Float(1 + (pace - 1) * 0.35)
        let recognizer = NLLanguageRecognizer(); recognizer.processString(texts[index])
        if let language = recognizer.dominantLanguage?.rawValue { words.voice = AVSpeechSynthesisVoice(language: language) }
        current = ObjectIdentifier(words)
        voice.speak(words)
    }
    func nextPace() {
        pace = Self.paces[((Self.paces.firstIndex(of: pace) ?? 0) + 1) % Self.paces.count]
        guard let id, playing || voice.isPaused else { return }
        let on = playing
        speak(id, chapters, chapter, from: word)
        if !on { voice.pauseSpeaking(at: .immediate); playing = false }
    }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange, utterance: AVSpeechUtterance) {
        let said = ObjectIdentifier(utterance), at = range.location
        Task { @MainActor in if said == current { word = began + at } }
    }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in if done == current, let id { speak(id, chapters, chapter + 1) } }
    }
}

enum ListenText {
    /// The sentences of a chapter, each with where it begins (in UTF-16, as the voice counts).
    static func pieces(_ text: String) -> [(start: Int, text: String)] {
        var pieces: [(Int, String)] = []
        text.enumerateSubstrings(in: text.startIndex..., options: [.bySentences, .substringNotRequired]) { _, range, _, _ in
            let words = text[range].trimmingCharacters(in: .whitespacesAndNewlines)
            if !words.isEmpty { pieces.append((range.lowerBound.utf16Offset(in: text), words)) }
        }
        return pieces
    }
    static func minutes(_ text: String, pace: Double = 1) -> Int { max(1, Int((Double(text.count) / 900 / pace).rounded())) }
}

private struct ListenCard: View {
    let shown: JSON
    let id: String
    @State private var voice = CardVoice.shared
    @Environment(\.accessibilityReduceMotion) private var calm

    var body: some View {
        let chapters = shown["chapters"].array, texts = chapters.map { $0["text"].string }, mine = voice.id == id, chapter = mine ? min(voice.chapter, max(0, chapters.count - 1)) : 0
        let on = mine && voice.playing, all = texts.reduce(0) { $0 + $1.utf16.count }
        let done = mine ? texts.prefix(chapter).reduce(0) { $0 + $1.utf16.count } + voice.word : 0
        CardFrame {
            VStack(alignment: .leading, spacing: 2) {
                Text(shown["title"].string.isEmpty ? "Listen" : shown["title"].string).font(.headline)
                Text(ChatText.plural(chapters.count, "chapter") + ", about \(ListenText.minutes(texts.joined(), pace: voice.pace)) min").font(.footnote).foregroundStyle(Theme.inkMuted)
            }
            if mine, texts.indices.contains(chapter) { reading(texts[chapter]) }
            ProgressView(value: Double(min(done, all)), total: Double(max(1, all))).tint(Theme.clay).accessibilityLabel("Progress")
            HStack(spacing: 8) {
                // As wide as the pace on the other side, so the big button stays in the middle.
                Color.clear.frame(width: 52, height: 44)
                Spacer(minLength: 0)
                Button("Chapter back", systemImage: "backward.end.fill") { voice.speak(id, texts, max(0, chapter - 1)) }.disabled(!mine || chapter == 0).frame(width: 44, height: 44)
                Button(on ? "Pause" : "Play", systemImage: on ? "pause.fill" : "play.fill") { voice.toggle(id, texts) }.font(.title3).foregroundStyle(.white).frame(width: 54, height: 54).background(Theme.clay, in: Circle())
                Button("Next chapter", systemImage: "forward.end.fill") { voice.speak(id, texts, chapter + 1) }.disabled(!mine || chapter + 1 >= chapters.count).frame(width: 44, height: 44)
                Spacer(minLength: 0)
                Button { voice.nextPace() } label: { Text("\(voice.pace.formatted())×").font(.subheadline.weight(.medium)).monospacedDigit().frame(width: 52, height: 44).contentShape(Rectangle()) }.accessibilityLabel("Pace").accessibilityValue("\(voice.pace.formatted()) times")
            }
            .labelStyle(.iconOnly).buttonStyle(.plain)
            ForEach(chapters.indices, id: \.self) { index in
                let here = mine && voice.chapter == index
                Button { voice.speak(id, texts, index) } label: {
                    HStack(spacing: 10) {
                        Text("\(index + 1)").foregroundStyle(Theme.inkMuted).monospacedDigit()
                        Text(chapters[index]["name"].string).fontWeight(here ? .semibold : .regular).multilineTextAlignment(.leading)
                        Spacer()
                        if here, voice.playing { Image(systemName: "speaker.wave.2.fill").foregroundStyle(Theme.clay) }
                        Text("\(ListenText.minutes(texts[index], pace: voice.pace)) min").font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit()
                    }.font(.subheadline).frame(minHeight: 36).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityAddTraits(here ? .isSelected : [])
            }
        }
    }

    /// The sentence being read, between the one before and the one after it.
    private func reading(_ text: String) -> some View {
        let pieces = ListenText.pieces(text), at = pieces.lastIndex { $0.start <= voice.word } ?? 0
        return VStack(alignment: .leading, spacing: 6) {
            ForEach([at - 1, at, at + 1], id: \.self) { index in
                if pieces.indices.contains(index) { Text(pieces[index].text).font(.reading(index == at ? .body : .subheadline)).foregroundStyle(index == at ? Theme.ink : Theme.inkMuted).lineLimit(index == at ? 6 : 2) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .animation(calm ? nil : .easeOut(duration: 0.2), value: at)
    }
}

private extension Array { subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil } }
