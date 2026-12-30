import SwiftUI

// Claude Plan: the models of a person's Claude plan, run by the provider's own program on the server. The server downloads
// that program once; then each person signs in on the provider's page and pastes the code it shows. The same steps stand
// in the wizard (an admin adding the provider) and in Your models (a person signing in to a provider the admin added).
// The wording is the desktop's (claude-plan-sign-in.tsx).

/// `claudeCode.status`, as a page needs it.
struct ClaudePlanStatus: Equatable, Sendable {
    var installed = false
    /// The download is running; `progress` (0 to 1) is nil while its size isn't known.
    var installing = false
    var progress: Double?
    var signingIn = false
    var url: URL?
    var signedIn = false
    /// A server: each person signs in to their own plan.
    var perPerson = false
    /// "sam@example.com · Max plan"
    var account = ""
    var error: String?

    init() {}
    init(json: JSON) {
        installed = json["installed"].bool
        // Present but null while the size isn't known, absent when nothing is downloading.
        if case .object(let fields) = json { installing = fields["installing"] != nil }
        progress = json["installing"].doubleOrNil
        signingIn = json["signingIn"] != .null
        url = json["signingIn"]["url"].stringOrNil.flatMap(URL.init(string:))
        signedIn = json["signedIn"].bool
        perPerson = json["perPerson"].bool
        let plan = json["account"]["plan"].string
        account = [json["account"]["email"].string, plan.isEmpty ? "" : "\(plan.prefix(1).uppercased())\(plan.dropFirst()) plan"].filter { !$0.isEmpty }.joined(separator: " · ")
        error = json["error"].stringOrNil
    }

    var downloading: String { progress.map { "Downloading Claude Code (\(Int(($0 * 100).rounded()))%)…" } ?? "Downloading Claude Code…" }
    var signedInLine: String { account.isEmpty ? "Signed in." : "Signed in (\(account))." }
}

/// Installing the program and signing in, in one go: "Install and sign in" starts the sign-in by itself once the download is in.
@MainActor @Observable final class ClaudePlanFlow {
    typealias Call = @MainActor (String, [String: JSON]) async throws -> JSON
    private let call: Call
    private(set) var status: ClaudePlanStatus?
    private(set) var busy = false
    var problem: String?
    var code = ""
    var interval: Duration = .seconds(1)
    @ObservationIgnored private var wanted = false

    init(call: @escaping Call) { self.call = call }
    convenience init(store: AppStore) { let api = AMAPI(store: store); self.init(call: { try await api.call($0, $1) }) }

    /// Something is under way that the server has to be asked about.
    var watching: Bool { status?.installing == true || status?.signingIn == true }
    var shownProblem: String? { problem ?? (status?.signedIn == true ? nil : status?.error) }

    /// Reads the status; an older server that doesn't know it leaves `status` nil.
    func load() async {
        if let json = try? await call("claudeCode.status", [:]) { await take(json) }
    }

    /// Follows a download or a sign-in until it ends. Run again whenever `watching` turns true.
    func watch() async {
        while watching {
            do { try await Task.sleep(for: interval) } catch { return }
            await load()
        }
    }

    func start() async {
        wanted = true
        if status?.installed == true { await signIn(); return }
        await run("claudeCode.install", forgets: true)
    }

    func submit() async {
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        busy = true; problem = nil
        defer { busy = false }
        do {
            _ = try await call("claudeCode.submitCode", ["code": .string(text)])
            code = ""
            await load()
        } catch is CancellationError {} catch { problem = AMFailure.from(error).localizedDescription }
    }

    /// Leaving while the sign-in waits ends it.
    func leave() async {
        wanted = false
        guard status?.signingIn == true else { return }
        _ = try? await call("claudeCode.cancel", [:])
        status?.signingIn = false
    }

    func signOut() async throws {
        _ = try await call("claudeCode.signOut", [:])
        await load()
    }

    private func signIn() async { wanted = false; await run("claudeCode.signIn") }

    private func run(_ method: String, forgets: Bool = false) async {
        busy = true; problem = nil
        do {
            let json = try await call(method, [:])
            busy = false
            await take(json)
        } catch {
            busy = false
            if forgets { wanted = false }
            if !(error is CancellationError) { problem = AMFailure.from(error).localizedDescription }
        }
    }

    private func take(_ json: JSON) async {
        let new = ClaudePlanStatus(json: json)
        status = new
        if new.error != nil, !new.installed, !new.installing { wanted = false }
        if wanted, new.installed, !new.installing, !new.signingIn, !new.signedIn { await signIn() }
    }
}

