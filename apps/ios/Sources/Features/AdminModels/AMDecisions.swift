import SwiftUI

// Settings › Admin › Decision models: whether Atelier asks one, which one, the services added only for them, Auto mode's
// check and how it compares with the reviewer, and what else Atelier uses one for. A port of the desktop's
// decisions-page.tsx, decision-service-dialog.tsx and named-decision-model-dialog.tsx, wording included.

// MARK: - Data

struct AMDecisionSource: Identifiable, Equatable, Sendable {
    let id: String
    let label: String
    let provider: String
    let local: Bool
    init?(json: JSON) {
        guard let id = json["id"].stringOrNil else { return nil }
        self.id = id
        label = json["label"].string
        provider = json["provider"].string
        local = json["local"].bool
    }
    var title: String { "\(label) · \(provider)" }
}

struct AMDecisionMiss: Identifiable, Equatable, Sendable {
    let id: Int
    let at: Date?
    let tool: String
    let summary: String
    let verdict: String
}

struct AMDecisionComparison: Equatable, Sendable {
    let checked: Int
    let bothAllowed: Int
    let wronglyAllowed: Int
    let leftToReviewer: Int
    let approved: Int
    let medianMs: Double?
    let since: Date?
    let misses: [AMDecisionMiss]

    init?(json: JSON) {
        guard json != .null else { return nil }
        checked = json["checked"].int
        bothAllowed = json["bothAllowed"].int
        wronglyAllowed = json["wronglyAllowed"].int
        leftToReviewer = json["leftToReviewer"].int
        approved = json["approved"].int
        medianMs = json["medianMs"].doubleOrNil
        since = json["since"].date
        misses = json["misses"].array.enumerated().map { AMDecisionMiss(id: $0, at: $1["at"].date, tool: $1["tool"].string, summary: $1["summary"].string, verdict: $1["verdict"].string) }
    }

    /// Only the numbers the server counted, nothing worked out here.
    var summary: String {
        guard checked > 0 else { return "Nothing compared yet. This fills in as Auto mode reviews actions." }
        let from = since.map { " since \($0.formatted(.dateTime.day().month(.abbreviated)))" } ?? ""
        return "Compared on \(AMFormat.plural(checked, "action"))\(from): both allowed \(bothAllowed), it left \(leftToReviewer) to the reviewer, it would have let through \(wronglyAllowed) the reviewer stopped."
    }
}

struct AMDecisionStatus: Equatable, Sendable {
    let source: AMDecisionSource?
    let sources: [AMDecisionSource]
    let comparison: AMDecisionComparison?
    let problems: [String]
    let providers: [AMDecisionProvider]

    init(json: JSON) {
        source = AMDecisionSource(json: json["source"])
        sources = json["sources"].array.compactMap(AMDecisionSource.init)
        comparison = AMDecisionComparison(json: json["comparison"])
        problems = json["problems"].array.map { "Couldn't ask \($0["provider"].string): \($0["error"].string)" }
        providers = json["providers"].array.map { AMDecisionProvider(id: $0["id"].string, name: $0["name"].string) }
    }

    func isGone(_ chosen: String?) -> Bool { chosen.map { id in !sources.contains { $0.id == id } } ?? false }

    /// What the automatic choice comes to, when nothing (or nothing that is still there) is chosen.
    func automatic(chosen: String?) -> String? {
        guard chosen == nil || isGone(chosen) else { return nil }
        return source.map { "Automatic: \($0.label) on \($0.provider)." } ?? "Automatic picks no paid model by itself: choose one to use it."
    }
}
struct AMDecisionProvider: Identifiable, Hashable, Sendable { let id: String; let name: String }

enum AMDecisionMode: String, CaseIterable, Identifiable {
    case off, compare, approve
    var id: String { rawValue }
    var label: String {
        switch self {
        case .off: "Off"
        case .compare: "Compare with the reviewer"
        case .approve: "Approve what it is sure of"
        }
    }
    var line: String {
        switch self {
        case .off: "Auto mode's reviewer looks at every action on its own, as before."
        case .compare: "The decision model looks at each action Auto mode reviews, side by side with the reviewer. Nothing changes: this measures how it would do."
        case .approve: "Actions it is sure are fine run at once, without the reviewer. Anything else still goes to the reviewer. Dangerous commands, anything outside the folder and connectors keep asking as before."
        }
    }
}

