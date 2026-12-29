import SwiftUI

/// Scheduled: what Atelier does later by itself, and what it did (packages/ui/src/features/scheduled/scheduled-page.tsx).
struct ScheduledPage: View {
    let store: AppStore
    let open: (String) -> Void
    @State private var hub = ScheduledHub.shared
    @State private var practice = PracticeHub.shared
    @State private var creating: ScheduledStart?
    @State private var round: PracticeRound?
    /// Whether this device still has to be asked for notifications, or refuses them.
    @State private var notices: Notices = .fine
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    private enum Notices { case fine, undecided, off }

    var body: some View {
        Group {
            if hub.items == nil {
                if let failure = hub.failure { ScrollView { InlineError(message: failure) { Task { await hub.load(store) } }.padding(.top, 60) } }
                else { ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity) }
            } else { list }
        }
        .background(Theme.sunken)
        .navigationTitle("Scheduled").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { creating = ScheduledStart() } label: { Image(systemName: "plus") }.called("Schedule something").disabled(hub.items == nil) } }
        .task(id: store.connected) { await hub.load(store); await practice.load(store) }
        .task(id: phase) { if phase == .active { await look() } }
        .sheet(item: $creating) { start in ScheduledEditor(store: store, preset: start.draft) }
        .sheet(item: $round) { PracticeSheet(store: store, round: $0) }
        #if DEBUG
        .onAppear {
            if Launch.value("--sheet") == "schedule" { creating = ScheduledStart(draft: ScheduledIdea.all[1].draft) }
            if Launch.value("--sheet") == "practice" { Task { await practice.load(store); round = PracticeRound(cards: practice.due) } }
        }
        #endif
    }

    private var list: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Reminders and work Atelier does by itself. You can also just ask for it in a chat: “remind me at 6” or “every morning, sum up the AI news”.").font(.subheadline).foregroundStyle(Theme.inkSecondary)
                }.listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4)).listRowSeparator(.hidden)
            }
            if notices != .fine { Section { noticesRow } }
            if practice.total > 0 { Section { practiceRow } }
            if !hub.coming.isEmpty { Section("Coming up") { ForEach(hub.coming, id: \.idString) { row($0) } } }
            Section(hub.coming.isEmpty ? "Start with one of these" : "Ideas") {
                ForEach(ScheduledIdea.all) { idea in
                    Button { creating = ScheduledStart(draft: idea.draft) } label: { NavRow(symbol: idea.symbol, title: idea.label, subtitle: idea.detail) }.buttonStyle(.plain)
                }
            }
            if !hub.done.isEmpty { Section("Done") { ForEach(hub.done.prefix(30), id: \.idString) { row($0) } } }
        }
        .listStyle(.insetGrouped).scrollContentBackground(.hidden).listSectionSpacing(16).contentMargins(.top, 8, for: .scrollContent).readableColumn()
        .refreshable { await hub.load(store); await practice.load(store) }
    }

    private func row(_ item: JSON) -> some View {
        ScheduledRow(store: store, item: item, open: open).padding(.vertical, 2)
            .swipeActions(edge: .trailing) {
                Button("Delete", systemImage: "trash") { ScheduledActions.remove(store, item) }.tint(Theme.dangerFill)
                if item["status"].string != "done" {
                    let paused = item["status"].string == "paused"
                    Button(paused ? "Resume" : "Pause", systemImage: paused ? "play" : "pause") { ScheduledActions.act(store, "scheduled.update", ["id": item["id"], "patch": .object([:]), "paused": .bool(!paused)]) }.tint(.gray)
                }
            }
    }

    private var practiceRow: some View {
        let due = practice.due.count
        return HStack(spacing: 12) {
            IconTile(symbol: "graduationcap", size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text("Practice").font(.subheadline.weight(.semibold))
                Text(PracticeHub.line(due: due, total: practice.total, nextAt: practice.nextAt)).font(.footnote).foregroundStyle(Theme.inkMuted)
            }
            Spacer(minLength: 8)
            if due > 0 { Button("Start") { round = PracticeRound(cards: practice.due) }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(Theme.clay) }
        }.padding(.vertical, 2)
    }

    private var noticesRow: some View {
        HStack(spacing: 12) {
            IconTile(symbol: "bell.badge", size: 36)
            Text(notices == .undecided ? "Get notified on this device, also when Atelier is closed." : "Notifications are off for Atelier on this device.").font(.subheadline).foregroundStyle(Theme.inkSecondary)
            Spacer(minLength: 8)
            Button(notices == .undecided ? "Turn on" : "Settings") {
                if notices == .undecided { Task { _ = await PhoneNotices.ask(); await look(); await Push.shared.refresh(); await hub.load(store) } }
                else if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
            }.buttonStyle(.bordered).buttonBorderShape(.capsule).tint(Theme.clay)
        }.padding(.vertical, 2)
    }

    private func look() async {
        if await PhoneNotices.undecided() { notices = .undecided } else { notices = await PhoneNotices.allowed() ? .fine : .off }
    }
}

