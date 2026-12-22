import SwiftUI

// The Decide window: questions about a text put to the decision model by hand, each answer with how likely it is
// (packages/ui/src/features/decisions).

enum DecideType: String, CaseIterable, Identifiable {
    case yesno, choice, score
    var id: String { rawValue }
    var label: String { switch self { case .yesno: "Yes or no"; case .choice: "Pick one"; case .score: "Score" } }
    var placeholder: String { switch self { case .yesno: "Does it ask for a reply?"; case .choice: "What is it mostly about?"; case .score: "How urgent is it?" } }
    var noun: String { self == .score ? "level" : "option" }
}

struct DecideOption: Identifiable, Equatable {
    let id = UUID()
    var value = ""
    var description = ""
    /// The description's field is open.
    var described = false
    var trimmed: (value: String, description: String) { (value.trimmingCharacters(in: .whitespacesAndNewlines), description.trimmingCharacters(in: .whitespacesAndNewlines)) }
}

struct DecideQuestion: Identifiable, Equatable {
    let id = UUID()
    var type: DecideType = .yesno
    var instructions = ""
    /// Kept while the question is a yes or no, so switching back finds them again; only sent for a choice or a score.
    var options: [DecideOption] = []

    /// A choice or a score needs rows to fill in: two empty ones when it has none yet.
    mutating func become(_ next: DecideType) {
        type = next
        if next != .yesno, options.isEmpty { options = [DecideOption(), DecideOption()] }
    }
    /// The rows that say something: a row left empty is not an option.
    var filled: [DecideOption] { options.filter { !$0.trimmed.value.isEmpty || !$0.trimmed.description.isEmpty } }
}

/// The form, checked the way the server's schema checks it, so a mistake shows next to the question it is in.
struct DecideForm: Equatable {
    static let maxQuestions = 8, maxState = 400_000, maxOptions = 255, maxLevels = 10
    var state = ""
    var questions = [DecideQuestion()]

    struct Problems: Equatable {
        var state: String?
        var instructions: [UUID: String] = [:]
        var options: [UUID: String] = [:]
        var isEmpty: Bool { state == nil && instructions.isEmpty && options.isEmpty }
    }

    var problems: Problems {
        var out = Problems()
        if state.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out.state = "Write or paste what to decide about." }
        else if state.utf16.count > Self.maxState { out.state = "That is too long: up to 400,000 characters." }
        for question in questions {
            let asked = question.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
            if asked.isEmpty { out.instructions[question.id] = "Write the question." }
            else if asked.utf16.count > 20_000 { out.instructions[question.id] = "The question is too long: up to 20,000 characters." }
            guard question.type != .yesno else { continue }
            let rows = question.filled.map(\.trimmed), noun = question.type.noun, values = rows.map(\.value)
            let problem: String? =
                values.contains("") ? "Give every \(noun) with a description a name too."
                : question.type == .choice && rows.count < 2 ? "A choice needs at least two options."
                : question.type == .choice && rows.count > Self.maxOptions ? "A choice has up to \(Self.maxOptions) options."
                : question.type == .score && !(2...Self.maxLevels).contains(rows.count) ? "A score needs 2 to \(Self.maxLevels) levels."
                : Set(values).count != values.count ? "Two \(noun)s have the same name."
                : values.contains { $0.utf16.count > 200 } ? "\(question.type == .score ? "A level" : "An option")’s name is up to 200 characters."
                : rows.contains { $0.description.utf16.count > 4000 } ? "A description is up to 4,000 characters."
                : nil
            if let problem { out.options[question.id] = problem }
        }
        return out
    }

    /// What `decisions.decide` gets: the questions named q1, q2 in their order, empty rows left out.
    func input(source: String? = nil) -> [String: JSON] {
        var out: [String: JSON] = ["state": .string(state), "questions": .array(questions.enumerated().map { index, question in
            var raw: [String: JSON] = ["name": .string("q\(index + 1)"), "type": .string(question.type.rawValue), "instructions": .string(question.instructions.trimmingCharacters(in: .whitespacesAndNewlines))]
            if question.type != .yesno {
                raw["options"] = .array(question.filled.map(\.trimmed).map { $0.description.isEmpty ? ["value": .string($0.value)] : ["value": .string($0.value), "description": .string($0.description)] })
            }
            return .object(raw)
        })]
        if let source { out["source"] = .string(source) }
        return out
    }

    /// "92%", and "<1%" or ">99%" for what rounding would make look certain.
    static func percent(_ value: Double) -> String {
        let v = min(1, max(0, value.isFinite ? value : 0))
        if v > 0, v < 0.005 { return "<1%" }
        if v < 1, v > 0.995 { return ">99%" }
        return "\(Int((v * 100).rounded()))%"
    }
}

/// The form is kept while the window is closed, so it opens again on what was asked.
@MainActor @Observable final class DecideModel {
    static let shared = DecideModel()
    /// `decisions.status`; null on a server from before it.
    var status: JSON = .null
    var form = DecideForm()
    var attempted = false
    var source = ""
    var busy = false
    var failure: String?
    var answered: (questions: [String], result: JSON)?
    @ObservationIgnored private var run = 0