struct AMDecisionPreset: Identifiable, Equatable, Sendable {
    let key: String
    let name: String
    let baseURL: String
    let keyURL: String?
    let models: [String]
    let help: String
    var id: String { key }

    static let all = [
        AMDecisionPreset(key: "typesafe", name: "TypeSafe Jev", baseURL: "https://api.typesafe.ai", keyURL: "https://console.typesafe.ai/keys", models: ["jev-latest"],
                         help: "Jev, the decision model this format comes from. About a tenth of a second; you pay for what it reads."),
        AMDecisionPreset(key: "decisionmodels", name: "Decision Models", baseURL: "https://api.decisionmodels.io", keyURL: "https://decisionmodels.io/", models: ["s1-fast", "s1-pro"],
                         help: "Open-weight decision models in Jev's format, with servers in the EU."),
        custom,
    ]
    static let custom = AMDecisionPreset(key: "custom", name: "Another System One server", baseURL: "", keyURL: nil, models: [],
                                         help: "Any server that answers POST /v1/systemone: llama.cpp's llama-server, NVIDIA Dynamo, your own.")
    /// The preset a saved service came from; one added another way counts as "another System One server".
    static func of(_ service: JSON) -> AMDecisionPreset { all.first { $0.key == service["preset"].string } ?? custom }
}

struct AMDecisionServiceForm: Equatable {
    enum Field: Hashable { case name, address, models }
    var preset: AMDecisionPreset
    var name: String
    var address: String
    /// A new key; empty keeps the saved one.
    var apiKey = ""
    /// Comma-separated.
    var models: String

    init(preset: AMDecisionPreset) {
        self.preset = preset
        name = preset.key == "custom" ? "" : preset.name
        address = preset.baseURL
        models = preset.models.joined(separator: ", ")
    }
    init(service: JSON) {
        preset = .of(service)
        name = service["name"].string
        address = service["baseUrl"].string
        models = service["models"].strings.joined(separator: ", ")
    }

    /// "a, b , ,c" as ["a", "b", "c"], each once.
    static func parseModels(_ text: String) -> [String] {
        var seen: [String] = []
        for part in text.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) where !part.isEmpty && !seen.contains(part) { seen.append(part) }
        return seen
    }
    /// The address as the server wants it: no trailing slash, no `/v1`.
    static func normalized(_ url: String) -> String {
        url.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "/+$", with: "", options: .regularExpression).replacingOccurrences(of: "/v1$", with: "", options: .regularExpression)
    }

    func errors() -> [Field: String] {
        var errors: [Field: String] = [:]
        let title = name.trimmingCharacters(in: .whitespaces)
        if title.isEmpty { errors[.name] = "Give it a name." } else if title.count > 80 { errors[.name] = "Up to 80 characters." }
        if !AMForm.isHTTPURL(Self.normalized(address)) { errors[.address] = "Enter its address, such as https://api.example.com." }
        let list = Self.parseModels(models)
        if list.count > 50 { errors[.models] = "Up to 50 models." } else if list.contains(where: { $0.count > 200 }) { errors[.models] = "A model's name is up to 200 characters." }
        return errors
    }

    /// What the server gets: the id of the one being edited, and a key only when one was typed.
    func draft(existing: JSON?) -> [String: JSON] {
        var draft: [String: JSON] = [
            "name": .string(name.trimmingCharacters(in: .whitespaces)),
            "type": .string(existing?["type"].stringOrNil ?? "systemone"),
            "baseUrl": .string(Self.normalized(address)),
            "preset": .string(existing?["preset"].stringOrNil ?? preset.key),
        ]
        if let id = existing?["id"].stringOrNil { draft["id"] = .string(id) }
        let key = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        if !key.isEmpty { draft["apiKey"] = .string(key) }
        let list = Self.parseModels(models)
        if !list.isEmpty { draft["models"] = .array(list.map(JSON.string)) }
        return draft
    }

    /// "It answered in 84 ms. Models: s1-fast, s1-pro." or why it didn't.
    static func summary(_ test: JSON) -> String {
        guard test["ok"].bool else { return test["error"].stringOrNil ?? "It didn't answer." }
        let time = test["ms"].doubleOrNil.map { "It answered in \(Int($0.rounded())) ms." } ?? "It answered."
        let models = test["models"].strings
        if models.isEmpty { return "\(time) It lists no models: type the ones to use." }
        return "\(time) \(models.count == 1 ? "Model" : "Models"): \(models.joined(separator: ", "))."
    }
}