private extension JSON { var idString: String { self["id"].string } }

/// A new item's editor, empty or started from an idea.
struct ScheduledStart: Identifiable {
    let id = UUID()
    var draft: JSON = .null
}

struct ScheduledIdea: Identifiable {
    let symbol: String, label: String, detail: String, draft: JSON
    var id: String { label }

    static let all: [ScheduledIdea] = [
        ScheduledIdea(symbol: "newspaper", label: "Morning briefing", detail: "AI, markets and politics, every day at 7",
                      draft: ["kind": "task", "title": "Morning briefing", "prompt": "Search the web for what happened since yesterday morning in AI, in the financial markets and in politics. Give me the three most important stories of each, two sentences per story, with a link.", "when": ["type": "weekly", "days": [1, 2, 3, 4, 5, 6, 7], "time": "07:00"]]),
        ScheduledIdea(symbol: "calendar.badge.clock", label: "Weekly review", detail: "The week’s news on a topic, Fridays at 5",
                      draft: ["kind": "task", "title": "Weekly review", "prompt": "Sum up this week’s most important developments in …: what changed, why it matters, and what to watch next week. One page at most, with links.", "when": ["type": "weekly", "days": [5], "time": "17:00"]]),
        ScheduledIdea(symbol: "eye", label: "Watch a price or a page", detail: "Checks every few hours, tells you when it changes",
                      draft: ["kind": "watch", "title": "Price watch", "prompt": "Check the price of … and tell me when it is below … €, with the link.", "when": ["type": "interval", "minutes": 360]]),
        ScheduledIdea(symbol: "bell", label: "Reminder", detail: "Just a nudge at the right time",
                      draft: ["kind": "reminder", "title": "", "prompt": "", "when": ["type": "weekly", "days": [1, 2, 3, 4, 5], "time": "09:00"]]),
    ]
}

// MARK: - Making and changing one

/// What the editor holds, and what it sends (packages/ui/src/features/scheduled/scheduled-dialog.tsx).
struct ScheduledForm: Equatable {
    enum Repeat: String, CaseIterable, Identifiable {
        case once, daily, weekly, monthly, interval
        var id: String { rawValue }
        var label: String { switch self { case .once: "Once"; case .daily: "Every day"; case .weekly: "On some weekdays"; case .monthly: "Every month"; case .interval: "Every few hours" } }
    }
    static let titleMax = 120, promptMax = 8000

    var kind = "reminder" { didSet { if kind == "watch", repeats == .once { repeats = .interval }; minutes = max(minutes, shortest) } }
    var title = ""
    var prompt = ""
    var repeats = Repeat.once
    /// The day (for once) and the time.
    var at: Date
    var days: Set<Int> = [1, 2, 3, 4, 5]
    var day = 1
    var minutes = 60
    var notify = true

    /// `from`: an item to change or an idea to start from; null starts empty, an hour from now.
    init(_ from: JSON = .null, now: Date = .now, calendar: Calendar = .current) {
        let soon = now.addingTimeInterval(3600)
        at = calendar.date(bySetting: .minute, value: 0, of: soon).map { $0 > soon ? $0.addingTimeInterval(-3600) : $0 } ?? soon
        // The hour that began before now is over: the next one.
        if at <= now { at = at.addingTimeInterval(3600) }
        guard from != .null else { return }
        let when = from["when"]
        kind = from["kind"].string.isEmpty ? "reminder" : from["kind"].string
        title = from["title"].string
        prompt = kind == "reminder" && from["prompt"].string == title ? "" : from["prompt"].string
        notify = from["notify"].boolOrNil ?? true
        let list = when["days"].array.map(\.int)
        repeats = when["type"].string == "weekly" && Set(list).count == 7 ? .daily : Repeat(rawValue: when["type"].string) ?? .once
        if repeats == .weekly { days = Set(list) }
        if repeats == .monthly { day = min(31, max(1, when["day"].int)) }
        if repeats == .interval { minutes = max(1, when["minutes"].int) }
        if let date = ScheduledText.date(when["date"].stringOrNil ?? Self.dayText(at, calendar), when["time"].string, calendar: calendar) { at = date }
    }

