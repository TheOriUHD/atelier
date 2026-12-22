import SwiftUI

// Models: the combined list from every provider, what an admin changed about each one, and the defaults.

struct AMModel: Identifiable, Equatable, Sendable {
    let ref: String
    let providerID: String
    let modelID: String
    var displayName: String
    var contextLength: Int
    var calculatedContext: Int?
    var maxOutput: Int
    let tools: String
    let vision: Bool
    let reasoning: String
    var hidden: Bool
    var favorite: Bool
    let manual: Bool
    let free: Bool
    let source: String
    let effortLevels: [String]
    let recommended: [String: String]
    let temperature: Double?
    let personal: Bool
    /// Its provider can't be reached: listed, but nobody is offered it until the provider answers again.
    let away: Bool
    /// Where the memory budget's calculation of its context stands: "calculated", "too-large", "unsupported", "unknown-size",
    /// "not-applicable" or "pending". Nil when its provider has no budget, or the server is older than the calculation.
    let calculation: String?
    let calculationDetail: String?
    let unsizedArchitecture: String?
    /// The prompt size in use ("light", "standard" or "max") and what the automatic choice gives the model. Nil from a
    /// server before prompt sizes, which only knows the two tiers.
    let promptSize: String?
    let promptSizeAuto: String?
    var id: String { ref }

    init(json: JSON) {
        ref = json["ref"].string
        providerID = json["providerId"].string
        modelID = json["modelId"].string
        displayName = json["displayName"].string
        contextLength = json["contextLength"].int
        calculatedContext = json["calculatedContextLength"].intOrNil
        maxOutput = json["maxOutput"].int
        tools = json["capabilities"]["tools"].string
        vision = json["capabilities"]["vision"].bool
        reasoning = json["capabilities"]["reasoning"].string
        hidden = json["hidden"].bool
        favorite = json["favorite"].bool
        manual = json["manual"].bool
        free = json["free"].bool
        source = json["source"].string
        effortLevels = json["effortLevels"].strings
        var recommended: [String: String] = [:]
        for (mode, level) in json["recommendedEffort"].entries { if let text = level.stringOrNil { recommended[mode] = text } }
        self.recommended = recommended
        temperature = json["temperature"].doubleOrNil
        personal = json["personal"] != .null
        away = json["available"].boolOrNil == false
        calculation = json["calculation"]["state"].stringOrNil
        calculationDetail = json["calculation"]["detail"].stringOrNil
        unsizedArchitecture = json["contextUnsized"]["architecture"].stringOrNil
        promptSize = json["promptSize"].stringOrNil
        promptSizeAuto = json["promptSizeAuto"].stringOrNil
    }

    /// Under the context length: why the number is what it is, for a provider with a memory budget.
    var calculationLabel: String? {
        switch calculation ?? "" {
        case "calculated": "Calculated from the memory budget"
        case "too-large": "Doesn't fit the memory budget"
        case "unsupported": unsizedArchitecture.map { "\($0) isn't supported" } ?? "Metadata unreadable"
        case "unknown-size": "Size unknown"
        case "not-applicable": "Not applicable"
        case "pending": "Not calculated yet"
        default: nil
        }
    }

    var toolsLabel: String { tools == "prompted" ? "Prompted tools" : tools == "none" ? "No tools" : "Tools" }

    /// The words under a model's name: "200K context, vision, reasoning".
    var summary: String {
        var parts = ["\(AMFormat.tokens(calculatedContext ?? contextLength)) context"]
        if vision { parts.append("vision") }
        if reasoning != "none" { parts.append("reasoning") }
        if tools == "prompted" { parts.append("prompted tools") } else if tools == "none" { parts.append("no tools") }
        if free { parts.append("free") }
        return parts.joined(separator: ", ")
    }

    var sourceText: String {
        switch source {
        case "detected": "Read from the provider"
        case "catalog": "From Atelier's catalog of known models"
        case "override": "Includes changes made here"
        default: "Atelier's defaults: the provider didn't say"
        }
    }
}

struct AMModelsSnapshot {
    var models: [AMModel]
    var providerNames: [String: String]
    /// Providers that are on but list no model, so a model can be added to them by name.
    var providerOrder: [String]
    var providerTypes: [String: AMProviderType] = [:]
    var statuses: [AMProviderStatus] = []

    /// Whether a provider can't be reached now. The server marks its models; one that lists none is judged by its last check,
    /// and a plan by its models alone (its check says whether someone signed in, not whether it is there).
    func isAway(_ id: String) -> Bool {
        let discovered = models.filter { $0.providerID == id && !$0.manual }
        if !discovered.isEmpty { return discovered.allSatisfy(\.away) }
        guard let status = status(of: id), status.checkedAt > 0, !status.ok else { return false }
        return providerTypes[id].map { ![.chatgpt, .copilot, .claudeCode].contains($0) } ?? true
    }
    func status(of id: String) -> AMProviderStatus? { statuses.first { $0.providerID == id } }
}