// MARK: - The model

@MainActor @Observable final class AMDecisionsModel {
    let store: AppStore
    let api: AMAPI
    let settings: AMSettings
    let resource: Resource<AMDecisionStatus>
    private(set) var secrets: [AMSecret] = []

    init(store: AppStore) {
        self.store = store
        let api = AMAPI(store: store), settings = AMSettings(store: store)
        self.api = api; self.settings = settings
        resource = Resource {
            try await settings.load()
            // A server from before decision models has no such block in its settings.
            guard settings.value(["decisions"]) != .null else { throw AMFailure.unsupported }
            return AMDecisionStatus(json: try await api.call("decisions.status"))
        }
    }

    func loadSecrets() async { if let list = await api.optional("secrets.list") { secrets = list.array.map(AMSecret.init) } }
    func take(_ json: JSON) { resource.set(AMDecisionStatus(json: json)) }

    var services: [JSON] { settings.value(["decisions", "services"]).array }
    var chosen: String? { settings.value(["decisions", "source"]).stringOrNil }
    /// A mode from a newer server than the app: none is marked, so nothing false is shown.
    var mode: AMDecisionMode? { AMDecisionMode(rawValue: settings.value(["decisions", "autoMode"]).stringOrNil ?? "compare") }

    func choose(_ id: String?) async -> Bool {
        await store.attempt {
            if let id { try await self.settings.set(["decisions", "source"], .string(id)) } else { try await self.settings.reset(["decisions", "source"]) }
            await self.resource.reload()
        }
    }
    func setMode(_ mode: AMDecisionMode) { Task { await store.attempt { try await self.settings.set(["decisions", "autoMode"], .string(mode.rawValue)) } } }

    func save(_ form: AMDecisionServiceForm, existing: JSON?) async throws {
        take(try await api.call("decisions.saveService", form.draft(existing: existing)))
        try? await settings.load()
        await loadSecrets()
    }
    func remove(_ id: String) async {
        await store.attempt {
            self.take(try await self.api.call("decisions.removeService", ["id": .string(id)]))
            try? await self.settings.load()
        }
        await loadSecrets()
    }
    func resetComparison() async { await store.attempt { self.take(try await self.api.call("decisions.resetComparison")) } }
}

// MARK: - The page

struct DecisionsSettings: View {
    let store: AppStore
    @State private var model: AMDecisionsModel
    @State private var editing: AMDecisionEditing?
    @State private var launched: String?
    @State private var removing: JSON?
    @State private var resetting = false

    init(store: AppStore) {
        self.store = store
        _model = State(initialValue: AMDecisionsModel(store: store))
    }

    private var on: Bool { model.settings.value(["decisions", "enabled"]).boolOrNil != false }