    private static func dayText(_ date: Date, _ calendar: Calendar) -> String {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let c = gregorian.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// The shortest time between two runs: a task asks a model each time, a watch may look more often.
    var shortest: Int { kind == "task" ? 15 : 5 }
    var intervals: [Int] { Set([5, 15, 30, 60, 120, 180, 360, 720] + [minutes]).filter { $0 >= shortest }.sorted() }
    static func interval(_ minutes: Int) -> String { minutes % 60 != 0 ? "\(minutes) minutes" : minutes == 60 ? "1 hour" : "\(minutes / 60) hours" }

    func when(_ calendar: Calendar = .current) -> JSON {
        let c = calendar.dateComponents([.hour, .minute], from: at), time = JSON.string(String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0))
        switch repeats {
        case .once: return ["type": "once", "date": .string(Self.dayText(at, calendar)), "time": time]
        case .daily: return ["type": "weekly", "days": [1, 2, 3, 4, 5, 6, 7], "time": time]
        case .weekly: return ["type": "weekly", "days": .array(days.sorted().map { .number(Double($0)) }), "time": time]
        case .monthly: return ["type": "monthly", "day": .number(Double(day)), "time": time]
        case .interval: return ["type": "interval", "minutes": .number(Double(minutes))]
        }
    }

    private var cleanTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var cleanPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
    var ready: Bool { !cleanTitle.isEmpty && (kind == "reminder" || !cleanPrompt.isEmpty) && (repeats != .weekly || !days.isEmpty) }

    /// The draft for a new one. For a change, the time goes along only when it is another: a done item given a new title stays done.
    func draft(changing item: JSON = .null, calendar: Calendar = .current) -> JSON {
        var out: [String: JSON] = ["kind": .string(kind), "title": .string(cleanTitle), "prompt": .string(cleanPrompt.isEmpty ? cleanTitle : cleanPrompt), "notify": .bool(notify)]
        let when = when(calendar)
        if item["when"] != when { out["when"] = when }
        return .object(out)
    }

    static func about(_ kind: String) -> String {
        switch kind {
        case "task": "Atelier does it at that time and notifies you with the result."
        case "watch": "Atelier checks again and again, shows the latest value, and only notifies you when there is something to tell."
        default: "Atelier just notifies you."
        }
    }
}