    /// The server has a decision model to ask.
    var offered: Bool { status["enabled"].bool && status["source"] != .null }

    func load(_ store: AppStore) async { status = (try? await store.rpc.call("decisions.status")) ?? .null }

    func clear() {
        run += 1
        status = .null; form = DecideForm(); attempted = false; source = ""; busy = false; failure = nil; answered = nil
    }

    func decide(_ store: AppStore) async {
        attempted = true
        guard form.problems.isEmpty, !busy else { return }
        run += 1
        let mine = run, questions = form.questions.map { $0.instructions.trimmingCharacters(in: .whitespacesAndNewlines) }
        let chosen = store.isAdmin && status["sources"].array.contains { $0["id"].string == source } ? source : nil
        busy = true; failure = nil; answered = nil
        do {
            // A local model may have to load first.
            let result = try await store.rpc.call("decisions.decide", form.input(source: chosen), timeout: 120)
            if mine == run { answered = (questions, result) }
        } catch { if mine == run { failure = ChatError.text(error) } }
        if mine == run { busy = false }
    }
}

struct DecideSheet: View {
    let store: AppStore
    @State private var model = DecideModel.shared
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focus: UUID?

    private var problems: DecideForm.Problems { model.attempted ? model.form.problems : .init() }
    private var sources: [JSON] { store.isAdmin ? model.status["sources"].array : [] }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    Section {
                        TextField("Paste an email, a message, a review…", text: $model.form.state, axis: .vertical).lineLimit(4...12).accessibilityLabel("What to decide about")
                        problem(problems.state)
                    } header: { Text("What to decide about") } footer: { Text("Ask the decision model questions about a text. Each answer comes with how likely it is.") }
                    ForEach($model.form.questions) { $question in
                        section($question, index: model.form.questions.firstIndex { $0.id == question.id } ?? 0)
                    }
                    Section {
                        ActionRow(title: "Add question", symbol: "plus") {
                            let question = DecideQuestion()
                            withAnimation { model.form.questions.append(question) }
                            focus = question.id
                        }.disabled(model.form.questions.count >= DecideForm.maxQuestions)
                        if sources.count > 1 { sourcePicker }
                    } footer: { if model.form.questions.count >= DecideForm.maxQuestions { Text("Up to \(DecideForm.maxQuestions) questions here.") } }
                    Section {
                        Button { focus = nil; Task { await model.decide(store); withAnimation { proxy.scrollTo("answers", anchor: .top) } } } label: { Text("Decide") }
                            .buttonStyle(ClayButtonStyle(busy: model.busy)).disabled(model.busy || !model.offered)
                            .keyboardShortcut(.return, modifiers: .command)
                            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                    } footer: { if !model.offered { Text("There’s no decision model to ask right now.") } }
                    outcome
                }
                .listStyle(.insetGrouped).scrollContentBackground(.hidden).background(Theme.sunken).scrollDismissesKeyboard(.interactively)
            }
            .navigationTitle("Decide").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await model.load(store) }
        }
        .tint(Theme.clay).presentationDetents([.large])
    }

    @ViewBuilder private func problem(_ text: String?) -> some View {
        if let text { Text(text).font(.footnote).foregroundStyle(Theme.danger) }
    }

    private var sourcePicker: some View {
        let usual = model.status["source"]
        return PickRow(title: "Ask", selection: $model.source, options: [("", usual["label"].string.isEmpty ? "The usual one" : usual["label"].string)]
            + sources.filter { $0["id"].string != usual["id"].string }.map { ($0["id"].string, "\($0["label"].string) · \($0["provider"].string)\($0["local"].bool ? "" : " · paid")") })
    }

    // MARK: a question

    private func section(_ question: Binding<DecideQuestion>, index: Int) -> some View {
        let value = question.wrappedValue
        return Section {
            Picker("Question \(index + 1) type", selection: Binding(get: { value.type }, set: { next in withAnimation { question.wrappedValue.become(next) } })) {
                ForEach(DecideType.allCases) { Text($0.label).tag($0) }
            }.pickerStyle(.segmented).labelsHidden()
            TextField(value.type.placeholder, text: question.instructions, axis: .vertical).lineLimit(1...5).focused($focus, equals: value.id).accessibilityLabel("Question \(index + 1)")
            problem(problems.instructions[value.id])
            if value.type != .yesno {
                ForEach(question.options) { $option in optionRow($option, in: question) }
                ActionRow(title: "Add \(value.type.noun)", symbol: "plus") {
                    let option = DecideOption()
                    withAnimation { question.wrappedValue.options.append(option) }
                    focus = option.id
                }.disabled(value.options.count >= (value.type == .score ? DecideForm.maxLevels : DecideForm.maxOptions))
                problem(problems.options[value.id])
            }
        } header: {
            HStack {
                Text("Question \(index + 1)")
                Spacer()
                if model.form.questions.count > 1 {
                    Button("Remove") { let id = value.id; withAnimation { model.form.questions.removeAll { $0.id == id } } }.font(.footnote.weight(.medium)).textCase(nil).accessibilityLabel("Remove question \(index + 1)")
                }
            }
        } footer: { if value.type == .score { Text("Levels go from lowest to highest.") } }
    }

    private func optionRow(_ option: Binding<DecideOption>, in question: Binding<DecideQuestion>) -> some View {
        let rows = question.wrappedValue.options, noun = question.wrappedValue.type.noun, index = rows.firstIndex { $0.id == option.wrappedValue.id } ?? 0
        let hint = noun == "option" ? "Option \(index + 1)" : index == 0 ? "Lowest level" : index == rows.count - 1 ? "Highest level" : "Level \(index + 1)"
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                TextField(hint, text: option.value).focused($focus, equals: option.wrappedValue.id).accessibilityLabel("\(noun.capitalized) \(index + 1)")
                Button { withAnimation { option.wrappedValue.described.toggle() } } label: {
                    Image(systemName: option.wrappedValue.description.isEmpty ? "text.bubble" : "text.bubble.fill").foregroundStyle(option.wrappedValue.described ? Theme.clay : Theme.inkMuted).frame(width: 36, height: 36).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel("Describe \(noun) \(index + 1)").accessibilityValue(option.wrappedValue.described ? "Open" : "Closed")
                if rows.count > 2 {
                    Button { let id = option.wrappedValue.id; withAnimation { question.wrappedValue.options.removeAll { $0.id == id } } } label: { Image(systemName: "minus.circle").foregroundStyle(Theme.inkMuted).frame(width: 36, height: 36).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityLabel("Remove \(noun) \(index + 1)")
                }
            }
            if option.wrappedValue.described {
                TextField("What it means, for the model", text: option.description, axis: .vertical).font(.subheadline).foregroundStyle(Theme.inkSecondary).lineLimit(1...4).accessibilityLabel("Description of \(noun) \(index + 1)")
            }
        }
    }

    // MARK: the answers

    @ViewBuilder private var outcome: some View {
        if let failure = model.failure {
            Section { Label(failure, systemImage: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Theme.danger) }.id("answers")
        } else if let (questions, result) = model.answered {
            Section {
                ForEach(Array(result["answers"].array.enumerated()), id: \.offset) { index, answer in
                    VStack(alignment: .leading, spacing: 10) {
                        Text(questions.indices.contains(index) ? questions[index] : "Question \(index + 1)").font(.subheadline.weight(.semibold))
                        DecideAnswerView(answer: answer)
                    }.padding(.vertical, 6)
                }
            } header: { Text("Answers") } footer: {
                let tokens = result["usage"]["inputTokens"].int
                Text([result["model"].string, result["source"]["provider"].string, "\(Int(result["ms"].double.rounded())) ms", "\(ChatText.count(tokens)) input token\(tokens == 1 ? "" : "s")"].filter { !$0.isEmpty }.joined(separator: " · "))
            }.id("answers")
        }
    }
}

