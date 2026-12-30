import SwiftUI

// Sharing a provider with another Atelier: making a code, what was given out and how to end it, and redeeming a code
// someone sent. The provider's key never leaves this Atelier: requests run here and only replies go back.
// A port of the desktop's share-provider.tsx, wording included.

// MARK: - What a share allows and used

/// The limits of a share and what was used, on either side of it.
struct AMShareTerms: Equatable, Sendable {
    var usedTokens = 0.0
    var usedCostUsd = 0.0
    var maxTokens: Double?
    var maxCostUsd: Double?
    var maxPlanPercent: Double?
    var endsAt: Date?

    init(json: JSON) {
        usedTokens = json["usedTokens"].doubleOrNil ?? 0
        usedCostUsd = json["usedCostUsd"].doubleOrNil ?? 0
        maxTokens = json["maxTokens"].doubleOrNil
        maxCostUsd = json["maxCostUsd"].doubleOrNil
        maxPlanPercent = json["maxPlanPercent"].doubleOrNil
        endsAt = json["endsAt"].date
    }

    /// 12500 as "12.5k", 2000000 as "2M".
    static func tokens(_ n: Double) -> String {
        func short(_ value: Double) -> String { value == value.rounded() ? String(Int(value)) : String(value) }
        if n >= 1_000_000 { return "\(short((n / 100_000).rounded() / 10))M" }
        if n >= 1000 { return "\(short((n / 100).rounded() / 10))k" }
        return short(n)
    }
    static func dollars(_ n: Double) -> String { String(format: n < 1 ? "$%.3f" : "$%.2f", n) }

    /// What was used against what is allowed, in words.
    var usageLine: String {
        let used: String
        if let percent = maxPlanPercent { used = "\(Self.tokens(usedTokens)) tokens used, until the plan is \(Self.percent(percent))% used" }
        else if let most = maxCostUsd { used = "\(Self.dollars(usedCostUsd)) of \(Self.dollars(most))" }
        else if let most = maxTokens { used = "\(Self.tokens(usedTokens)) of \(Self.tokens(most)) tokens" }
        else { used = "\(Self.tokens(usedTokens)) tokens used" }
        return [used, endsAt.map { "until \($0.formatted(date: .abbreviated, time: .shortened))" }].compactMap { $0 }.joined(separator: " · ")
    }
    private static func percent(_ n: Double) -> String { n == n.rounded() ? String(Int(n)) : String(n) }
}

/// A share this Atelier gave out.
struct AMShare: Identifiable, Equatable, Sendable {
    enum State: String, Sendable { case pending, active, ended
        var label: String { self == .pending ? "Waiting for the code" : self == .active ? "Active" : "Ended" }
    }
    let id: String
    let label: String
    let providerName: String
    /// Nil: all of them.
    let modelCount: Int?
    let state: State
    let endedReason: String?
    let online: Bool
    let requests: Int
    let terms: AMShareTerms

    init(json: JSON) {
        id = json["id"].string
        label = json["label"].string
        providerName = json["providerName"].string
        modelCount = json["models"] == .null ? nil : json["models"].array.count
        // A state from a newer server is one this app can't act on: shown as running, so it can still be ended.
        state = State(rawValue: json["state"].string) ?? .active
        endedReason = json["endedReason"].stringOrNil
        online = json["online"].bool
        requests = json["requests"].int
        terms = AMShareTerms(json: json)
    }

