import SwiftUI

/// A question or request the assistant is waiting on: a permission to allow, a choice to make, a plan to approve, a
/// folder to move to or a form to fill. At the end of the conversation, and the one thing on screen that needs you.
struct InteractionView: View {
    let store: AppStore
    let pending: JSON
    @State private var sending = false
    @State private var preview: JSON?
    @State private var previewing = false
    private var hub: ChatHub { ChatHub.of(store) }
    private var payload: JSON { pending["payload"] }
    private var session: Conversation? { store.sessions.first { $0.id == store.selected } }
    private var tool: String { payload["toolName"].string }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if !mayAnswer { waiting }
            else if pending["kind"].string == "question" { ChatQuestionCard(payload: payload, sending: sending, respond: respond) }
            else if pending["kind"].string == "elicitation" {
                header("\(payload["server"].string.isEmpty ? "A connector" : payload["server"].string) asks for information", "questionmark.bubble")
                ElicitationForm(payload: payload, submit: respond, busy: sending)
            }
            else if tool == "ExitPlanMode" { ChatPlanCard(store: store, payload: payload, sending: sending, respond: respond) }
            else if tool == "ChangeDirectory" { ChatFolderCard(payload: payload, sending: sending, respond: respond) }
            else if tool == "AddConnector" { ChatConnectorCard(payload: payload, sending: sending, respond: respond) }
            else if tool == "ComputerAccess" || tool == "FullControl" { ChatComputerCard(payload: payload, tool: tool, sending: sending, respond: respond) }
            else { ChatPermissionCard(store: store, pending: pending, session: session, sending: sending, respond: respond) }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.clay.opacity(0.45), lineWidth: 1))
        .shadow(color: Theme.clay.opacity(0.10), radius: 14, y: 4)
        .disabled(!store.connected)
        .accessibilityElement(children: .contain)
    }

    private func header(_ title: String, _ icon: String) -> some View {
        Label { Text(title).font(.system(.headline)).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: icon).foregroundStyle(Theme.clay) }
    }

    // MARK: co-op

    private var coopState: JSON { hub.coop[store.selected ?? ""] ?? .null }
    /// Whoever owns what is at risk approves it; a trusted guest may answer the host's.
    private var mayAnswer: Bool {
        guard coopState != .null, session?.isShared == true else { return true }
        let approver = pending["approver"].string.isEmpty ? coopState["participants"].array.first { $0["role"].string == "host" }?["id"].string ?? "" : pending["approver"].string
        let me = coopState["me"].string
        if approver.isEmpty || approver == me { return true }
        let mine = coopState["participants"].array.first { $0["id"].string == me }
        return mine?["trusted"].bool == true && coopState["role"].string != "viewer" && approver == (coopState["participants"].array.first { $0["role"].string == "host" }?["id"].string ?? "")
    }

    @ViewBuilder private var waiting: some View {
        let approverID = pending["approver"].string.isEmpty ? (coopState["participants"].array.first { $0["role"].string == "host" }?["id"].string ?? "") : pending["approver"].string
        let name = coopState["participants"].array.first { $0["id"].string == approverID }?["name"].string ?? "the host"
        header("Waiting for \(name) to approve", "hourglass")
        Text(ChatPermissionCard.title(payload, kind: pending["kind"].string)).font(.subheadline).foregroundStyle(Theme.inkSecondary)
        if pending["expiresAt"].double > 0 {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let left = max(0, pending["expiresAt"].double / 1000 - context.date.timeIntervalSince1970)
                Text(left > 0 ? "It is declined in \(ChatText.elapsed(left * 1000)) unless \(name) answers." : "No answer from \(name): it is declined.").font(.footnote).foregroundStyle(Theme.inkMuted).monospacedDigit()
            }
        }
    }

    private func respond(_ answer: JSON) {
        guard !sending else { return }
        sending = true
        Task {
            defer { sending = false }
            do { _ = try await store.rpc.call("chat.respond", ["sessionId": .string(store.selected ?? ""), "interactionId": pending["id"], "answer": answer]) }
            catch is CancellationError { return }
            catch {
                // Answered from another device, or the run stopped: the card goes with the next event.
                if error.localizedDescription.contains("already answered") { return }
                store.error = ChatError.text(error)
            }
        }
    }
}