/// A bar for each probability, the likeliest one marked.
struct DecideAnswerView: View {
    let answer: JSON

    var body: some View {
        switch answer["type"].string {
        case "yesno": bar("Yes", answer["probability"].double, strong: answer["probability"].double >= 0.5)
        case "choice", "score":
            let score = answer["type"].string == "score", rows = answer["probabilities"].array
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    bar(row["value"].string, row["probability"].double, strong: score ? index == answer["level"].int : row["value"].string == answer["choice"].string)
                }
                let notes = [score ? "Expected level \(String(format: "%g", (answer["score"].double * 10).rounded() / 10)) of 0 to \(max(0, rows.count - 1))" : nil, answer["confidence"].doubleOrNil.map { "Confidence \(DecideForm.percent($0))" }].compactMap { $0 }
                if !notes.isEmpty { Text(notes.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.inkMuted) }
            }
        case "refusal": Text("The model didn’t answer this one.").font(.subheadline).foregroundStyle(Theme.inkMuted)
        default: Text("Update the app to see this answer.").font(.subheadline).foregroundStyle(Theme.inkMuted)
        }
    }

    private func bar(_ label: String, _ value: Double, strong: Bool) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline) {
                Text(label).lineLimit(2)
                Spacer(minLength: 12)
                Text(DecideForm.percent(value)).monospacedDigit()
            }.font(.subheadline.weight(strong ? .medium : .regular)).foregroundStyle(strong ? Theme.ink : Theme.inkSecondary)
            GeometryReader { space in
                Capsule().fill(Theme.fill).overlay(alignment: .leading) { Capsule().fill(strong ? Theme.clay : Theme.inkMuted.opacity(0.5)).frame(width: space.size.width * min(1, max(0, value))) }
            }.frame(height: 7)
        }.accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityValue(DecideForm.percent(value) + (strong ? ", most likely" : ""))
    }
}