enum AMModelScope: String, CaseIterable, Identifiable {
    case all = "All", visible = "In the picker", hidden = "Hidden"
    var id: String { rawValue }
}

struct AMModelFilter: Equatable {
    var scope: AMModelScope = .all
    var favoritesOnly = false
    var tools = false
    var vision = false
    var reasoning = false
    var free = false
    var search = ""

    var active: Bool { favoritesOnly || tools || vision || reasoning || free }

    func matches(_ model: AMModel, providerName: String) -> Bool {
        switch scope {
        case .all: break
        case .visible: if model.hidden { return false }
        case .hidden: if !model.hidden { return false }
        }
        if favoritesOnly, !model.favorite { return false }
        if tools, model.tools == "none" { return false }
        if vision, !model.vision { return false }
        if reasoning, model.reasoning == "none" { return false }
        if free, !model.free { return false }
        let query = search.trimmingCharacters(in: .whitespaces).lowercased()
        if query.isEmpty { return true }
        return "\(model.displayName) \(model.modelID) \(providerName)".lowercased().contains(query)
    }
}

/// What the override form holds while it is edited; every field is text so an empty one means "what was detected".
struct AMOverrideForm: Equatable {
    var displayName = ""
    var contextLength = ""
    var maxOutput = ""
    var temperature = ""
    var toolCalling = "auto"
    var vision = "auto"
    /// The older two-way choice ("full" or "compact"), the only one a server before prompt sizes takes.
    var promptTier = "auto"
    var promptSize = "auto"
    /// Added after Atelier's own prompt whenever this model is used.
    var systemPrompt = ""

    static let longestPrompt = 20_000
    static let sizes = ["light", "standard", "max"]
    static func sizeLabel(_ size: String) -> String { size == "light" ? "Light" : size == "max" ? "Max" : "Standard" }
    /// One plain line for the chosen size.
    static func sizeHelp(_ size: String) -> String {
        switch size {
        case "light": "Light: the rules only. Saves tokens and leaves room in a small context window."
        case "standard": "Standard: the rules, each with its reason."
        case "max": "Max: Standard plus long guides with worked examples, about 15,000 tokens. Worth it where the prompt is cached."
        default: "Automatic: Atelier picks the size that fits this model."
        }
    }
    /// The size stored overrides ask for; one that only has the older tier shows as that tier's size.
    static func size(of overrides: JSON) -> String {
        if let size = overrides["promptSize"].stringOrNil { return size }
        guard let tier = overrides["promptTier"].stringOrNil else { return "auto" }
        return tier == "compact" ? "light" : "standard"
    }

    enum Field: Hashable { case name, context, output, temperature, systemPrompt }

    init() {}
    init(overrides: JSON) {
        displayName = overrides["displayName"].string
        contextLength = overrides["contextLength"].intOrNil.map(String.init) ?? ""
        maxOutput = overrides["maxOutputTokens"].intOrNil.map(String.init) ?? ""
        temperature = overrides["temperature"].doubleOrNil.map { String($0) } ?? ""
        toolCalling = overrides["toolCalling"].stringOrNil ?? "auto"
        vision = overrides["vision"].boolOrNil.map { $0 ? "yes" : "no" } ?? "auto"
        promptTier = overrides["promptTier"].stringOrNil ?? "auto"
        promptSize = Self.size(of: overrides)
        systemPrompt = overrides["systemPrompt"].string
    }

