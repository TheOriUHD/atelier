import SwiftUI

// MARK: - The person's Code stats (`stats.summary`), as on the computer's Code page

struct CodeStats: Equatable, Sendable {
    struct Day: Equatable, Sendable { let day: String; let sessions: Int; let messages: Int }
    struct Model: Identifiable, Equatable, Sendable { let ref: String; let tokens: Int; let requests: Int; var id: String { ref } }
    let sessions: Int, messages: Int, tokens: Int, activeDays: Int
    let peakHour: Int?
    let favoriteModel: String?
    let days: [Day]
    let models: [Model]

    init(_ json: JSON) {
        sessions = json["sessions"].int; messages = json["messages"].int; tokens = json["tokens"].int; activeDays = json["activeDays"].int
        peakHour = json["peakHour"].intOrNil
        favoriteModel = json["favoriteModel"].stringOrNil
        days = json["days"].array.map { Day(day: $0["day"].string, sessions: $0["sessions"].int, messages: $0["messages"].int) }
        models = json["models"].array.map { Model(ref: $0["ref"].string, tokens: $0["tokens"].int, requests: $0["requests"].int) }
    }

    enum Period: String, CaseIterable, Identifiable, Sendable {
        case all, month, week
        var id: String { rawValue }
        var title: String { self == .all ? "All" : self == .month ? "30d" : "7d" }
        var spoken: String { self == .all ? "All time" : self == .month ? "The last 30 days" : "The last 7 days" }
        var days: JSON { self == .all ? .null : .number(self == .month ? 30 : 7) }
    }

    static func params(_ period: Period, timeZone: TimeZone = .current, now: Date = .now) -> [String: JSON] {
        // Minutes from local time to UTC, as a browser counts them: negative east of Greenwich.
        ["mode": "code", "days": period.days, "timezoneOffset": .number(Double(-timeZone.secondsFromGMT(for: now) / 60))]
    }

    // MARK: how much that is

    private static let books: [(title: String, tokens: Double)] = [
        ("The Little Prince", 23_000), ("The Hobbit", 127_000), ("War and Peace", 780_000), ("the whole Harry Potter series", 1_450_000), ("the Encyclopædia Britannica", 53_000_000),
    ]

    /// The tokens next to the longest book they reach; nil for none.
    static func comparison(_ tokens: Int) -> String? {
        guard tokens > 0 else { return nil }
        let used = Double(tokens)
        guard let book = books.last(where: { used >= $0.tokens }) else {
            return "You've used about \(max(1, Int((used / books[0].tokens * 100).rounded())))% of \(books[0].title) in tokens."
        }
        let ratio = used / book.tokens
        if ratio < 1.5 { return "You've used about as many tokens as \(book.title)." }
        let times = ratio < 10 ? ratio.formatted(.number.precision(.fractionLength(0...1))) : Int(ratio.rounded()).formatted()
        return "You've used ~\(times)× more tokens than \(book.title)."
    }

    // MARK: the weeks

    static let weeks = 26
    struct Cell: Equatable, Sendable { let date: Date; let sessions: Int; let messages: Int; let level: Int }

    static func key(_ date: Date, calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// A column per week, Sunday on top; the current week is last and cut at today.
    static func columns(_ days: [Day], today: Date = .now, timeZone: TimeZone = .current) -> [[Cell]] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let start = calendar.startOfDay(for: today)
        let weekday = calendar.component(.weekday, from: start) - 1
        let count = (weeks - 1) * 7 + weekday + 1
        let byDay = Dictionary(days.map { ($0.day, $0) }, uniquingKeysWith: { first, _ in first })
        let found = (0..<count).compactMap { calendar.date(byAdding: .day, value: $0 - count + 1, to: start) }.map { date in (date, byDay[key(date, calendar: calendar)]) }
        let busiest = Double(max(1, found.map { $0.1?.messages ?? 0 }.max() ?? 0))
        let cells = found.map { date, day in Cell(date: date, sessions: day?.sessions ?? 0, messages: day?.messages ?? 0, level: day.map { Int((Double($0.messages) / busiest * 4).rounded(.up)) } ?? 0) }
        return stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<min($0 + 7, cells.count)]) }
    }

    static func hour(_ hour: Int) -> String {
        Calendar.current.date(from: DateComponents(year: 2000, month: 1, day: 1, hour: hour)).map { $0.formatted(.dateTime.hour()) } ?? "\(hour)"
    }
}

/// Sessions, messages, tokens, the weeks as a heatmap, and the tokens by model. Shows nothing when the server has no stats.
struct CodeStatsCard: View {
    let store: AppStore
    /// Told whether there is anything to show.
    var onState: (Bool) -> Void = { _ in }
    @State private var stats: CodeStats?
    @State private var period = CodeStats.Period.all
    @State private var models = false