/// The rows of the setup: what is happening, the code field, and the button that carries it on. They sit in a list.
struct ClaudePlanSetup: View {
    @Bindable var flow: ClaudePlanFlow
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            if let status = flow.status {
                if status.signedIn {
                    AMOutcome(kind: .good, text: status.signedInLine)
                } else if status.installing {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text(status.downloading).font(.subheadline).foregroundStyle(Theme.inkSecondary).monospacedDigit()
                        }
                        if let progress = status.progress { ProgressView(value: min(1, max(0, progress))).tint(Theme.clay).accessibilityLabel("Download") }
                    }.padding(.vertical, 4)
                } else if status.signingIn { code(status) }
                if let problem = flow.shownProblem { AMOutcome(kind: .bad, text: problem) }
                if !status.signedIn, !status.signingIn, !status.installing {
                    AMButtonRow {
                        Button(status.installed ? "Sign in with Claude" : "Install and sign in") { Task { await flow.start() } }
                            .buttonStyle(ClayButtonStyle(busy: flow.busy)).disabled(flow.busy)
                    }
                }
            } else {
                HStack(spacing: 10) { ProgressView(); Text("Checking…").font(.subheadline).foregroundStyle(Theme.inkMuted) }
            }
        }
    }

    @ViewBuilder private func code(_ status: ClaudePlanStatus) -> some View {
        if let url = status.url {
            Text("Open Claude's sign-in page, approve, and paste the code it shows:").font(.subheadline).foregroundStyle(Theme.inkSecondary)
            Button { openURL(url) } label: {
                Label("Open Claude's sign-in page", systemImage: "arrow.up.right.square").foregroundStyle(Theme.clay)
            }.buttonStyle(.plain)
            TextField("Paste the code", text: $flow.code)
                .font(.mono(.body)).textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(.continue).onSubmit { Task { await flow.submit() } }
                .accessibilityLabel("Code from the sign-in page")
            // In the card: a full-width button right under the field would cut the card's lower edge off.
            Button("Continue") { Task { await flow.submit() } }.buttonStyle(ClayButtonStyle(busy: flow.busy))
                .disabled(flow.busy || flow.code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .padding(.vertical, 6)
        } else {
            HStack(spacing: 10) { ProgressView(); Text("Starting the sign-in…").font(.subheadline).foregroundStyle(Theme.inkSecondary) }
        }
    }
}

extension View {
    /// Reads the status, follows what is under way, and ends a waiting sign-in when the page goes away.
    func follows(_ flow: ClaudePlanFlow) -> some View {
        task { await flow.load() }
            .task(id: flow.watching) { await flow.watch() }
            .onDisappear { Task { await flow.leave() } }
    }
}

/// The wizard's step: what it is, the setup, and the provider added as soon as the person is signed in.
struct ClaudePlanSignInView: View {
    let store: AppStore
    let onAdded: (String) -> Void
    @State private var flow: ClaudePlanFlow
    @State private var adding = false
    @State private var failure: String?

    init(store: AppStore, onAdded: @escaping (String) -> Void) {
        self.store = store; self.onAdded = onAdded
        _flow = State(initialValue: ClaudePlanFlow(store: store))
    }

    var body: some View {
        SettingsPage(title: AMProviderType.claudeCode.label) {
            SettingsSection(footer: "Atelier downloads Claude Code, Anthropic's own program, and runs it in the background with Atelier's tools. You sign in on Anthropic's page; Atelier never sees your password or your sign-in. On a server, each person signs in to their own plan.") {
                AMNote(text: "Use the models in your Claude plan (Pro or Max). Your plan's own limits apply instead of per-token billing.").foregroundStyle(Theme.ink)
            }
            Section { ClaudePlanSetup(flow: flow) }
            if adding { Section { HStack(spacing: 10) { ProgressView(); Text("Adding it…").font(.subheadline).foregroundStyle(Theme.inkSecondary) } } }
            if let failure {
                Section { AMOutcome(kind: .bad, text: failure) }
                AMButtonRow { Button("Try again") { Task { await add() } }.buttonStyle(ClayButtonStyle(busy: adding)).disabled(adding) }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .follows(flow)
        .task(id: flow.status?.signedIn == true) { if flow.status?.signedIn == true { await add() } }
    }

    private func add() async {
        guard !adding else { return }
        adding = true; failure = nil
        defer { adding = false }
        do {
            let type = AMProviderType.claudeCode
            let saved = try await AMAPI(store: store).call("providers.save", ["id": "claude-plan", "type": .string(type.rawValue), "name": .string(type.label), "baseUrl": .string(type.defaultURL), "headers": [:], "enabled": true])
            onAdded("Added \(saved["name"].stringOrNil ?? type.label)")
        } catch is CancellationError {} catch { failure = AMFailure.from(error).localizedDescription }
    }
}

/// Your models: signing in to one's own plan, on a server whose admin added Claude Plan. Nothing where it doesn't apply.
struct ClaudePlanPersonalSection: View {
    let store: AppStore
    /// The page's own, which it follows: a section with nothing in it would never ask.
    let flow: ClaudePlanFlow
    @State private var signingOut = false

    var body: some View {
        if let status = flow.status, status.perPerson, status.installed {
            Section {
                if status.signedIn {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Account").foregroundStyle(Theme.ink)
                        Text(status.account.isEmpty ? "Signed in" : status.account).font(.subheadline).foregroundStyle(Theme.inkMuted).textSelection(.enabled)
                    }.accessibilityElement(children: .combine)
                    ActionRow(title: "Sign out", symbol: "rectangle.portrait.and.arrow.right", busy: signingOut) {
                        signingOut = true
                        Task { await store.attempt { try await flow.signOut() }; signingOut = false }
                    }
                } else { ClaudePlanSetup(flow: flow) }
            } header: { Text("Claude plan") } footer: {
                Text("This server offers the models of a Claude plan. Sign in to yours to use them: your plan's limits apply to what you ask, and nobody else uses your sign-in.")
            }
        }
    }
}