    func errors() -> [Field: String] {
        var errors: [Field: String] = [:]
        if !contextLength.trimmingCharacters(in: .whitespaces).isEmpty, (Int(contextLength.trimmingCharacters(in: .whitespaces)) ?? 0) < 1 { errors[.context] = "Enter a whole number of tokens." }
        if !maxOutput.trimmingCharacters(in: .whitespaces).isEmpty, (Int(maxOutput.trimmingCharacters(in: .whitespaces)) ?? 0) < 1 { errors[.output] = "Enter a whole number of tokens." }
        let text = temperature.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        if !text.isEmpty { if let value = Double(text), (0...2).contains(value) {} else { errors[.temperature] = "Enter a number from 0 to 2." } }
        if systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).count > Self.longestPrompt { errors[.systemPrompt] = "Keep it under 20,000 characters." }
        return errors
    }

    /// The value for each override key, nil where the field is empty (so the detected value applies).
    func values() -> [String: JSON?] {
        let temperatureText = temperature.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        let prompt = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        return [
            "displayName": displayName.trimmingCharacters(in: .whitespaces).isEmpty ? nil : .string(displayName.trimmingCharacters(in: .whitespaces)),
            "contextLength": Int(contextLength.trimmingCharacters(in: .whitespaces)).map { .number(Double($0)) },
            "maxOutputTokens": Int(maxOutput.trimmingCharacters(in: .whitespaces)).map { .number(Double($0)) },
            "temperature": Double(temperatureText).map { .number($0) },
            "toolCalling": toolCalling == "auto" ? nil : .string(toolCalling),
            "vision": vision == "auto" ? nil : .bool(vision == "yes"),
            "promptTier": promptTier == "auto" ? nil : .string(promptTier),
            "promptSize": promptSize == "auto" ? nil : .string(promptSize),
            "systemPrompt": prompt.isEmpty ? nil : .string(prompt),
        ]
    }

    /// The keys whose value differs from what is stored now.
    /// A changed size writes `promptSize` and clears the older `promptTier`; an untouched one leaves both alone, so a
    /// server before prompt sizes (whose form only shows the tier) is never sent `promptSize`.
    func changes(from stored: JSON) -> [(key: String, value: JSON?)] {
        var values = values()
        if promptSize == Self.size(of: stored) { values.removeValue(forKey: "promptSize") } else { values.updateValue(nil, forKey: "promptTier") }
        return values.compactMap { key, value in
            let current = stored[key]
            if let value { return current == value ? nil : (key, value) }
            return current == .null ? nil : (key, nil)
        }.sorted { $0.key < $1.key }
    }
}

// MARK: - The model

@MainActor @Observable final class AMModelsModel {
    let store: AppStore
    let api: AMAPI
    let settings: AMSettings
    let resource: Resource<AMModelsSnapshot>

    init(store: AppStore) {
        self.store = store
        let api = AMAPI(store: store)
        let settings = AMSettings(store: store)
        self.api = api
        self.settings = settings
        resource = Resource { try await AMModelsModel.fetch(api, settings) }
    }

    static func fetch(_ api: AMAPI, _ settings: AMSettings) async throws -> AMModelsSnapshot {
        async let list = api.call("models.list")
        try await settings.load()
        let models = try await list.array.map(AMModel.init).filter { !$0.personal }
        var names: [String: String] = [:]
        var order: [String] = []
        var types: [String: AMProviderType] = [:]
        for provider in settings.value(["providers"]).array where provider["enabled"].boolOrNil ?? true {
            types[provider["id"].string] = AMProviderType(rawValue: provider["type"].string)
            names[provider["id"].string] = provider["name"].string
            order.append(provider["id"].string)
        }
        let statuses = (await api.optional("providers.status"))?.array.map(AMProviderStatus.init) ?? []
        return AMModelsSnapshot(models: models, providerNames: names, providerOrder: order, providerTypes: types, statuses: statuses)
    }

    func overrides(_ ref: String) -> JSON { settings.value(["models", "overrides", .string(ref)]) }
    func hasOverrides(_ ref: String) -> Bool { overrides(ref) != .null && !overrides(ref).entries.isEmpty }

    /// A model's current state as the person sees it: the list, with what was just changed already in it.
    func model(_ ref: String) -> AMModel? { resource.value?.models.first { $0.ref == ref } }

    private func update(_ ref: String, _ change: (inout AMModel) -> Void) {
        guard var snapshot = resource.value, let index = snapshot.models.firstIndex(where: { $0.ref == ref }) else { return }
        change(&snapshot.models[index])
        resource.set(snapshot)
    }

    /// A switch on one model. It shows at once, and is undone with the shared alert if the server refuses.
    func setFlag(_ ref: String, key: String, on: Bool) async {
        let path: [JSON] = ["models", "overrides", .string(ref), .string(key)]
        update(ref) { if key == "hidden" { $0.hidden = on } else { $0.favorite = on } }
        let ok = await store.attempt {
            // Hidden is always written (a provider may hide its models by default); a favorite that is off is simply cleared.
            if key == "hidden" || on { try await self.settings.set(path, .bool(on)) } else { try await self.settings.reset(path) }
        }
        if !ok { await resource.reload() }
        await refreshAppModels()
    }

    /// Writes the changed fields of the override form, each to its own path.
    func save(_ ref: String, form: AMOverrideForm) async -> Bool {
        let stored = overrides(ref)
        let ok = await store.attempt {
            for change in form.changes(from: stored) {
                let path: [JSON] = ["models", "overrides", .string(ref), .string(change.key)]
                if let value = change.value { try await self.settings.set(path, value) } else { try await self.settings.reset(path) }
            }
        }
        await resource.reload()
        await refreshAppModels()
        return ok
    }

