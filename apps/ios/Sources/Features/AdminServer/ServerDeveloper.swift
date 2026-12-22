import SwiftUI

// Settings › Admin › Developer: the request inspector for model providers, each connector's log, and a reload for connectors
// and the skill, command, agent and plugin lists. (The phone's own developer options are another page, Developer.swift.)

/// One request the server made to a model provider. Credentials arrive masked; prompts and replies are never recorded.
struct AdminInspectedRequest: Identifiable, Equatable, Sendable {
    let id: String
    let at: Date?
    let method: String
    let url: String
    let status: Int?
    let error: String?
    let ms: Int?
    let bytes: Int?
    let headers: [String]
    let errorBody: String?

    init(json: JSON) {
        id = json["id"].stringOrNil ?? "\(json["id"].int)"
        at = json["at"].date
        method = json["method"].string
        url = json["url"].string
        status = json["status"].intOrNil
        error = json["error"].stringOrNil
        ms = json["ms"].intOrNil
        bytes = json["requestBytes"].intOrNil
        headers = json["requestHeaders"].entries.map { "\($0.0): \($0.1.string)" }
        errorBody = json["errorBody"].stringOrNil.flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Host and path, for the list; the full address is on its page.
    var shortURL: String {
        guard let parts = URLComponents(string: url), let host = parts.host else { return url }
        return host + (parts.port.map { ":\($0)" } ?? "") + parts.path
    }
    var badge: (text: String, tone: StatusBadge.Tone) {
        if error != nil { return ("Failed", .bad) }
        guard let status else { return ("…", .neutral) }
        return (String(status), status < 300 ? .good : status < 500 ? .warn : .bad)
    }
}

@MainActor @Observable final class AdminDeveloperModel {
    static let keep = 100
    let store: AppStore
    let api: AMAPI
    let settings: AMSettings
    let requests: Resource<[AdminInspectedRequest]>
    private(set) var connectors: [String] = []

    init(store: AppStore) {
        self.store = store
        let api = AMAPI(store: store), settings = AMSettings(store: store)
        self.api = api; self.settings = settings
        requests = Resource {
            let list = try await api.call("developer.requests").array.map(AdminInspectedRequest.init)
            try await settings.load()
            return list
        }
    }

    /// A request is told about when it starts and again when it is answered: the second takes the first one's place.
    static func adding(_ request: AdminInspectedRequest, to list: [AdminInspectedRequest]) -> [AdminInspectedRequest] {
        if let index = list.firstIndex(where: { $0.id == request.id }) { var next = list; next[index] = request; return next }
        return Array(([request] + list).prefix(keep))
    }
    func received(_ json: JSON) { requests.set(Self.adding(AdminInspectedRequest(json: json), to: requests.value ?? [])) }

    func loadConnectors() async { if let list = await api.optional("mcp.status") { connectors = list.array.map { $0["name"].string }.filter { !$0.isEmpty } } }
    func clear() async { await store.attempt { _ = try await self.api.call("developer.clearRequests"); self.requests.set([]) } }
    func reload() async {
        if await store.attempt({ _ = try await self.api.call("developer.reload") }) { store.notify("Reconnecting connectors and reading extensions again.") }
    }
}

struct ServerDeveloperSettings: View {
    let store: AppStore
    @State private var model: AdminDeveloperModel
    @State private var reloading = false
    @State private var launched: String?

    init(store: AppStore) {
        self.store = store
        _model = State(initialValue: AdminDeveloperModel(store: store))
    }