// MARK: - Permission

struct ChatPermissionCard: View {
    let store: AppStore
    let pending: JSON
    let session: Conversation?
    let sending: Bool
    let respond: (JSON) -> Void
    @State private var reasonOpen = false
    @State private var reason = ""
    @State private var whole: JSON?
    private var payload: JSON { pending["payload"] }
    private var tool: String { payload["toolName"].string }
    private var rule: String { payload["suggestedRule"].string }
    private var rememberable: Bool { payload["warning"].string.isEmpty && !rule.isEmpty }
    private var guest: Bool { session?.isGuest == true }
    private var inProject: Bool { session?.workspaceID != nil }
    private var changes: Bool { tool == "Edit" || tool == "Write" }

    static func title(_ payload: JSON, kind: String = "permission") -> String {
        if kind == "question" { return "Atelier asked a question." }
        if kind == "elicitation" { return "A connector asks for input." }
        let input = payload["input"]
        let who = payload["agent"].string.isEmpty ? "Atelier" : "sub-agent \"\(payload["agent"].string)\""
        func path() -> String { (input["file_path"].string as NSString).lastPathComponent }
        switch payload["toolName"].string {
        case "Bash":
            let what = input["description"].string.trimmingCharacters(in: .whitespaces)
            if what.isEmpty || !payload["agent"].string.isEmpty { return "Allow \(who) to run this command?" }
            // Written as "Switch the Deck to Gaming Mode": it reads on from "to". Anything else is what is run.
            let action = what.range(of: "^[A-Z][a-z]+ ", options: .regularExpression) != nil ? what.prefix(1).lowercased() + what.dropFirst() : "run \(what)"
            return "Allow \(who) to \(action.trimmingCharacters(in: CharacterSet(charactersIn: ".?!")))?"
        case "Edit": return "Allow \(who) to edit \(path())?"
        case "Write": return "Allow \(who) to write \(path())?"
        case "GenerateImage": return "Allow \(who) to make \(input["count"].int > 1 ? "\(input["count"].int) images" : "an image")?"
        case "GenerateVideo": return "Allow \(who) to make a video? It can take minutes and cost more than an image."
        case "GenerateAudio": return "Allow \(who) to make \(input["kind"].string == "music" ? "music" : input["kind"].string == "sound" ? "a sound effect" : "speech")?"
        case "SaveImage", "SaveVideo", "SaveAudio": return "Allow \(who) to save \(path())?"
        case "WebFetch": return "Allow \(who) to open \(URL(string: input["url"].string)?.host ?? "a web page")?"
        case "ComputerAction": return "Allow \(who) to use your computer?"
        case "OpenApp": return "Allow \(who) to open \(input["app"].string.isEmpty ? "an app" : input["app"].string)?"
        default:
            let name = payload["toolName"].string
            let lent = name.range(of: #"^coop_[A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*?__(.+)$"#, options: .regularExpression).map { String(name[$0]).components(separatedBy: "__").last ?? name }
            if lent == nil, let server = ToolWords.connector(ofTool: name) {
                let tool = name.components(separatedBy: "__").dropFirst(2).joined(separator: " ").replacingOccurrences(of: "_", with: " ")
                return "Allow \(who) to use \(ToolWords.connector(server)) (\(tool))?"
            }
            return "Allow \(who) to use \(lent ?? name)?"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label { Text(Self.title(payload)).font(.system(.headline)).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "hand.raised").foregroundStyle(Theme.clay) }
            if !payload["warning"].string.isEmpty {
                Label(payload["warning"].string, systemImage: "exclamationmark.triangle.fill").font(.subheadline).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
            }
            if changes, !changeReason.isEmpty { Text(changeReason).font(.subheadline).foregroundStyle(Theme.inkSecondary).lineLimit(4) }
            preview
            if !payload["reason"].string.isEmpty, payload["reason"].string.range(of: #"^\S+ needs your approval\.?$"#, options: .regularExpression) == nil { Text(payload["reason"].string).font(.footnote).foregroundStyle(Theme.inkMuted) }
            if changes { Button("See the whole file") { openWhole() }.font(.subheadline.weight(.medium)).tint(Theme.clay) }
            if reasonOpen {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("Tell Atelier why, or what to do instead", text: $reason, axis: .vertical).lineLimit(1...4).padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Button("Send") { respond(.object(["behavior": .string("deny"), "message": .string(String(reason.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000)))])) }
                        .buttonStyle(.borderedProminent).tint(Theme.clay).disabled(reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
                }
            }
            VStack(spacing: 10) {
                HStack(spacing: 10) {
                    Button("Deny") { respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                    Button("Allow once") { respond(.object(["behavior": .string("allow")])) }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(sending)
                }
                HStack(spacing: 18) {
                    if rememberable { rememberMenu }
                    Button(reasonOpen ? "Hide the reason" : "Say why…") { withAnimation(.snappy) { reasonOpen.toggle() } }.font(.subheadline.weight(.medium)).foregroundStyle(Theme.inkSecondary).disabled(sending)
                    Spacer(minLength: 0)
                }
            }
        }
        .sheet(item: Binding(get: { whole.map { WholeFile(preview: $0) } }, set: { if $0 == nil { whole = nil } })) { ChatChangeSheet(preview: $0.preview, title: Self.title(payload), actions: nil).presentationSizing(.page) }
    }

    private struct WholeFile: Identifiable { let preview: JSON; var id = UUID() }
    private var changeReason: String { payload["input"]["reason"].string.trimmingCharacters(in: .whitespacesAndNewlines) }

    @ViewBuilder private var rememberMenu: some View {
        if guest {
            Button("Allow for this session") { respond(.object(["behavior": .string("allow"), "remember": .string("session")])) }.font(.subheadline.weight(.medium)).tint(Theme.clay).disabled(sending)
        } else {
            Menu {
                Button(inProject ? "Allow for this session" : "Allow in this conversation") { respond(.object(["behavior": .string("allow"), "remember": .string("session")])) }
                if inProject { Button { respond(.object(["behavior": .string("allow"), "remember": .string("project")])) } label: { Text("Always allow in this project"); Text(rule) } }
                Button { respond(.object(["behavior": .string("allow"), "remember": .string("always")])) } label: { Text("Always allow everywhere"); Text(rule) }
            } label: { Label("Always allow", systemImage: "checkmark.shield").font(.subheadline.weight(.medium)) }.tint(Theme.clay).disabled(sending)
        }
    }

    @ViewBuilder private var preview: some View {
        let input = payload["input"]
        switch tool {
        case "Bash": ChatCodeBox(text: "$ " + input["command"].string)
        case "Edit", "MultiEdit": VStack(alignment: .leading, spacing: 6) { Text((input["file_path"].string as NSString).lastPathComponent).font(.mono(.footnote)).foregroundStyle(Theme.inkMuted); DiffLines(old: input["old_string"].string, new: input["new_string"].string) }
        case "Write": VStack(alignment: .leading, spacing: 6) { Text(input["file_path"].string).font(.mono(.footnote)).foregroundStyle(Theme.inkMuted); ChatCodeBox(text: String(input["content"].string.prefix(900)) + (input["content"].string.count > 900 ? "\n…" : "")) }
        case "GenerateImage", "GenerateVideo":
            VStack(alignment: .leading, spacing: 6) { Text(input["prompt"].string).font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous)); if !input["model"].string.isEmpty { Text("With \(input["model"].string)").font(.footnote).foregroundStyle(Theme.inkMuted) } }
        case "GenerateAudio":
            let speech = input["kind"].string != "music" && input["kind"].string != "sound"
            Text(speech ? input["text"].string : input["prompt"].string).font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        case "ComputerAction" where !ComputerActionWords.steps(input).isEmpty: ComputerActionSteps(input: input)
        default:
            if input != .null { DisclosureGroup { ChatCodeBox(text: StepLine.bare(["name": "", "input": input])["input"].pretty) } label: { Text("Details").font(.subheadline).foregroundStyle(Theme.inkMuted) }.tint(Theme.inkMuted) }
        }
    }

    private func openWhole() {
        Task {
            do { whole = try await store.rpc.call("chat.changePreview", ["sessionId": .string(store.selected ?? ""), "interactionId": pending["id"]]) }
            catch { store.error = ChatError.text(error) }
        }
    }
}