    var title: String { label.isEmpty ? providerName : label }
    var detail: String {
        [providerName, modelCount.map { AMFormat.plural($0, "model") } ?? "all models", state == .ended ? endedReason : terms.usageLine, requests > 0 ? AMFormat.plural(requests, "request") : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

// MARK: - The form

struct AMShareForm: Equatable {
    enum Duration: String, CaseIterable, Identifiable { case hour, day, week, month, open
        var id: String { rawValue }
        var label: String {
            switch self { case .hour: "1 hour"; case .day: "1 day"; case .week: "7 days"; case .month: "30 days"; case .open: "Until I end it" }
        }
        var milliseconds: Double? {
            switch self { case .hour: 3_600_000; case .day: 86_400_000; case .week: 604_800_000; case .month: 2_592_000_000; case .open: nil }
        }
    }
    enum Limit: String, CaseIterable, Identifiable { case none, tokens, spend, plan
        var id: String { rawValue }
        var label: String { switch self { case .none: "No limit"; case .tokens: "Tokens"; case .spend: "Spend (USD)"; case .plan: "Share of the plan" } }
        var question: String { switch self { case .none: ""; case .tokens: "Thousands of tokens"; case .spend: "Most it may spend, in USD"; case .plan: "Stop once the plan is this many percent used" } }
        var example: String { switch self { case .none: ""; case .tokens: "500"; case .spend: "5"; case .plan: "50" } }
        var note: String? {
            switch self {
            case .none, .tokens: nil
            case .spend: "Counted with the prices Atelier knows for these models; models without a price are left out."
            case .plan: "Counts your own use too: at that point their requests stop, so the rest stays yours. With weekly and 5-hour windows, the fuller one counts."
            }
        }
    }

    let type: AMProviderType
    var label = ""
    var all = true
    var picked: Set<String> = []
    var duration: Duration = .day
    var limit: Limit = .none
    var amount = ""
    var accepted = false

    init(type: AMProviderType) { self.type = type }

    var limits: [Limit] { Limit.allCases.filter { $0 == .plan ? type.reportsPlanUsage : $0 == .spend ? !type.isPlan : true } }
    private var value: Double? { AMForm.positive(amount, max: limit == .plan ? 100 : limit == .spend ? 100_000 : 1_000_000_000) }
    private var amountOK: Bool { limit == .none || (value.map { limit == .plan ? $0 >= 1 : limit == .tokens ? $0 * 1000 >= 1 : true } ?? false) }
    var amountProblem: String? { amount.isEmpty || amountOK ? nil : limit == .plan ? "Enter a percentage from 1 to 100." : "Enter a number above zero." }
    var ready: Bool { amountOK && (all || !picked.isEmpty) && (!type.isPlan || accepted) }

    func params(providerID: String) -> [String: JSON] {
        func only(_ kind: Limit, _ number: Double?) -> JSON { limit == kind ? number.map(JSON.number) ?? .null : .null }
        var params: [String: JSON] = [
            "providerId": .string(providerID), "label": .string(label.trimmingCharacters(in: .whitespacesAndNewlines)),
            "models": all ? .null : .array(picked.sorted().map(JSON.string)),
            "durationMs": duration.milliseconds.map(JSON.number) ?? .null,
            "maxTokens": only(.tokens, value.map { ($0 * 1000).rounded() }), "maxCostUsd": only(.spend, value), "maxPlanPercent": only(.plan, value),
        ]
        if type.isPlan { params["acceptPlanTerms"] = .bool(accepted) }
        return params
    }
}

/// "Works once, for 4:12 more."
enum AMCountdown {
    static func clock(_ seconds: Int) -> String { "\(max(0, seconds) / 60):\(String(format: "%02d", max(0, seconds) % 60))" }
}

/// Share… on a provider's page: who it is for, which models, how long and how much; then the code.
struct AMShareSheet: View {
    let store: AppStore
    let provider: AMProvider
    let onMade: () -> Void
    @State private var form: AMShareForm
    @State private var busy = false
    @State private var failure: String?
    @State private var made: (code: String, expires: Date)?
    @Environment(\.dismiss) private var dismiss

    init(store: AppStore, provider: AMProvider, onMade: @escaping () -> Void) {
        self.store = store; self.provider = provider; self.onMade = onMade
        _form = State(initialValue: AMShareForm(type: provider.type ?? .openaiCompatible))
    }

    private var models: [JSON] { store.models.filter { $0["providerId"].string == provider.id && !$0["hidden"].bool && $0["personal"] == .null } }

    var body: some View {
        NavigationStack {
            SettingsPage(title: "Share \(provider.name)") {
                if let made { result(made.code, expires: made.expires) } else { questions }
            }
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                if made == nil { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
                else { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            }
        }
        .tint(Theme.clay)
        .toasts(store)
        .presentationDragIndicator(.visible)
        .staysWhileChanged(form, busy: busy)
        #if DEBUG
        .task { if AMLaunch.has("made") { await create() } }
        #endif
    }

    @ViewBuilder private var questions: some View {
        SettingsSection(footer: "Someone redeems the code in their Atelier and can use these models. Your key stays here: their requests run on this Atelier, and you can end it any time.") {
            FieldRow(title: "Who is it for", placeholder: "Their name", text: $form.label, autocapitalize: true)
                .onChange(of: form.label) { _, text in if text.count > 100 { form.label = String(text.prefix(100)) } }
        }
        SettingsSection(title: "Models") {
            ToggleRow(title: "All of its models\(models.isEmpty ? "" : " (\(models.count))")", isOn: $form.all)
            if !form.all {
                ForEach(models, id: \.self) { model in
                    let id = model["modelId"].string
                    Button { if form.picked.remove(id) == nil { form.picked.insert(id) } } label: {
                        HStack {
                            Text(model["displayName"].string).foregroundStyle(Theme.ink)
                            Spacer()
                            if form.picked.contains(id) { Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Theme.clay) }
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityAddTraits(form.picked.contains(id) ? .isSelected : [])
                }
            }
        }
        SettingsSection(title: "How long and how much", footer: form.limit.note) {
            PickRow(title: "Access for", selection: $form.duration, options: AMShareForm.Duration.allCases.map { ($0, $0.label) })
            PickRow(title: "Limit", selection: $form.limit, options: form.limits.map { ($0, $0.label) })
            if form.limit != .none {
                VStack(alignment: .leading, spacing: 4) {
                    FieldRow(title: form.limit.question, placeholder: form.limit.example, text: $form.amount, keyboard: .decimalPad)
                    AMFieldError(text: form.amountProblem)
                }
            }
        }
        if form.type.isPlan {
            Section {
                Text("\(form.type.label)'s terms make the plan yours alone. Sharing it may break them, and the provider could limit or close your account. Their requests count against your plan's limits.")
                    .font(.subheadline).foregroundStyle(Theme.ink)
                ToggleRow(title: "I understand and want to share it", isOn: $form.accepted)
            }.listRowBackground(Theme.waiting.opacity(0.14))
        }
        if let failure { Section { AMOutcome(kind: .bad, text: failure) } }
        AMButtonRow { Button("Make code") { Task { await create() } }.buttonStyle(ClayButtonStyle(busy: busy)).disabled(busy || !form.ready) }
    }

    private func result(_ code: String, expires: Date) -> some View {
        let name = form.label.trimmingCharacters(in: .whitespacesAndNewlines)
        return Group {
            Section {
                Text(code).font(.mono(.footnote)).foregroundStyle(Theme.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).accessibilityLabel("Share code")
                ActionRow(title: "Copy code", symbol: "doc.on.doc") { UIPasteboard.general.string = code; store.notify("Code copied") }
                ShareLink(item: code) { Label("Send it…", systemImage: "square.and.arrow.up").foregroundStyle(Theme.clay) }
            } header: { Text("Share code") } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let left = Int(expires.timeIntervalSince(context.date).rounded())
                        Text(left > 0 ? "Works once, for \(AMCountdown.clock(left)) more." : "The code has expired unused. Make a new one.")
                            .monospacedDigit().foregroundStyle(left > 0 ? Theme.inkMuted : Theme.danger)
                    }
                    Text("Send this code to \(name.isEmpty ? "them" : name). In their Atelier: Settings › Providers › Add provider › Redeem a share code.")
                }
            }
            AMButtonRow { Button("Make another code") { made = nil }.buttonStyle(QuietButtonStyle()) }
        }
    }

    private func create() async {
        guard !busy else { return }
        busy = true; failure = nil
        defer { busy = false }
        do {
            let out = try await AMAPI(store: store).call("shares.create", form.params(providerID: provider.id))
            made = (out["code"].string, out["codeExpiresAt"].date ?? .now)
            onMade()
        } catch is CancellationError {} catch { failure = AMFailure.from(error).localizedDescription }
    }
}

// MARK: - What was given out

/// Providers › Shared with others: every share given out, what it used, and End.
struct AMSharesSection: View {
    let store: AppStore
    let shares: [AMShare]
    let reload: () async -> Void
    @State private var ending: AMShare?

    var body: some View {
        Section {
            ForEach(shares) { share in
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Text(share.title).foregroundStyle(share.state == .ended ? Theme.inkMuted : Theme.ink).lineLimit(1)
                            StatusBadge(text: share.state == .active && share.online ? "Connected" : share.state.label, tone: share.state == .active && share.online ? .good : .neutral)
                        }
                        Text(share.detail).font(.footnote).foregroundStyle(Theme.inkMuted).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    if share.state == .ended {
                        Button { act("shares.forget", share) } label: { Image(systemName: "xmark").frame(width: 32, height: 44).contentShape(Rectangle()) }
                            .buttonStyle(.borderless).tint(Theme.inkMuted).accessibilityLabel("Remove \(share.title) from the list")
                    } else {
                        Button("End") { ending = share }.buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small).tint(Theme.danger).accessibilityLabel("End the share with \(share.title)")
                    }
                }
            }
        } header: { Text("Shared with others") } footer: {
            Text("Providers you shared with another Atelier. Their requests run here with your key; ending a share cuts them off at once.")
        }
        .asks("End the share with \(ending?.title ?? "them")?", isPresented: Binding(get: { ending != nil }, set: { if !$0 { ending = nil } }), presenting: ending) { share in
            Button("End share", role: .destructive) { act("shares.revoke", share) }
        } message: { _ in Text("They lose access at once, also to requests that are running. To share again, make a new code.") }
    }

    private func act(_ method: String, _ share: AMShare) {
        Task {
            await store.attempt { _ = try await AMAPI(store: store).call(method, ["id": .string(share.id)]) }
            await reload()
        }
    }
}