    var body: some View {
        AMResourcePage(title: "Decision models", resource: model.resource) { status in
            Section {
                ToggleRow(title: "Use decision models", subtitle: "Off: nothing in Atelier asks a decision model, whatever is set up here.", isOn: model.settings.toggle(store, ["decisions", "enabled"], default: true))
                if on { sourceRow(status) }
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Models that don't write. They read a text and answer set questions about it, yes or no, one of a few options or a level on a scale, with how likely each answer is.")
                    if on, status.isGone(model.chosen) { Text("The model chosen is no longer offered: Atelier uses the automatic choice until you choose another.").foregroundStyle(Theme.danger) }
                    if on, !status.sources.isEmpty, let text = status.automatic(chosen: model.chosen) { Text(text) }
                    if on, status.sources.isEmpty {
                        Text("None found yet. Pull nimble or tev1 into Ollama 0.35 or later, load a decision model in LM Studio, or add a service below.\(status.providers.isEmpty ? "" : " Or name a decision model of a provider set up already.")")
                    }
                    if on { ForEach(status.problems, id: \.self) { Text($0) } }
                }
            }
            if on {
                servicesSection
                autoModeSection(status)
                if model.mode != .off, let comparison = status.comparison { comparisonSection(comparison) }
                Section {
                    ToggleRow(title: "Let the assistant sort many things at once", subtitle: "Gives conversations a Decide tool that puts the same questions to many texts in one go, such as a full inbox.", isOn: model.settings.toggle(store, ["decisions", "tool"], default: true))
                    ToggleRow(title: "Use it for Atelier's small choices", subtitle: "Whether a reply asks you something, which web search fits, and whether a conversation has something to remember.", isOn: model.settings.toggle(store, ["decisions", "helpers"], default: true))
                } header: { Text("What else uses it") }
            }
        }
        .task {
            await model.loadSecrets()
            guard let route = AMLaunch.parts else { return }
            if model.resource.value == nil { await model.resource.reload() }
            switch route.head {
            case "add": editing = AMDecisionEditing(service: nil)
            case "edit": editing = model.services.first { $0["id"].string == route.tail }.map { AMDecisionEditing(service: $0) }
            case "source", "name": launched = route.head
            default: break
            }
        }
        .onServerEvent("decisions.changed") { model.take($0) }
        .onServerEvent("providers.changed") { _ in Task { await model.resource.reload() } }
        .sheet(item: $editing) { AMDecisionServiceSheet(model: model, existing: $0.service) }
        .navigationDestination(item: $launched) { name in
            if name == "name" { AMNamedDecisionPage(model: model) {} } else { AMDecisionSourcePage(model: model) }
        }
        .asks("Remove \(removing?["name"].string ?? "this service")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { service in
            Button("Remove", role: .destructive) { Task { await model.remove(service["id"].string) } }
        } message: { _ in Text("Its decision models are no longer offered here. If Atelier was using one, it goes back to the automatic choice.") }
        .asks("Reset the comparison?", isPresented: $resetting) {
            Button("Reset", role: .destructive) { Task { await model.resetComparison() } }
        } message: { Text("Its numbers and the list of misses are cleared, and counting starts again from now.") }
    }

    @ViewBuilder private func sourceRow(_ status: AMDecisionStatus) -> some View {
        if status.sources.isEmpty {
            if !status.providers.isEmpty {
                NavigationLink { AMNamedDecisionPage(model: model) {} } label: { NavRow(title: "Name a model…") }
            }
        } else {
            NavigationLink { AMDecisionSourcePage(model: model) } label: {
                PersonalChoiceLabel(title: "Decision model", subtitle: "Automatic picks a service added here or a model on a server you run, never a paid model by itself.",
                                    value: status.sources.first { $0.id == model.chosen }?.label ?? "Automatic")
            }
        }
    }

    private var servicesSection: some View {
        Section {
            ForEach(model.services, id: \.self) { service in
                AMDecisionServiceRow(model: model, service: service, edit: { editing = AMDecisionEditing(service: service) }, remove: { removing = service })
            }
            ActionRow(title: "Add service", symbol: "plus") { editing = AMDecisionEditing(service: nil) }
        } header: { Text("Decision services") } footer: {
            Text("Services just for decision models. Models of the providers set up already, such as Ollama, OpenAI or OpenRouter, need nothing here.")
        }
    }

    private func autoModeSection(_ status: AMDecisionStatus) -> some View {
        // What the comparison found so far is worth reading before letting it approve on its own.
        let misses = model.mode == .compare ? status.comparison?.wronglyAllowed ?? 0 : 0
        return Section {
            ForEach(AMDecisionMode.allCases) { mode in
                Button { if model.mode != mode { model.setMode(mode) } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(mode.label).foregroundStyle(Theme.ink)
                            Text(mode.line).font(.footnote).foregroundStyle(Theme.inkMuted)
                            if mode == .approve, misses > 0 {
                                Text("In the comparison so far it would have let through \(AMFormat.plural(misses, "action")) the reviewer stopped.").font(.footnote).foregroundStyle(Theme.warning)
                            }
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.clay).opacity(model.mode == mode ? 1 : 0).accessibilityHidden(true)
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(model.mode == mode ? .isSelected : [])
            }
        } header: { Text("Auto mode") } footer: {
            if status.source == nil { Text("Nothing checks yet: it starts once there is a decision model.") }
        }
    }

    private func comparisonSection(_ comparison: AMDecisionComparison) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(comparison.summary)
                if model.mode == .approve || comparison.approved > 0 { Text("It let \(AMFormat.plural(comparison.approved, "action")) run without the reviewer.") }
                if let ms = comparison.medianMs { Text("It usually answers in \(Int(ms.rounded())) ms.") }
            }.font(.subheadline).foregroundStyle(Theme.inkSecondary).padding(.vertical, 2)
            if !comparison.misses.isEmpty {
                DisclosureGroup("What it would have let through") {
                    ForEach(comparison.misses) { miss in
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) {
                                Text(miss.at?.formatted(.dateTime.day().month(.abbreviated).hour().minute()) ?? "")
                                Text(miss.tool).font(.mono(.caption))
                            }.font(.caption).foregroundStyle(Theme.inkMuted)
                            Text(miss.summary).font(.subheadline).foregroundStyle(Theme.ink)
                            Text("The reviewer: \(miss.verdict)").font(.footnote).foregroundStyle(Theme.inkMuted)
                        }.accessibilityElement(children: .combine)
                    }
                }
            }
            if comparison.checked > 0 || comparison.approved > 0 { ActionRow(title: "Reset", symbol: "arrow.counterclockwise") { resetting = true } }
        } header: { Text("Compared with the reviewer") } footer: { Text("What the decision model would have done with the actions Auto mode's reviewer looked at.") }
    }
}