struct ScheduledEditor: View {
    let store: AppStore
    var item: JSON = .null
    @State private var form: ScheduledForm
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var naming: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.wideWindow) private var wide

    init(store: AppStore, item: JSON = .null, preset: JSON = .null) {
        self.store = store; self.item = item
        _form = State(initialValue: ScheduledForm(item == .null ? preset : item))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Kind", selection: $form.kind) { Text("Reminder").tag("reminder"); Text("Task").tag("task"); Text("Watch").tag("watch") }.pickerStyle(.segmented).labelsHidden()
                        .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                } footer: { Text(ScheduledForm.about(form.kind)) }
                Section("Title") {
                    TextField(form.kind == "reminder" ? "Call the dentist" : form.kind == "task" ? "Morning AI news" : "Headphones below 80 €", text: $form.title).focused($naming)
                        .onChange(of: form.title) { _, value in if value.count > ScheduledForm.titleMax { form.title = String(value.prefix(ScheduledForm.titleMax)) } }
                }
                Section(form.kind == "reminder" ? "Details (optional)" : "What to do") {
                    TextField(form.kind == "reminder" ? "Anything to remember with it" : form.kind == "task" ? "The five most important AI stories since yesterday, two sentences each, with links." : "Check the price of … and tell me when it is below 80 €.", text: $form.prompt, axis: .vertical).lineLimit(3...10)
                        .onChange(of: form.prompt) { _, value in if value.count > ScheduledForm.promptMax { form.prompt = String(value.prefix(ScheduledForm.promptMax)) } }
                }
                Section("When") { time }
                if form.kind != "reminder" { Section { ToggleRow(title: "Notify me", isOn: $form.notify) } }
                if let failure { Section { Text(failure).font(.subheadline).foregroundStyle(Theme.danger) } }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken).scrollDismissesKeyboard(.interactively).contentMargins(.top, 12, for: .scrollContent)
            // Opened from a row, it would take over the wide margins of the list behind it.
            .contentMargins(.horizontal, wide ? 20 : nil, for: .scrollContent)
            .navigationTitle(item == .null ? "Schedule" : "Edit").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(item == .null ? "Add" : "Save") { save() }.disabled(!form.ready || saving) }
            }
            .animation(.snappy, value: form.repeats)
            .onAppear { if item == .null, form.title.isEmpty { naming = true } }
        }
        .tint(Theme.clay).sheetHeights([.large])
    }

    @ViewBuilder private var time: some View {
        Picker("Repeat", selection: $form.repeats) { ForEach(ScheduledForm.Repeat.allCases) { Text($0.label).tag($0) } }.tint(Theme.inkSecondary)
        switch form.repeats {
        case .once: DatePicker("Date and time", selection: $form.at, displayedComponents: [.date, .hourAndMinute])
        case .interval: Picker("Every", selection: $form.minutes) { ForEach(form.intervals, id: \.self) { Text(ScheduledForm.interval($0)).tag($0) } }.tint(Theme.inkSecondary)
        case .monthly:
            Picker("Day", selection: $form.day) { ForEach(1...31, id: \.self) { Text($0 == 31 ? "31 (or last)" : "\($0)").tag($0) } }.tint(Theme.inkSecondary)
            clock
        case .weekly:
            HStack(spacing: 6) {
                ForEach(1...7, id: \.self) { day in
                    let on = form.days.contains(day)
                    Button { if on { form.days.remove(day) } else { form.days.insert(day) } } label: {
                        Text(ScheduledText.shortDays[day - 1]).font(.footnote.weight(.medium)).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(on ? Theme.background : Theme.inkSecondary)
                            .frame(maxWidth: .infinity, minHeight: 44).background(on ? Theme.ink : Theme.fill, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    }.buttonStyle(.plain).accessibilityLabel(ScheduledText.longDays[day - 1]).accessibilityAddTraits(on ? .isSelected : [])
                }
            }.padding(.vertical, 2).alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            clock
        case .daily: clock
        }
    }
    private var clock: some View { DatePicker("Time", selection: $form.at, displayedComponents: .hourAndMinute) }

    private func save() {
        saving = true; failure = nil
        Task {
            defer { saving = false }
            // The first time, the person is asked whether this phone may notify them at all.
            if form.notify, await PhoneNotices.undecided() { _ = await PhoneNotices.ask(); await Push.shared.refresh() }
            let zone = JSON.string(TimeZone.current.identifier)
            do {
                if item == .null { _ = try await store.rpc.call("scheduled.create", ["item": form.draft(), "timeZone": zone]) }
                else { _ = try await store.rpc.call("scheduled.update", ["id": item["id"], "patch": form.draft(changing: item), "timeZone": zone]) }
                await ScheduledHub.shared.load(store)
                dismiss()
            } catch { failure = ChatError.text(error) }
        }
    }
}

// MARK: - Practice

/// Quiz questions that come back days later.
@MainActor @Observable final class PracticeHub {
    static let shared = PracticeHub()
    private(set) var due: [JSON] = []
    private(set) var total = 0
    private(set) var nextAt = 0.0
    /// The server knows practice at all.
    private(set) var offered = false

    func load(_ store: AppStore) async {
        guard store.connected, let value = try? await store.rpc.call("practice.list") else { return }
        offered = true
        due = value["due"].array; total = value["total"].int; nextAt = value["nextAt"].double
    }
    func clear() { due = []; total = 0; nextAt = 0; offered = false }