    var body: some View {
        AMResourcePage(title: "Developer", resource: model.requests) { requests in
            Section {
                ToggleRow(title: "Record provider requests", subtitle: "Lists the requests sent to model providers: address, status, timing and headers with credentials masked. Prompts and replies are never recorded.",
                          isOn: model.settings.toggle(store, ["developer", "inspector"], default: false))
                if requests.isEmpty {
                    AMNote(text: model.settings.value(["developer", "inspector"]).bool ? "No requests yet. Send a message to see the requests it makes." : "Switch the inspector on to record requests.")
                } else {
                    NavigationLink { AdminRequestListPage(model: model) } label: { NavRow(symbol: "list.bullet.rectangle", title: "Provider requests", value: "\(requests.count)") }
                }
            } header: { Text("Request inspector") }
            Section {
                if model.connectors.isEmpty { AMNote(text: "No connectors yet.") }
                ForEach(model.connectors, id: \.self) { name in
                    NavigationLink { AdminConnectorLogPage(model: model, name: name) } label: { NavRow(title: name) }
                }
            } header: { Text("Connector logs") } footer: { Text("What each connector printed, and its connections and failures. Credentials are masked.") }
            Section {
                ActionRow(title: "Reload connectors and extensions", symbol: "arrow.clockwise", busy: reloading) {
                    reloading = true
                    Task { await model.reload(); reloading = false }
                }
            } footer: { Text("Reconnects every connector and reads skills, commands, agents and plugins again.") }
        }
        .task { await model.loadConnectors(); launched = AMLaunch.parts?.head == "requests" ? "requests" : nil }
        .onServerEvent("developer.request") { model.received($0) }
        .navigationDestination(item: $launched) { _ in AdminRequestListPage(model: model) }
    }
}

private struct AdminRequestListPage: View {
    let model: AdminDeveloperModel
    var body: some View {
        let requests = model.requests.value ?? []
        SettingsPage(title: "Provider requests") {
            if requests.isEmpty { Section { AMNote(text: "No requests yet. Send a message to see the requests it makes.") } }
            ForEach(requests) { request in
                NavigationLink { AdminRequestPage(request: request) } label: {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("\(request.method) \(request.shortURL)").font(.mono(.footnote)).foregroundStyle(Theme.ink).lineLimit(2).truncationMode(.middle)
                            Text([request.at?.formatted(date: .omitted, time: .standard), request.ms.map { "\($0) ms" }].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.inkMuted).monospacedDigit()
                        }
                        Spacer(minLength: 6)
                        StatusBadge(text: request.badge.text, tone: request.badge.tone)
                    }.accessibilityElement(children: .combine)
                }
            }
        }
        .toolbar { if !requests.isEmpty { ToolbarItem(placement: .topBarTrailing) { Button("Clear") { Task { await model.clear() } } } } }
    }
}

private struct AdminRequestPage: View {
    let request: AdminInspectedRequest
    var body: some View {
        SettingsPage(title: request.method) {
            Section {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Address").font(.footnote).foregroundStyle(Theme.inkMuted)
                    Text(request.url).font(.mono(.footnote)).foregroundStyle(Theme.ink).textSelection(.enabled)
                }
                ValueRow(title: "Status", value: request.error ?? request.status.map(String.init) ?? "No answer")
                if let ms = request.ms { ValueRow(title: "Answered after", value: "\(ms) ms") }
                if let bytes = request.bytes { ValueRow(title: "Request size", value: "\(bytes.formatted()) bytes") }
                if let at = request.at { ValueRow(title: "Sent", value: at.formatted(date: .abbreviated, time: .standard)) }
            }
            Section("Request headers") { block(request.headers.isEmpty ? "(none)" : request.headers.joined(separator: "\n")) }
            if let body = request.errorBody { Section("Response") { block(body) } }
        }
    }
    private func block(_ text: String) -> some View { Text(text).font(.mono(.caption)).foregroundStyle(Theme.ink).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
}

private struct AdminConnectorLogPage: View {
    let model: AdminDeveloperModel
    let name: String
    @State private var lines: [String]?
    @State private var failure: String?
    var body: some View {
        ScrollView {
            Group {
                if let failure, lines == nil { InlineError(message: failure) { Task { await read() } } }
                else if let lines { Text(lines.isEmpty ? "Nothing logged yet." : lines.joined(separator: "\n")).font(.mono(.caption)).foregroundStyle(lines.isEmpty ? Theme.inkMuted : Theme.ink).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                else { ProgressView().frame(maxWidth: .infinity, minHeight: 200) }
            }.padding(16)
        }
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .background(Theme.sunken)
        .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
        .task { while !Task.isCancelled { await read(); try? await Task.sleep(for: .seconds(2)) } }
    }
    private func read() async {
        do { let next = try await model.api.call("mcp.logs", ["name": .string(name)])["lines"].strings; failure = nil; if next != lines { lines = next } }
        catch is CancellationError {} catch { failure = AMFailure.from(error).localizedDescription }
    }
}