struct AMDecisionEditing: Identifiable { let service: JSON?; var id: String { service?["id"].string ?? "new" } }

private struct AMDecisionServiceRow: View {
    let model: AMDecisionsModel
    let service: JSON
    let edit: () -> Void
    let remove: () -> Void
    @State private var testing = false
    @State private var result: (ok: Bool, text: String)?

    var body: some View {
        let preset = AMDecisionPreset.of(service)
        let models = service["models"].strings
        let key = AMForm.keyHint(service["apiKey"].stringOrNil, secrets: model.secrets)
        let meta = [AMFormat.address(service["baseUrl"].string), models.isEmpty ? "Lists its own models" : models.joined(separator: ", "), key.map { "Key\u{00A0}\($0)" }].compactMap { $0 }.joined(separator: " · ")
        HStack(spacing: 12) {
            IconTile(symbol: preset.key == "custom" ? "server.rack" : "cloud")
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(service["name"].string).foregroundStyle(Theme.ink).lineLimit(1)
                    if service["name"].string != preset.name { StatusBadge(text: preset.name).lineLimit(1) }
                }
                Text(meta).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(2)
                if testing { Text("Testing…").font(.footnote).foregroundStyle(Theme.inkMuted) }
                else if let result { Text(result.text).font(.footnote).foregroundStyle(result.ok ? Theme.success : Theme.danger) }
            }
            Spacer(minLength: 4)
            Menu {
                Button("Test", systemImage: "arrow.clockwise") { test() }
                Button("Edit", systemImage: "pencil", action: edit)
                Divider()
                Button("Remove", systemImage: "trash", role: .destructive, action: remove)
            } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle()) }
                .foregroundStyle(Theme.inkSecondary).accessibilityLabel("\(service["name"].string) options")
        }
        .opacity(service["enabled"].boolOrNil == false ? 0.6 : 1)
    }

    private func test() {
        testing = true; result = nil
        Task {
            defer { testing = false }
            do {
                let answer = try await model.api.call("decisions.testService", AMDecisionServiceForm(service: service).draft(existing: service))
                result = (answer["ok"].bool, AMDecisionServiceForm.summary(answer))
            } catch is CancellationError {} catch { result = (false, AMFailure.from(error).localizedDescription) }
        }
    }
}

// MARK: - Which one