    static func line(due: Int, total: Int, nextAt: Double, now: Date = .now) -> String {
        due > 0 ? "\(ChatText.plural(due, "question")) due" : ChatText.plural(total, "question") + (nextAt > 0 ? ", next \(ScheduledText.moment(nextAt, now: now))" : "")
    }
}

/// The questions as they were when the round began: answered ones leave the server's list.
struct PracticeRound: Identifiable {
    let id = UUID()
    let cards: [JSON]
}

struct PracticeSheet: View {
    let store: AppStore
    let round: PracticeRound
    @State private var at = 0
    @State private var answers: [Int] = []
    @Environment(\.dismiss) private var dismiss
    private var right: Int { zip(answers, round.cards).count { $0 == $1["answer"].int } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if round.cards.indices.contains(at) { question(round.cards[at]) } else { result }
                }.frame(maxWidth: 560, alignment: .leading).padding(20).frame(maxWidth: .infinity)
            }
            .background(Theme.background)
            .navigationTitle("Practice").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .tint(Theme.clay).sheetHeights([.medium, .large])
        .onDisappear { Task { await PracticeHub.shared.load(store) } }
    }

    @ViewBuilder private func question(_ card: JSON) -> some View {
        let given = answers.indices.contains(at) ? answers[at] : nil, answer = card["answer"].int, options = card["options"].array.map(\.string)
        VStack(alignment: .leading, spacing: 6) {
            Text([card["topic"].string, "\(at + 1) of \(round.cards.count)"].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit()
            Text(card["question"].string).font(.title3.weight(.medium)).fixedSize(horizontal: false, vertical: true)
        }
        VStack(spacing: 8) {
            ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                let correct = given != nil && index == answer, wrong = given == index && index != answer
                Button { choose(index, card) } label: {
                    HStack(spacing: 12) {
                        Group {
                            if correct || wrong { Image(systemName: correct ? "checkmark" : "xmark").foregroundStyle(correct ? Theme.success : Theme.danger).accessibilityLabel(correct ? "Right" : "Wrong") }
                            else { Text(String(UnicodeScalar(UInt8(65 + min(index, 25))))).foregroundStyle(Theme.inkMuted) }
                        }.font(.footnote.weight(.semibold)).frame(width: 20)
                        Text(option).multilineTextAlignment(.leading).foregroundStyle(given != nil && !correct && !wrong ? Theme.inkMuted : Theme.ink)
                        Spacer(minLength: 0)
                    }.padding(14).frame(minHeight: 48).background(correct ? Theme.added : wrong ? Theme.removed : Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous)).contentShape(Rectangle())
                }.buttonStyle(.plain).disabled(given != nil)
            }
        }
        if let given {
            (Text(given == answer ? "Right." : "It’s \(options.indices.contains(answer) ? options[answer] : "another one").").fontWeight(.semibold).foregroundStyle(Theme.ink) + Text(" " + card["why"].string).foregroundStyle(Theme.inkSecondary)).font(.subheadline)
            Button(at + 1 < round.cards.count ? "Next" : "See result") { withAnimation(.snappy) { at += 1 } }.buttonStyle(ClayButtonStyle())
        }
    }

    @ViewBuilder private var result: some View {
        Text("\(right) of \(round.cards.count) right").font(.title2.weight(.semibold))
        let missed = zip(answers, round.cards).filter { $0 != $1["answer"].int }.map(\.1)
        if !missed.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(missed.enumerated()), id: \.offset) { _, card in
                    let options = card["options"].array.map(\.string), answer = card["answer"].int
                    VStack(alignment: .leading, spacing: 2) {
                        Text(card["question"].string).font(.subheadline).foregroundStyle(Theme.inkSecondary)
                        if options.indices.contains(answer) { Text(options[answer]).font(.subheadline.weight(.semibold)) }
                    }.accessibilityElement(children: .combine)
                }
            }
        }
        Button("Done") { dismiss() }.buttonStyle(ClayButtonStyle())
    }

    private func choose(_ index: Int, _ card: JSON) {
        guard answers.count == at else { return }
        let right = index == card["answer"].int
        withAnimation(.snappy) { answers.append(index) }
        UINotificationFeedbackGenerator().notificationOccurred(right ? .success : .error)
        Task { do { _ = try await store.rpc.call("practice.answer", ["id": card["id"], "right": .bool(right)]) } catch { store.error = ChatError.text(error) } }
    }
}