// MARK: - Redeeming a code

/// The wizard's step: paste a share code; the provider is added when the sharer's Atelier accepts it.
struct AMRedeemShareView: View {
    let store: AppStore
    let onAdded: (String) -> Void
    @State private var code = ""
    @State private var busy = false
    @State private var failure: String?

    static let prefix = "atelier-share:"
    static func isCode(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix(prefix) }

    var body: some View {
        SettingsPage(title: "Redeem a share code") {
            SettingsSection(title: "Share code", footer: "Paste the code someone made with Share… in their Atelier. Its models then run on their Atelier, with their key, within the limits they set.") {
                TextField("atelier-share:v1.…", text: $code, axis: .vertical).font(.mono(.subheadline)).lineLimit(1...5)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel("Share code")
                PasteButton(payloadType: String.self) { strings in if let text = strings.first { Task { @MainActor in code = text } } }.labelStyle(.titleAndIcon).tint(Theme.clay)
            }
            if let failure { Section { AMOutcome(kind: .bad, text: failure) } }
            AMButtonRow { Button("Redeem") { Task { await redeem() } }.buttonStyle(ClayButtonStyle(busy: busy)).disabled(busy || !Self.isCode(code)) }
        }
        .scrollDismissesKeyboard(.interactively)
        .keepsDraft(!code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private func redeem() async {
        guard !busy else { return }
        busy = true; failure = nil
        defer { busy = false }
        do {
            let saved = try await AMAPI(store: store).call("shares.redeem", ["code": .string(code.trimmingCharacters(in: .whitespacesAndNewlines))])
            onAdded("Added \(saved["name"].stringOrNil ?? "it")")
        } catch is CancellationError {} catch { failure = AMFailure.from(error).localizedDescription }
    }
}