private struct AMDecisionSourcePage: View {
    let model: AMDecisionsModel
    @State private var naming = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let status = model.resource.value
        let sources = status?.sources ?? []
        let chosen = status?.isGone(model.chosen) == false ? model.chosen : nil
        SettingsPage(title: "Decision model") {
            Section {
                row("Automatic", subtitle: status?.source.map { "Now \($0.label) on \($0.provider)" }, selected: chosen == nil) { choose(nil) }
            } footer: { Text("Automatic picks a service added here or a model on a server you run, never a paid model by itself.") }
            Section {
                ForEach(sources) { source in row(source.label, subtitle: "\(source.provider) · \(source.local ? "local" : "paid")", selected: source.id == chosen) { choose(source.id) } }
            }
            if status?.providers.isEmpty == false {
                Section { Button { naming = true } label: { NavRow(title: "A model of a provider…") }.buttonStyle(.plain) }
            }
        }
        .navigationDestination(isPresented: $naming) { AMNamedDecisionPage(model: model) { dismiss() } }
    }
    private func choose(_ id: String?) { Task { if await model.choose(id) { dismiss() } } }
    private func row(_ title: String, subtitle: String?, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(Theme.ink)
                    if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(Theme.inkMuted) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.clay).accessibilityHidden(true) }
            }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A model of a provider set up already, named by hand: for a server that can't say which of its models decide. Try asks it
/// a yes-or-no question first, so a server without decision models says so before it is used.
private struct AMNamedDecisionPage: View {
    let model: AMDecisionsModel
    let used: () -> Void
    @State private var provider = ""
    @State private var name = ""
    @State private var trying = false
    @State private var saving = false
    @State private var outcome: (ok: Bool, text: String)?
    @Environment(\.dismiss) private var dismiss

    private var providers: [AMDecisionProvider] { model.resource.value?.providers ?? [] }
    private var providerID: String { provider.isEmpty ? providers.first?.id ?? "" : provider }
    private var typed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var source: String? { providerID.isEmpty || typed.isEmpty ? nil : "text:\(providerID):\(typed)" }
    private var suggestions: [String] {
        let mine = model.store.models.filter { $0["providerId"].string == providerID }.map { $0["modelId"].string }
        let found = typed.isEmpty ? mine : mine.filter { $0.localizedCaseInsensitiveContains(typed) && $0 != typed }
        return Array(found.prefix(8))
    }

    var body: some View {
        SettingsPage(title: "A model of a provider") {
            Section {
                PickRow(title: "Provider", selection: Binding(get: { providerID }, set: { provider = $0; outcome = nil }), options: providers.map { ($0.id, $0.name) })
                FieldRow(title: "Model", placeholder: "nimble", text: Binding(get: { name }, set: { name = $0; outcome = nil }), mono: true)
            } footer: { Text("Name a decision model of a provider set up already, as its server calls it: LM Studio, llama.cpp, Ollama or another OpenAI-compatible server. Such as nimble or bespokelabs/nimble.") }
            if !suggestions.isEmpty {
                Section("Models of this provider") {
                    ForEach(suggestions, id: \.self) { item in
                        Button { name = item; outcome = nil } label: { Text(item).font(.mono(.subheadline)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }.buttonStyle(.plain)
                    }
                }
            }
            Section {
                ActionRow(title: "Try", symbol: "play", busy: trying) { tryIt() }.disabled(source == nil)
                if let outcome { AMOutcome(kind: outcome.ok ? .good : .bad, text: outcome.text) }
            }
            AMButtonRow { Button("Use it") { use() }.buttonStyle(ClayButtonStyle(busy: saving)).disabled(source == nil || saving) }
        }
        .keepsDraft(!typed.isEmpty)
    }

    private func tryIt() {
        guard let source else { return }
        trying = true; outcome = nil
        Task {
            defer { trying = false }
            do {
                let result = try await model.api.call("decisions.decide", ["source": .string(source), "state": "The sky is blue.", "questions": [["name": "probe", "type": "yesno", "instructions": "Is this sentence about the sky?"]]])
                if source == self.source { outcome = (true, "It answered in \(result["ms"].int) ms.") }
            } catch is CancellationError {} catch { outcome = (false, AMFailure.from(error).localizedDescription) }
        }
    }
    private func use() {
        guard let source else { return }
        saving = true
        Task { if await model.choose(source) { dismiss(); used() }; saving = false }
    }
}

// MARK: - Adding or editing a service

private struct AMDecisionServiceSheet: View {
    let model: AMDecisionsModel
    let existing: JSON?
    @State private var preset: AMDecisionPreset?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let existing { AMDecisionServiceEditor(model: model, existing: existing, form: AMDecisionServiceForm(service: existing)) { dismiss() } }
                else {
                    SettingsPage(title: "Add decision service") {
                        Section {
                            ForEach(AMDecisionPreset.all) { preset in
                                Button { self.preset = preset } label: {
                                    HStack(spacing: 12) {
                                        IconTile(symbol: preset.key == "custom" ? "server.rack" : "cloud", size: 34)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(preset.name).foregroundStyle(Theme.ink)
                                            Text(preset.help).font(.footnote).foregroundStyle(Theme.inkMuted)
                                        }
                                        Spacer(minLength: 4)
                                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.inkMuted)
                                    }.contentShape(Rectangle())
                                }.buttonStyle(.plain)
                            }
                        } footer: { Text("Choose the service that answers. Decision models of the providers set up already need none of this.") }
                    }
                    .navigationDestination(item: Binding(get: { preset?.key }, set: { if $0 == nil { preset = nil } })) { key in
                        AMDecisionServiceEditor(model: model, existing: nil, form: AMDecisionServiceForm(preset: AMDecisionPreset.all.first { $0.key == key } ?? .custom)) { dismiss() }
                    }
                }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .tint(Theme.clay)
        .holdsDrafts()
    }
}