    func resetOverrides(_ ref: String) async -> Bool {
        let ok = await store.attempt { try await self.settings.reset(["models", "overrides", .string(ref)]) }
        await resource.reload()
        await refreshAppModels()
        return ok
    }

    /// Lists a model by its id when the provider's own list leaves it out.
    func addManual(providerID: String, modelID: String) async -> Bool {
        let ok = await store.attempt { try await self.settings.set(["models", "overrides", .string("\(providerID)/\(modelID)"), "manual"], true) }
        await resource.reload()
        await refreshAppModels()
        return ok
    }

    func calculateAll() async -> String? {
        do {
            let statuses = try await api.call("providers.refresh").array.map(AMProviderStatus.init)
            await resource.reload()
            await refreshAppModels()
            let down = statuses.filter { !$0.ok }.count
            return AMModelsModel.calculationSummary((resource.value?.models ?? []).filter { !$0.away }, unreachable: down)
        } catch is CancellationError { return nil } catch { store.error = AMFailure.from(error).localizedDescription; return nil }
    }

    /// Asks a provider that is away again, and says what came of it.
    func checkAgain(_ id: String, name: String) async {
        do {
            let status = try await api.call("providers.refresh", ["id": .string(id)]).array.map(AMProviderStatus.init).first { $0.providerID == id }
            await resource.reload()
            await refreshAppModels()
            store.notify(status?.ok == true ? "\(name) is back" : "\(name) still can't be reached")
        } catch is CancellationError {} catch { store.error = AMFailure.from(error).localizedDescription }
    }

    /// What "Recalculate all" tells: how many models have a calculated context and why the others don't, not that it ran.
    static func calculationSummary(_ models: [AMModel], unreachable: Int) -> String {
        let down = unreachable > 0 ? " \(AMFormat.plural(unreachable, "provider")) couldn't be reached, so their last calculation was kept." : ""
        let sized = models.filter { !$0.personal && $0.calculation != nil && $0.calculation != "not-applicable" }
        guard !sized.isEmpty else { return "Nothing to calculate: no provider has a memory budget for its models, or this server is older than the calculation." + down }
        let done = sized.filter { $0.calculation == "calculated" }.count
        let tooLarge = sized.filter { $0.calculation == "too-large" }.count
        let other = sized.count - done - tooLarge
        var why: [String] = []
        if tooLarge > 0 { why.append("\(tooLarge) \(tooLarge == 1 ? "doesn't" : "don't") fit the memory budget") }
        if other > 0 { why.append("\(other) can't be sized") }
        return "Calculated \(done) of \(sized.count) models." + (why.isEmpty ? "" : " " + why.joined(separator: "; ") + ".") + down
    }

    /// One model read from its server again and sized from the provider's memory budget; a server older than
    /// `models.calculate` can only refresh all of that provider's models, which it does then.
    func calculate(_ ref: String, providerID: String) async throws -> String {
        do { _ = try await api.call("models.calculate", ["ref": .string(ref)]) }
        catch AMFailure.unsupported { _ = try await api.call("providers.refresh", ["id": .string(providerID)]) }
        await resource.reload()
        await refreshAppModels()
        guard let item = resource.value?.models.first(where: { $0.ref == ref }) else { return "This model is no longer listed by its server." }
        if item.calculation == "calculated" { return "\(AMFormat.tokens(item.calculatedContext ?? item.contextLength)) tokens of context fit the memory budget." }
        return item.calculationDetail ?? item.calculationLabel ?? "Read the model again from its server."
    }

    func probe(_ ref: String) async throws -> (native: Bool, detail: String) {
        let result = try await api.call("models.probeTools", ["ref": .string(ref)])
        return (result["native"].bool, result["detail"].string)
    }

    /// Chat's model picker follows what was changed here.
    func refreshAppModels() async {
        if let models = await api.optional("models.list") { store.models = models.array }
    }

    /// The model a default or alias points at: found, missing, or unset.
    func choice(_ path: [JSON]) -> (ref: String?, model: AMModel?) {
        guard let ref = settings.value(path).stringOrNil, !ref.isEmpty else { return (nil, nil) }
        return (ref, resource.value?.models.first { $0.ref == ref && !$0.hidden })
    }

    func setChoice(_ path: [JSON], ref: String?) async -> Bool {
        let ok = await store.attempt {
            if let ref { try await self.settings.set(path, .string(ref)) } else { try await self.settings.reset(path) }
        }
        if !ok { await resource.reload() }
        return ok
    }
}