    private func name(_ ref: String) -> String { store.models.first { $0["ref"].string == ref }?["displayName"].string ?? ref.split(separator: "/", maxSplits: 1).last.map(String.init) ?? ref }

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 0)
            if let stats {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 8) {
                        Picker("View", selection: $models) { Text("Overview").tag(false); Text("Models").tag(true) }.pickerStyle(.segmented)
                        Picker("Period", selection: $period) { ForEach(CodeStats.Period.allCases) { Text($0.title).accessibilityLabel($0.spoken).tag($0) } }.pickerStyle(.segmented)
                    }
                    if models { byModel(stats) } else { overview(stats) }
                }
                .padding(14).card(radius: 20).accessibilityElement(children: .contain).accessibilityLabel("Your Code stats")
            }
        }
        .task(id: period) { await load() }
        #if DEBUG
        .onAppear { if Launch.value("--code-view") == "models" { models = true } }
        #endif
    }

    private func load() async {
        // An older server has none: the card simply isn't there.
        let answer = try? await store.rpc.call("stats.summary", CodeStats.params(period))
        if Task.isCancelled { return }
        if let answer, answer != .null { stats = CodeStats(answer) }
        onState(stats != nil)
    }

    private func overview(_ stats: CodeStats) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                tile("Sessions", stats.sessions.formatted())
                tile("Messages", stats.messages.formatted())
                tile("Total tokens", stats.tokens.formatted(.number.notation(.compactName).precision(.significantDigits(1...3))))
                tile("Active days", stats.activeDays.formatted())
                tile("Peak hour", stats.peakHour.map(CodeStats.hour) ?? "None")
                tile("Favorite model", stats.favoriteModel.map(name) ?? "None")
            }
            heatmap(stats)
            if let line = CodeStats.comparison(stats.tokens) { Text(line).font(.footnote).foregroundStyle(Theme.inkMuted).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func tile(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(Theme.inkMuted).lineLimit(1).minimumScaleFactor(0.8)
            Text(value).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.7).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).padding(.vertical, 8)
        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func heatmap(_ stats: CodeStats) -> some View {
        let columns = CodeStats.columns(stats.days)
        let active = columns.joined().filter { $0.messages > 0 }.count
        return HStack(alignment: .top, spacing: 3) {
            ForEach(Array(columns.enumerated()), id: \.offset) { _, week in
                VStack(spacing: 3) {
                    ForEach(0..<7, id: \.self) { row in
                        RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                            .fill(row < week.count ? shade(week[row].level) : .clear)
                            .aspectRatio(1, contentMode: .fit)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Activity in the last \(CodeStats.weeks) weeks: \(active) \(active == 1 ? "day" : "days") with messages")
    }

    private func shade(_ level: Int) -> Color {
        switch level {
        case 0: Theme.fill
        case 1: Theme.clay.opacity(0.28)
        case 2: Theme.clay.opacity(0.5)
        case 3: Theme.clay.opacity(0.75)
        default: Theme.clay
        }
    }

    @ViewBuilder private func byModel(_ stats: CodeStats) -> some View {
        if stats.models.isEmpty { Text("No tokens used in this period.").font(.subheadline).foregroundStyle(Theme.inkMuted).padding(.vertical, 8) }
        else {
            VStack(spacing: 12) {
                ForEach(stats.models) { model in
                    let share = Double(model.tokens) / Double(max(1, stats.tokens))
                    VStack(spacing: 6) {
                        HStack(spacing: 10) {
                            Text(name(model.ref)).font(.subheadline).foregroundStyle(Theme.ink).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(model.tokens.formatted(.number.notation(.compactName).precision(.significantDigits(1...3)))).font(.footnote).foregroundStyle(Theme.inkSecondary)
                            Text("\(Int((share * 100).rounded()))%").font(.footnote).foregroundStyle(Theme.inkMuted).frame(minWidth: 36, alignment: .trailing)
                        }.monospacedDigit()
                        Capsule().fill(Theme.fill).frame(height: 4).overlay(alignment: .leading) {
                            GeometryReader { bar in Capsule().fill(Theme.clay).frame(width: max(2, bar.size.width * min(1, share))) }
                        }
                    }.accessibilityElement(children: .combine)
                }
            }
        }
    }
}

/// The stats on a phone: a sheet, since the new-session page has its keyboard up.
struct CodeStatsSheet: View {
    let store: AppStore
    @State private var there: Bool?
    var body: some View {
        CodePanelFrame(title: "Your Code stats", store: store) {
            ScrollView {
                CodeStatsCard(store: store) { there = $0 }.padding(16).frame(maxWidth: 560).frame(maxWidth: .infinity)
                if there == false { EmptyState(title: "No stats", symbol: "chart.bar", message: "This server doesn't keep Code stats yet, or they can't be read now.").padding(.top, 40) }
            }
        }
    }
}