private struct AMDecisionServiceEditor: View {
    let model: AMDecisionsModel
    let existing: JSON?
    @State var form: AMDecisionServiceForm
    let done: () -> Void
    @State private var attempted = false
    @State private var testing = false
    @State private var saving = false
    @State private var outcome: (ok: Bool, text: String)?

    var body: some View {
        let errors = attempted ? form.errors() : [:]
        let stored = AMForm.keyHint(existing?["apiKey"].stringOrNil, secrets: model.secrets)
        SettingsPage(title: existing.map { "Edit \($0["name"].string)" } ?? "Add \(form.preset.name)") {
            Section {
                VStack(alignment: .leading, spacing: 4) { FieldRow(title: "Name", placeholder: "Name", text: $form.name, autocapitalize: true); AMFieldError(text: errors[.name]) }
                VStack(alignment: .leading, spacing: 4) { FieldRow(title: "Address", placeholder: "https://decisions.example.com", text: $form.address, keyboard: .URL); AMFieldError(text: errors[.address]) }
            } footer: { Text("\(form.preset.help) The address goes without /v1.") }
            Section {
                if let stored { ValueRow(title: "Saved key", value: stored, mono: true) }
                FieldRow(placeholder: stored != nil ? "New key" : form.preset.keyURL != nil ? "Paste your API key" : "Optional", text: $form.apiKey, secure: true)
                if let url = form.preset.keyURL { AMLinkRow(title: "Get a key", url: url) }
            } header: { Text("API key") } footer: { Text(stored != nil ? "The saved key stays unless you replace it." : "Stored encrypted by Atelier, never in settings files.") }
            Section {
                VStack(alignment: .leading, spacing: 4) { FieldRow(placeholder: "Asked of the service", text: $form.models, mono: true); AMFieldError(text: errors[.models]) }
            } header: { Text("Models") } footer: { Text("Optional, separated by commas. Left empty, the service lists its own.") }
            Section {
                ActionRow(title: testing ? "Testing…" : "Test", symbol: "waveform.path.ecg", busy: testing) { test() }
                if let outcome { AMOutcome(kind: outcome.ok ? .good : .bad, text: outcome.text) }
            }
            AMButtonRow { Button(existing == nil ? "Add service" : "Save") { save() }.buttonStyle(ClayButtonStyle(busy: saving)).disabled(saving) }
        }
        .onChange(of: form) { outcome = nil }
        .keepsDraft(of: form)
    }

    private func test() {
        attempted = true
        guard form.errors().isEmpty else { return }
        let asked = form
        testing = true; outcome = nil
        Task {
            defer { testing = false }
            do {
                let answer = try await model.api.call("decisions.testService", asked.draft(existing: existing))
                if asked == form { outcome = (answer["ok"].bool, AMDecisionServiceForm.summary(answer)) }
            } catch is CancellationError {} catch { if asked == form { outcome = (false, AMFailure.from(error).localizedDescription) } }
        }
    }

    private func save() {
        attempted = true
        guard form.errors().isEmpty else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await model.save(form, existing: existing)
                model.store.notify("\(existing == nil ? "Added" : "Saved") \(form.name.trimmingCharacters(in: .whitespaces))")
                done()
            } catch is CancellationError {} catch { outcome = (false, AMFailure.from(error).localizedDescription) }
        }
    }
}