struct ChatCodeBox: View {
    let text: String
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Text(text).font(.system(size: 12.5, design: .monospaced)).fixedSize(horizontal: true, vertical: false).textSelection(.enabled).padding(12).environment(\.layoutDirection, .leftToRight)
        }.background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// The file behind a card or an Edit, with the change in place.
struct ChatChangeSheet: View {
    let preview: JSON
    let title: String
    let actions: AnyView?
    @Environment(\.dismiss) private var dismiss

    private static let states = [
        "binary": "This is a binary file, so there is nothing to show.",
        "tooLarge": "This file is too large to show.",
        "unreadable": "This file could not be read.",
        "stale": "The file changed since, so this edit no longer fits.",
        "missing": "This file is gone.",
        "new": "This file does not exist yet. This is what would be written.",
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let note = Self.states[preview["state"].string] { Text(note).font(.subheadline).foregroundStyle(Theme.inkMuted).padding(.bottom, 12) }
                    ForEach(Array(preview["rows"].array.enumerated()), id: \.offset) { _, row in
                        let kind = row["kind"].string
                        if kind == "hunk" {
                            Text(row["text"].string.isEmpty ? "…" : row["text"].string).font(.mono(.caption)).foregroundStyle(Theme.inkMuted).padding(.vertical, 6).padding(.horizontal, 8)
                        } else {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text(row["line"] == .null ? "" : "\(row["line"].int)").foregroundStyle(Theme.inkMuted).frame(width: 34, alignment: .trailing)
                                Text(row["text"].string.isEmpty ? " " : row["text"].string)
                            }
                            .font(.system(size: 12.5, design: .monospaced)).padding(.vertical, 2).padding(.horizontal, 8).frame(maxWidth: .infinity, alignment: .leading)
                            .background(kind == "remove" ? Theme.removed : kind == "add" ? Theme.added : .clear)
                        }
                    }
                }.padding().textSelection(.enabled)
            }
            .background(Theme.background)
            .navigationTitle("The file").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Theme.clay).sheetHeights([.large])
    }
}

// MARK: - Questions

struct ChatQuestionCard: View {
    let payload: JSON
    let sending: Bool
    let respond: (JSON) -> Void
    @State private var picked: [Int: Set<String>] = [:]
    @State private var other: [Int: String] = [:]
    /// Where they pointed in a question's picture, in percent.
    @State private var spots: [Int: [CGPoint]] = [:]
    private var questions: [JSON] { payload["questions"].array }

    private func answer(_ index: Int) -> String {
        let question = questions[index]
        let chosen = question["options"].array.map { $0["label"].string }.filter { picked[index]?.contains($0) == true }
        let own = (other[index] ?? "").trimmingCharacters(in: .whitespaces)
        let pointed = Self.places(spots[index] ?? [])
        return (chosen + (pointed.isEmpty ? [] : [pointed]) + (own.isEmpty ? [] : [own])).joined(separator: ", ")
    }
    static func places(_ spots: [CGPoint]) -> String {
        spots.enumerated().map { (spots.count > 1 ? "spot \($0 + 1): " : "") + "\(Int($1.x.rounded()))% from the left, \(Int($1.y.rounded()))% from the top" }.joined(separator: "; ")
    }
    private var complete: Bool { questions.indices.allSatisfy { !answer($0).isEmpty } }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label { Text(questions.count == 1 ? "A question for you" : "\(questions.count) questions for you").font(.headline) } icon: { Image(systemName: "questionmark.bubble").foregroundStyle(Theme.clay) }
            ForEach(Array(questions.enumerated()), id: \.offset) { index, question in
                VStack(alignment: .leading, spacing: 10) {
                    if !question["header"].string.isEmpty { StatusBadge(text: question["header"].string, tone: .neutral) }
                    Text(question["question"].string).font(.reading(.body, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                    let multi = question["multiSelect"].bool
                    if question["mark"] != .null { PointAtPicture(picture: question["mark"], spots: Binding(get: { spots[index] ?? [] }, set: { spots[index] = $0 })) }
                    ForEach(question["options"].array, id: \.self) { option in
                        let label = option["label"].string
                        let selected = picked[index]?.contains(label) == true
                        Button {
                            if multi { var set = picked[index] ?? []; if set.contains(label) { set.remove(label) } else { set.insert(label) }; picked[index] = set }
                            else { picked[index] = [label]; other[index] = "" }
                        } label: {
                            HStack(alignment: .top, spacing: 12) {
                                Image(systemName: multi ? (selected ? "checkmark.square.fill" : "square") : (selected ? "largecircle.fill.circle" : "circle")).foregroundStyle(selected ? Theme.clay : Theme.inkMuted).font(.system(size: 18))
                                VStack(alignment: .leading, spacing: 2) {
                                    if option["look"] != .null { OptionLook(look: option["look"]) }
                                    Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
                                    if !option["description"].string.isEmpty { Text(option["description"].string).font(.footnote).foregroundStyle(Theme.inkMuted).multilineTextAlignment(.leading) }
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(selected ? Theme.clay.opacity(0.10) : Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(selected ? Theme.clay.opacity(0.55) : .clear, lineWidth: 1))
                        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
                    }
                    TextField("Or write your own answer", text: Binding(get: { other[index] ?? "" }, set: { new in other[index] = new; if !multi, !new.isEmpty { picked[index] = [] } }), axis: .vertical)
                        .font(.subheadline).padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
            HStack(spacing: 10) {
                Button("Skip") { respond(.object(["answers": .object([:])])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                Button("Send answers") {
                    var answers: [String: JSON] = [:]
                    for (index, question) in questions.enumerated() { answers[question["question"].string] = .string(answer(index)) }
                    respond(.object(["answers": .object(answers)]))
                }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(!complete || sending)
            }
        }
    }
}

/// What an option looks like. A drawing goes into a page of its own that may load and run nothing.
private struct OptionLook: View {
    let look: JSON
    var body: some View {
        Group {
            if look["picture"] != .null { BlobImage(blob: look["picture"]["blob"].string, mime: look["picture"]["mime"].string, maxHeight: 180, maxWidth: 280, corner: 0) }
            else if !look["svg"].string.isEmpty { IsolatedHTML(content: "<style>html,body{margin:0;height:100%;background:#fff}svg{width:100%;height:100%;display:block}</style>\(look["svg"].string)", scripts: false).frame(height: 130).allowsHitTesting(false) }
            else { HStack(spacing: 0) { ForEach(Array(look["colors"].array.enumerated()), id: \.offset) { _, color in Color(hex: UInt32(color.string.dropFirst(), radix: 16) ?? 0) } }.frame(height: 56) }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous)).padding(.bottom, 6).accessibilityHidden(true)
    }
}

/// A picture to point at: a tap puts a numbered pin, a tap on a pin takes it away.
private struct PointAtPicture: View {
    let picture: JSON
    @Binding var spots: [CGPoint]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            BlobImage(blob: picture["blob"].string, mime: picture["mime"].string, maxHeight: 300, corner: 12)
                .overlay {
                    GeometryReader { room in
                        Color.clear.contentShape(Rectangle()).onTapGesture { place in
                            guard spots.count < 9 else { return }
                            spots.append(CGPoint(x: place.x / room.size.width * 100, y: place.y / room.size.height * 100))
                        }
                        ForEach(spots.indices, id: \.self) { index in
                            Button { spots.remove(at: index) } label: { MarkNumber(number: index + 1).frame(width: 40, height: 40).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel("Remove pin \(index + 1)")
                                .position(x: spots[index].x / 100 * room.size.width, y: spots[index].y / 100 * room.size.height)
                        }
                    }
                }
            Text(spots.isEmpty ? "Tap the spot you mean, or describe it below." : "Tap a pin to take it away.").font(.footnote).foregroundStyle(Theme.inkMuted)
        }
    }
}

// MARK: - Plan

struct ChatPlanCard: View {
    let store: AppStore
    let payload: JSON
    let sending: Bool
    let respond: (JSON) -> Void
    @State private var revising = false
    @State private var feedback = ""
    @State private var reading = false
    private var sessionID: String { store.selected ?? "" }
    private var comments: [CodePlanComments.Comment] { CodePlanComments.shared.list(sessionID) }
    private var plan: String { payload["input"]["plan"].string }

    /// Comments on the plan are the Code panel's too: one list per conversation, until the plan is answered.
    private func clear() { CodePlanComments.shared.clear(sessionID) }
    private func revision() -> String? { CodePlanComments.shared.revision(sessionID, feedback: feedback) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Label { Text("Atelier proposed a plan").font(.headline) } icon: { Image(systemName: "list.bullet.clipboard").foregroundStyle(Theme.clay) }
                Spacer()
                Button("Open plan") { reading = true }.font(.subheadline.weight(.medium)).tint(Theme.clay)
            }
            ScrollView { MarkdownView(text: plan).padding(14) }
                .frame(maxHeight: 300).background(Theme.fill.opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            if !comments.isEmpty { Text("\(ChatText.plural(comments.count, "comment")) on the plan will go with your revision.").font(.footnote).foregroundStyle(Theme.inkMuted) }
            if revising {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("What should change?", text: $feedback, axis: .vertical).lineLimit(1...5).padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Button("Send") { send() }.buttonStyle(.borderedProminent).tint(Theme.clay).disabled(sending || revision() == nil)
                }
            }
            VStack(spacing: 10) {
                Button("Accept and auto mode") { accept("auto") }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(sending)
                HStack(spacing: 10) {
                    Button("Reject") { clear(); respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                    Button(revising ? "Hide revision" : "Revise…") { withAnimation(.snappy) { revising.toggle() } }.buttonStyle(QuietButtonStyle()).disabled(sending)
                }
                Menu {
                    Button { accept("acceptEdits") } label: { Text("Accept and auto-accept edits"); Text("Edits go ahead; other actions still ask") }
                    Button { accept("default") } label: { Text("Accept and approve each edit"); Text("Every edit asks first") }
                } label: { Label("Other ways to accept", systemImage: "chevron.down.circle").font(.subheadline.weight(.medium)) }.tint(Theme.clay).disabled(sending).frame(maxWidth: .infinity)
            }
        }
        .sheet(isPresented: $reading) { ChatPlanReader(store: store, plan: plan) }
    }

    private func accept(_ mode: String) { clear(); respond(.object(["behavior": .string("allow"), "mode": .string(mode)])) }
    private func send() {
        guard let message = revision() else { return }
        clear()
        respond(.object(["behavior": .string("deny"), "message": .string(message)]))
    }
}

/// The plan full screen: each paragraph can be commented on, and the comments go with a revision.
struct ChatPlanReader: View {
    let store: AppStore
    let plan: String
    @State private var commenting: String?
    @State private var draft = ""
    @Environment(\.dismiss) private var dismiss
    private var sessionID: String { store.selected ?? "" }
    private var comments: [CodePlanComments.Comment] { CodePlanComments.shared.list(sessionID) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(Array(chunks.enumerated()), id: \.offset) { _, chunk in
                        VStack(alignment: .leading, spacing: 8) {
                            MarkdownView(text: chunk)
                            ForEach(comments.filter { $0.quote == chunk }) { comment in
                                HStack(alignment: .top, spacing: 8) {
                                    Image(systemName: "text.bubble").foregroundStyle(Theme.clay)
                                    Text(comment.text).font(.subheadline)
                                    Spacer()
                                    Button { CodePlanComments.shared.remove(sessionID, id: comment.id) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.inkMuted) }.buttonStyle(.plain).called("Remove comment")
                                }.padding(10).background(Theme.clay.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            if commenting == chunk {
                                HStack(alignment: .bottom, spacing: 8) {
                                    TextField("Your comment", text: $draft, axis: .vertical).lineLimit(1...4).padding(10).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    Button("Add") { CodePlanComments.shared.add(sessionID, quote: chunk, text: draft.trimmingCharacters(in: .whitespacesAndNewlines)); draft = ""; commenting = nil }.buttonStyle(.borderedProminent).tint(Theme.clay).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
                                }
                            } else {
                                Button { commenting = chunk; draft = "" } label: { Label("Comment", systemImage: "text.bubble").font(.footnote) }.foregroundStyle(Theme.inkMuted)
                            }
                            Divider().overlay(Theme.hairline)
                        }
                    }
                }.padding(20).frame(maxWidth: Theme.readingWidth).frame(maxWidth: .infinity)
            }
            .background(Theme.background)
            .navigationTitle("Plan").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Theme.clay)
    }

    /// The plan in paragraphs and list blocks, so a comment belongs to a passage.
    private var chunks: [String] { plan.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty } }
}

// MARK: - Folder, connector, computer

struct ChatFolderCard: View {
    let payload: JSON
    let sending: Bool
    let respond: (JSON) -> Void
    @State private var path: String
    @State private var reasonOpen = false
    @State private var reason = ""
    init(payload: JSON, sending: Bool, respond: @escaping (JSON) -> Void) {
        self.payload = payload; self.sending = sending; self.respond = respond
        _path = State(initialValue: payload["input"]["path"].string)
    }
    private var input: JSON { payload["input"] }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label { Text(path.isEmpty ? "Choose a folder to work in" : "Work in another folder?").font(.headline) } icon: { Image(systemName: "folder.badge.gearshape").foregroundStyle(Theme.clay) }
            if !input["reason"].string.isEmpty { Text(input["reason"].string).font(.subheadline).foregroundStyle(Theme.inkSecondary) }
            VStack(alignment: .leading, spacing: 6) {
                Text(input["host"].string.isEmpty ? "Folder" : "Folder on \(input["host"].string)").font(.footnote).foregroundStyle(Theme.inkMuted)
                TextField("/path/to/folder", text: $path).font(.mono(.body)).textInputAutocapitalization(.never).autocorrectionDisabled().padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                if input["noFolder"].bool { Text("It has no folder yet.").font(.footnote).foregroundStyle(Theme.inkMuted) }
                else if !input["from"].string.isEmpty { Text("Now in \(input["from"].string)").font(.footnote).foregroundStyle(Theme.inkMuted) }
            }
            if reasonOpen {
                HStack(alignment: .bottom, spacing: 8) {
                    TextField("Tell Atelier why", text: $reason, axis: .vertical).lineLimit(1...3).padding(12).background(Theme.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Button("Send") { respond(.object(["behavior": .string("deny"), "message": .string(reason)])) }.buttonStyle(.borderedProminent).tint(Theme.clay).disabled(reason.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            HStack(spacing: 10) {
                Button("Stay here") { respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                Button("Move here") { respond(.object(["behavior": .string("allow"), "path": .string(path.trimmingCharacters(in: .whitespaces))])) }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(sending || path.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            Button(reasonOpen ? "Hide the reason" : "Say why…") { withAnimation(.snappy) { reasonOpen.toggle() } }.font(.subheadline.weight(.medium)).foregroundStyle(Theme.inkSecondary)
        }
    }
}

struct ChatConnectorCard: View {
    let payload: JSON
    let sending: Bool
    let respond: (JSON) -> Void
    private var input: JSON { payload["input"] }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label { Text("Add \(input["name"].string) to your connectors?").font(.headline).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "powerplug").foregroundStyle(Theme.clay) }
            if !input["reason"].string.isEmpty { Text(input["reason"].string).font(.subheadline).foregroundStyle(Theme.inkSecondary) }
            ChatCodeBox(text: input["url"].string)
            Text("It joins your connectors, and its tools can be used in this conversation.").font(.footnote).foregroundStyle(Theme.inkMuted)
            HStack(spacing: 10) {
                Button("Don't add") { respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                Button("Add connector") { respond(.object(["behavior": .string("allow")])) }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(sending)
            }
        }
    }
}

/// ComputerAccess and FullControl: the assistant wants to use apps on a computer, or take its mouse and keyboard. The
/// card names the computer the session runs on; what is picked here goes there, and its desktop app allows it (as the
/// web app does). A card that names no computer (an older server) can only be declined from here.
struct ChatComputerCard: View {
    let payload: JSON
    let tool: String
    let sending: Bool
    let respond: (JSON) -> Void
    @State private var tiers: [String: String] = [:]
    private var input: JSON { payload["input"] }
    private var apps: [JSON] { input["apps"].array }
    private var computer: String { input["computer"]["deviceId"].string.isEmpty ? "" : input["computer"]["name"].string }
    private var can: Bool { !input["computer"]["deviceId"].string.isEmpty }
    private var control: Bool { tool == "FullControl" }

    static let tierOrder = ["view", "click", "full"]
    static func tierLabel(_ tier: String) -> String { tier == "full" ? "Full use" : tier == "click" ? "See and click" : "See only" }
    /// What an app may be given on this card: every step up to the most the computer offers for it.
    static func tierOptions(_ app: JSON) -> [String] {
        let top = tierOrder.firstIndex(of: app["maxTier"].string) ?? 0
        return Array(tierOrder[0...top])
    }
    /// The answer that allows what was picked, for the computer's desktop app to carry out.
    static func allowAnswer(tool: String, apps: [JSON], tiers: [String: String], always: Bool) -> JSON {
        if tool == "FullControl" { return .object(["behavior": .string("allow"), "computer": .object(["always": .bool(always)])]) }
        let grants = apps.map { app -> JSON in
            let id = app["app"]["id"].string
            let offered = app["tier"].string.isEmpty ? "view" : app["tier"].string
            let picked = tiers[id] ?? offered
            return .object(["id": .string(id), "tier": .string(tierOptions(app).contains(picked) ? picked : "view")])
        }
        return .object(["behavior": .string("allow"), "computer": .object(["grants": .array(grants), "always": .bool(always)])])
    }

    private var title: String {
        if control { return "Let Atelier take over the mouse and keyboard?" }
        if apps.count == 1 { return "Let Atelier use \(apps[0]["app"]["name"].string)?" }
        return apps.isEmpty ? "Let Atelier use apps on a computer?" : "Let Atelier use \(apps.count) apps?"
    }
    private func tier(_ app: JSON) -> String { tiers[app["app"]["id"].string] ?? (app["tier"].string.isEmpty ? "view" : app["tier"].string) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label { Text(title).font(.headline).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: control ? "cursorarrow.motionlines" : "macwindow").foregroundStyle(Theme.clay) }
            if !input["reason"].string.isEmpty { Text(input["reason"].string).font(.subheadline).foregroundStyle(Theme.inkSecondary) }
            if control {
                let names = apps.map { $0["app"]["name"].string }.filter { !$0.isEmpty }
                Text((names.isEmpty ? "Other apps are hidden meanwhile." : "It works in \(names.joined(separator: ", ")); other apps are hidden meanwhile.") + " Holding Esc for a second on that computer takes it back.").font(.subheadline).foregroundStyle(Theme.inkSecondary).fixedSize(horizontal: false, vertical: true)
            } else if !apps.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(apps.enumerated()), id: \.offset) { index, app in
                        if index > 0 { Divider() }
                        HStack(spacing: 12) {
                            Text(app["app"]["name"].string).lineLimit(1)
                            Spacer(minLength: 8)
                            let options = Self.tierOptions(app)
                            if can && options.count > 1 {
                                Menu {
                                    ForEach(options, id: \.self) { option in
                                        Button { tiers[app["app"]["id"].string] = option } label: { if tier(app) == option { Label(Self.tierLabel(option), systemImage: "checkmark") } else { Text(Self.tierLabel(option)) } }
                                    }
                                } label: {
                                    HStack(spacing: 4) { Text(Self.tierLabel(tier(app))); Image(systemName: "chevron.up.chevron.down").font(.caption2) }.foregroundStyle(Theme.inkSecondary)
                                }
                                .accessibilityLabel("What Atelier may do in \(app["app"]["name"].string)")
                                .disabled(sending)
                            } else {
                                Text(Self.tierLabel(tier(app))).foregroundStyle(Theme.inkMuted)
                            }
                        }
                        .font(.subheadline).padding(.horizontal, 12).padding(.vertical, 10)
                    }
                }
                .background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            Text(can ? "For \(computer), where this session runs: its Atelier desktop app allows what you pick here." : "Allow this in the Atelier desktop app on the computer that runs this session. From here you can only decline.").font(.footnote).foregroundStyle(Theme.inkMuted).fixedSize(horizontal: false, vertical: true)
            if can {
                Button(control ? "Allow" : "Allow for this session") { respond(Self.allowAnswer(tool: tool, apps: apps, tiers: tiers, always: false)) }.buttonStyle(ClayButtonStyle(busy: sending)).disabled(sending)
                HStack(spacing: 10) {
                    Button(control ? "Keep control" : "Don't allow") { respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                    Button("Always allow") { respond(Self.allowAnswer(tool: tool, apps: apps, tiers: tiers, always: true)) }.buttonStyle(QuietButtonStyle()).disabled(sending)
                }
            } else {
                Button(control ? "Keep control" : "Don't allow") { respond(.object(["behavior": .string("deny")])) }.buttonStyle(QuietButtonStyle()).disabled(sending)
            }
        }
    }
}
