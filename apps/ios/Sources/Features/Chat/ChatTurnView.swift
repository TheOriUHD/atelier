import SwiftUI

/// One turn: a person's message as a soft bubble on the right, or the assistant's reply laid out as a page.
struct TurnView: View, Equatable {
    let turn: Turn
    let store: AppStore
    /// The conversation as the page has it. Read from here and not from the store, a finished reply isn't made again with every
    /// word of the one being written.
    let snapshot: JSON
    let isLast: Bool
    /// The run works on this turn. Older ones stay exactly as they are meanwhile: a page whose replies all lose a row when a run
    /// starts jumps under the reader.
    let running: Bool
    /// The message the person edits, and the artifact or file the transcript opens: the page provides them.
    var onEdit: ((String) -> Void)?
    var onOpenArtifact: ((JSON) -> Void)?
    var onViewEdit: ((ToolStep) -> Void)?
    /// The person changes this message, right where it stands (`ChatEditBox`).
    var editing = false
    @Environment(\.chatFind) private var find
    @Environment(\.transcriptDetail) private var detail
    @State private var reacting = false
    @State private var areaItem: JSON?
    private var hub: ChatHub { ChatHub.of(store) }
    private var sessionID: String { store.selected ?? "" }
    private var coop: JSON { hub.coop[sessionID] ?? .null }
    private var shared: Bool { coop != .null }
    private var me: String { coop["me"].string }
    private var isHost: Bool { !shared || coop["role"].string == "host" }
    private var mayEdit: Bool { !shared || (coop["role"].string != "viewer" && coop["ended"].bool == false) }
    /// The versions of each message on screen; the page works them out once for every turn.
    var siblings: [String: [String]] = [:]
    /// The page's own running line stands below: the steps then don't say it a second time.
    var lineBelow = false
    /// This message is still on its way from the suggestion it was.
    var flight: ChatFlight?
    /// Whether anything runs in the conversation. Read it only inside `Reading`, so that a run starting doesn't make every reply again.
    private var busy: Bool { ["running", "waiting"].contains(store.head.status) }

    nonisolated static func == (a: Self, b: Self) -> Bool {
        if a.isLast && a.running || b.isLast && b.running { return false }
        let id = a.turn.lastMessageID
        return a.isLast == b.isLast && a.running == b.running && a.lineBelow == b.lineBelow && a.editing == b.editing && a.store === b.store && a.turn == b.turn
            && a.siblings[a.turn.id] == b.siblings[b.turn.id] && a.snapshot["reactions"][id] == b.snapshot["reactions"][id]
    }

    var body: some View {
        switch turn.role {
        case .user: user
        case .assistant: assistant
        case .note: note
        }
    }

    // MARK: notes between turns

    @ViewBuilder private var note: some View {
        if let notice = turn.notice, notice["kind"].string == "reminder" {
            ReminderLine(notice: notice)
        } else if turn.notice?["kind"].string == "moved" {
            let name = { (root: String) in (root as NSString).lastPathComponent.isEmpty ? root : (root as NSString).lastPathComponent }
            let withFiles = (turn.notice?["files"].int ?? 0) > 0 ? ", with its files" : ""
            Label("Moved from \(name(turn.notice?["from"]["root"].string ?? "")) to \(name(turn.notice?["to"]["root"].string ?? ""))\(withFiles)", systemImage: "folder").font(.footnote).foregroundStyle(Theme.inkMuted).frame(maxWidth: .infinity, alignment: .leading)
        } else if turn.notice?["kind"].string == "resumed" {
            // The app closed while the session worked and carried on by itself when it came back.
            Label("Atelier reopened and carried on", systemImage: "arrow.counterclockwise").font(.footnote).foregroundStyle(Theme.inkMuted).frame(maxWidth: .infinity, alignment: .leading)
        } else if let first = turn.blocks.first, case .work(_, let steps) = first, case .notice(_, let notice, _)? = steps.first {
            NoticeLine(store: store, notice: notice)
        } else {
            ChatCompactionLine(turn: turn)
        }
    }

    // MARK: a person's message

    private var user: some View {
        VStack(alignment: .trailing, spacing: 8) {
            if shared, !turn.author.isEmpty { ChatAuthorLabel(name: coopName(turn.author), asked: turn.answerWith.isEmpty ? nil : ChatModels.name(String(turn.answerWith.split(separator: ":", maxSplits: 1).last ?? ""), in: store.models)) }
            if turn.notice?["kind"].string == "loop" {
                Label("Loop, run \(turn.notice?["run"].int ?? 0)", systemImage: "repeat").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkSecondary).padding(.horizontal, 10).padding(.vertical, 4).background(Theme.fill, in: Capsule())
            }
            if turn.notice?["kind"].string == "scheduled" {
                Label("Scheduled", systemImage: "calendar.badge.clock").font(.caption.weight(.semibold)).foregroundStyle(Theme.inkSecondary).padding(.horizontal, 10).padding(.vertical, 4).background(Theme.fill, in: Capsule())
                    .accessibilityLabel("Sent by itself: \(turn.notice?["title"].string ?? ""), run \(turn.notice?["run"].int ?? 0)")
            }
            ForEach(Array(turn.quotes.enumerated()), id: \.offset) { _, quote in ChatQuoteBlock(text: quote) }
            ForEach(Array(turn.areas.enumerated()), id: \.offset) { _, area in
                VStack(alignment: .trailing, spacing: 4) {
                    BlobImage(blob: area["image"]["blob"].string, mime: area["image"]["mime"].string, maxHeight: 160, corner: 12)
                    Text("Change the marked area").font(.caption).foregroundStyle(Theme.inkMuted)
                }
            }
            ForEach(turn.blocks) { block in
                switch block {
                case .file(_, let part): AttachmentView(part: part, store: store, onReference: reference, alignment: .trailing)
                case .text where editing: EmptyView()
                case .text(let blockID, let text):
                    Group {
                        if turn.notice?["kind"].string == "command" { Text(ChatCommandText.attributed(text)) } else { Text(find?.light(AttributedString(text), block: blockID, line: 0) ?? AttributedString(text)) }
                    }
                    // No selecting inside: it would take the long press, and with it the menu that copies and edits.
                    .font(.system(.body)).foregroundStyle(Theme.ink)
                    .padding(.horizontal, 16).padding(.vertical, 11)
                    .background(Theme.fill, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .landing(flight, flight?.carries(text, id: turn.id) ?? false)
                    .environment(\.layoutDirection, MarkdownInline.isRightToLeft(text) ? .rightToLeft : .leftToRight)
                default: EmptyView()
                }
            }
            if editing { ChatEditBox(store: store, turn: turn) } else {
                ChatReactionPills(store: store, messageID: turn.id, before: snapshot["reactions"][turn.id], align: .trailing)
                userActions
            }
        }
        .frame(maxWidth: 560, alignment: .trailing)
        .frame(maxWidth: .infinity, alignment: .trailing)
        // Someone writing needs the width more than the page needs its shape.
        .padding(.leading, editing ? 0 : 44)
        .contextMenu { if !editing { Reading { userMenu } } }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var userActions: some View {
        let versions = siblings[turn.id] ?? []
        if versions.count > 1 || (isLast && !running && mayEdit) {
            HStack(spacing: 0) {
                Reading { ChatVersionSwitcher(store: store, messageID: turn.id, siblings: versions, disabled: busy) }
                if isLast, !running, mayEdit, !turn.plainText.isEmpty {
                    Button { startEditing() } label: { Image(systemName: "pencil") }.called("Edit message")
                }
                if isLast, !turn.plainText.isEmpty { Button { Notices.copy(turn.plainText) } label: { Image(systemName: "doc.on.doc") }.called("Copy message") }
            }.buttonStyle(RowIconStyle()).font(.system(size: 14)).foregroundStyle(Theme.inkMuted).padding(.trailing, -11).padding(.vertical, -9)
        }
    }

    @ViewBuilder private var userMenu: some View {
        if !turn.plainText.isEmpty {
            Button("Copy", systemImage: "doc.on.doc") { Notices.copy(turn.plainText) }
            Button("Quote in reply", systemImage: "quote.opening") { quote(turn.plainText) }
        }
        if mayEdit, !busy, !turn.plainText.isEmpty, turn.notice == nil {
            Button("Edit message", systemImage: "pencil") { startEditing() }
        }
        if !turn.plainText.isEmpty, turn.notice == nil { Button("Save as prompt", systemImage: "bookmark") { SavedPrompts.keep(turn.plainText, store: store) } }
        if mayEdit, !busy { Button("Try again", systemImage: "arrow.clockwise") { retry(turn.id) } }
        if !busy { CodeRewindButton(store: store, messageID: turn.id) }
        if shared { reactMenu(messageID: turn.id) }
    }

    private func startEditing() { onEdit?(turn.id) }

    // MARK: the assistant's reply

    private var assistant: some View {
        VStack(alignment: .leading, spacing: 14) {
            if shared, let name = answeredFor { Text("for \(name)").font(.caption).foregroundStyle(Theme.inkMuted) }
            let blocks = shownBlocks
            ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
                blockView(block, last: running && isLast && index == blocks.count - 1)
            }
            if !running { ReplyFileCards(store: store, messageIDs: turn.messageIDs, messages: snapshot["messages"].array) }
            ChatReactionPills(store: store, messageID: turn.lastMessageID, before: snapshot["reactions"][turn.lastMessageID], align: .leading)
            if !running, turn.hasReply { actions }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contextMenu { Reading { assistantMenu } }
        .fullScreenCover(item: Binding(get: { areaItem.map { AreaBox(item: $0) } }, set: { if $0 == nil { areaItem = nil } })) { ChatAreaEditor(store: store, item: $0.item).environment(\.chatServer, store.address) }
        .accessibilityElement(children: .contain)
    }

    /// In Code a finished thought between two messages was a line that said nothing; the Thinking view shows them.
    private var shownBlocks: [TurnBlock] {
        guard detail == .normal, snapshot["session"]["mode"].string == "code" else { return turn.blocks }
        func thought(_ block: TurnBlock) -> Bool {
            guard case .work(_, let steps) = block else { return false }
            return steps.allSatisfy { if case .thinking = $0 { true } else { false } }
        }
        guard turn.blocks.contains(where: { !thought($0) }) else { return turn.blocks }
        let newest = running && isLast ? turn.blocks.last?.id : nil
        return turn.blocks.filter { $0.id == newest || !thought($0) }
    }

    private struct AreaBox: Identifiable { let item: JSON; var id: String { item["blob"].string } }

    @ViewBuilder private func blockView(_ block: TurnBlock, last: Bool) -> some View {
        switch block {
        case .text(let id, let text): MarkdownView(text: text, findID: id).equatable()
        case .work(_, let steps):
            WorkRunView(store: store, steps: steps, live: last, telling: !lineBelow, since: ChatRunLine.since(snapshot), output: snapshot["toolOutput"].entries.reduce(into: [String: String]()) { $0[$1.0] = $1.1.string }, onViewEdit: onViewEdit)
        case .file(_, let part): AttachmentView(part: part, store: store, onReference: reference)
        case .failure(_, let error):
            ChatMessageError(error: error, retry: error["retryable"] == .bool(false) || !mayEdit ? nil : { retry(turn.messageIDs.first ?? turn.id) })
        case .refusal:
            ChatProviderStopped(edit: mayEdit && !running ? { if let asked = askedTurnID { editAsked(asked) } } : nil, retry: mayEdit && !running ? { retry(turn.messageIDs.first ?? turn.id) } : nil)
        case .artifact(let id, let step):
            ArtifactCard(store: store, step: step, artifacts: store.artifacts, writing: last || (running && !step.finished), partialInput: ChatPartialJSON.input(hub.toolInputs, block: id), superseded: ArtifactCard.superseded(id, step, in: turn.blocks)) { onOpenArtifact?($0) }
        case .visual(let id, let step): ChatInlineVisual(step: step, running: running && !step.finished, partialInput: ChatPartialJSON.input(hub.toolInputs, block: id)) { words in store.draft = store.draft.isEmpty ? words : store.draft + "\n" + words }
        case .shown(_, let step): ShownCardView(step: step, running: running) { words in store.draft = store.draft.isEmpty ? words : store.draft + "\n" + words }
        case .scheduled(_, let step): ScheduledCardView(store: store, step: step, running: running)
        case .media(_, let step): GeneratedMediaView(step: step, progress: snapshot["toolProgress"][step.id], waiting: snapshot["session"]["status"].string == "waiting", onReference: { reference($0) }, onChangeArea: mayEdit && !running ? { areaItem = $0 } : nil)
        case .new: ChatNewLine().id(ChatNewLine.place)
        }
    }

    private var answeredFor: String? {
        guard shared else { return nil }
        let id = turn.author
        guard !id.isEmpty, id != me else { return nil }
        return coopName(id)
    }

    /// The person's message this turn answers, when it can be edited.
    private var askedTurnID: String? {
        let messages = snapshot["messages"].array
        guard let first = turn.messageIDs.first, let index = messages.firstIndex(where: { $0["id"].string == first }) else { return nil }
        return messages[..<index].last { $0["role"].string == "user" && !$0["parts"].array.allSatisfy { $0["type"].string == "context" } }?["id"].string
    }

    private func editAsked(_ id: String) {
        onEdit?(id)
    }

    private var actions: some View {
        HStack(spacing: 0) {
            Button { Notices.copy(turn.plainText) } label: { Image(systemName: "doc.on.doc") }.called("Copy reply")
            if mayEdit { Reading { Button { retry(turn.messageIDs.first ?? turn.id) } label: { Image(systemName: "arrow.clockwise") }.called("Try again").disabled(busy) } }
            ChatReadAloudButton(id: turn.lastMessageID, text: turn.plainText)
            Reading { ChatVersionSwitcher(store: store, messageID: turn.id, siblings: siblings[turn.id] ?? [], disabled: busy || !isHost) }
            ChatReplyStatsButton(messages: snapshot["messages"].array.filter { turn.messageIDs.contains($0["id"].string) })
            Menu {
                Reading { assistantMenu }
            } label: { Image(systemName: "ellipsis").rowIcon() }.pointer(.rect(cornerRadius: 10)).called("More")
            Spacer(minLength: 0)
            if !turn.model.isEmpty { Text(ChatModels.name(turn.model, in: store.models)).font(.caption).foregroundStyle(Theme.inkMuted).lineLimit(1) }
        }
        .buttonStyle(RowIconStyle()).font(.system(size: 15)).foregroundStyle(Theme.inkMuted)
        // The icons stand where they stood; what takes a finger reaches further.
        .padding(.leading, -11).padding(.vertical, -9)
    }

    @ViewBuilder private var assistantMenu: some View {
        if !turn.plainText.isEmpty {
            Button("Copy", systemImage: "doc.on.doc") { Notices.copy(turn.plainText) }
            Button("Quote in reply", systemImage: "quote.opening") { quote(turn.plainText) }
        }
        if mayEdit, !busy {
            Button("Try again", systemImage: "arrow.clockwise") { retry(turn.messageIDs.first ?? turn.id) }
            if isHost { retryWithMenu }
        }
        if shared, mayEdit, !busy { secondOpinionMenu }
        if shared { reactMenu(messageID: turn.lastMessageID) }
        if let time = turn.finalCreatedAt > 0 ? turn.finalCreatedAt : nil {
            Text(Date(timeIntervalSince1970: time / 1000).formatted(date: .abbreviated, time: .shortened))
        }
    }

    private var retryWithMenu: some View {
        let groups = ChatModels.groups(store.models, providerNames: hub.providerNames)
        return Menu {
            ForEach(groups) { group in
                Section(group.label) {
                    ForEach(group.models, id: \.self) { model in
                        Button { retry(turn.messageIDs.first ?? turn.id, model: model["ref"].string) } label: { Text(model["displayName"].string); Text(ChatModels.subtitle(model)) }.disabled(model["available"] == .bool(false))
                    }
                }
            }
        } label: { Label("Try again with…", systemImage: "arrow.triangle.2.circlepath") }
    }

    private var secondOpinionMenu: some View {
        let groups = ChatModels.groups(store.models, providerNames: hub.providerNames)
        return Menu {
            ForEach(groups) { group in
                Section(group.label) {
                    ForEach(group.models, id: \.self) { model in
                        Button(model["displayName"].string) { Task { do { try await ChatActions.secondOpinion(store, messageId: turn.messageIDs.first ?? turn.id, model: model["ref"].string) } catch { store.error = ChatError.text(error) } } }.disabled(model["available"] == .bool(false))
                    }
                }
            }
        } label: { Label("Second opinion", systemImage: "person.2") }
    }

    private func reactMenu(messageID: String) -> some View {
        Menu {
            ForEach(ChatReactions.all, id: \.self) { emoji in
                Button(emoji) { react(messageID, emoji, on: true) }
            }
        } label: { Label("React", systemImage: "face.smiling") }
    }

    // MARK: actions

    private func react(_ message: String, _ emoji: String, on: Bool) { Task { do { try await ChatActions.react(store, messageId: message, emoji: emoji, on: on) } catch { store.error = ChatError.text(error) } } }

    private func retry(_ message: String, model: String? = nil) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task {
            do { if let model { try await ChatActions.retry(store, message, with: model) } else { try await ChatActions.retry(store, message) } }
            catch { store.error = ChatError.text(error) }
        }
    }

    private func quote(_ text: String) {
        let quoted = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4000))
        guard !quoted.isEmpty, store.attachments.filter({ $0["type"].string == "context" }).count < 5 else { return }
        if store.attachments.contains(where: { $0["notice"]["text"].string == quoted }) { return }
        store.attachments.append(.obj(["type": "context", "text": "", "notice": .obj(["kind": "quote", "text": .string(quoted)])]))
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        store.notify("Quoted in your reply")
    }

    /// A picture of the conversation becomes a reference attached to the next message.
    private func reference(_ item: JSON) {
        let blob = item["blob"].string
        guard !blob.isEmpty, !store.attachments.contains(where: { $0["blob"].string == blob }) else { return }
        store.attachments.append(.obj(["type": "image", "blob": .string(blob), "mime": .string(item["mime"].string), "name": .string(item["id"].string.isEmpty ? "Picture" : item["id"].string)]))
        store.notify("Added to your reply")
    }

    private func coopName(_ id: String) -> String {
        if id == me { return "You" }
        return coop["participants"].array.first { $0["id"].string == id }?["name"].string ?? "Someone who left"
    }
}

// MARK: - Pieces

/// "Compacted conversation · saved 666K tokens": a muted line that opens the summary in a window of its own.
/// Unfolded in the chat, it was longer than everything around it and took the place one was reading at away.
struct ChatCompactionLine: View {
    let turn: Turn
    @State private var open = false
    private var saved: Int { turn.notice?["saved"].int ?? 0 }
    private var summary: String { turn.source["parts"].array.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n\n") }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { open = true } label: {
                HStack(spacing: 8) {
                    Rectangle().fill(Theme.hairline).frame(height: 1)
                    Text("Earlier messages were summarized\(saved > 0 ? ", saving \(ChatText.tokens(saved)) tokens" : "")").font(.caption).foregroundStyle(Theme.inkMuted).fixedSize()
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.inkMuted)
                    Rectangle().fill(Theme.hairline).frame(height: 1)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint("Shows the summary").disabled(summary.isEmpty)
        }
        .sheet(isPresented: $open) {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text("What the model still knows of the messages above this line.").font(.footnote).foregroundStyle(Theme.inkMuted)
                        MarkdownView(text: summary)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(20)
                }
                .navigationTitle("Summary").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { open = false } } }
            }.sheetHeights([.medium, .large])
        }
    }
}

struct ChatQuoteBlock: View {
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Capsule().fill(Theme.inkMuted.opacity(0.4)).frame(width: 2)
            Text(text).font(.subheadline).foregroundStyle(Theme.inkSecondary).lineLimit(4).multilineTextAlignment(.leading)
        }.frame(maxWidth: 480, alignment: .trailing).accessibilityLabel("Quoted text: \(text)")
    }
}

enum ChatCommandText {
    /// A command the person ran: its `/name` in clay.
    static func attributed(_ text: String) -> AttributedString {
        var result = AttributedString(text)
        if text.hasPrefix("/") {
            let end = text.firstIndex(where: \.isWhitespace) ?? text.endIndex
            if let range = result.range(of: String(text[..<end])) { result[range].foregroundColor = Theme.clay }
        }
        return result
    }
}

struct ChatAuthorLabel: View {
    let name: String
    var asked: String?
    var body: some View {
        HStack(spacing: 6) {
            Avatar(name: name, size: 16)
            Text(asked.map { "\(name), asked for \($0)" } ?? name).font(.caption).foregroundStyle(Theme.inkMuted).lineLimit(1)
        }
    }
}

/// "‹ 2/3 ›": the versions of a message, one retry or edit at a time.
struct ChatVersionSwitcher: View {
    let store: AppStore
    let messageID: String
    let siblings: [String]
    let disabled: Bool

    var body: some View {
        if siblings.count > 1, let index = siblings.firstIndex(of: messageID) {
            HStack(spacing: 0) {
                Button { go(siblings[index - 1]) } label: { Image(systemName: "chevron.left").frame(width: 32, height: 40).contentShape(Rectangle()) }.pointer(.rect(cornerRadius: 10), on: !disabled && index > 0).disabled(disabled || index <= 0).called("Previous version")
                Text("\(index + 1)/\(siblings.count)").font(.caption.monospacedDigit()).accessibilityLabel("Version \(index + 1) of \(siblings.count)")
                Button { go(siblings[index + 1]) } label: { Image(systemName: "chevron.right").frame(width: 32, height: 40).contentShape(Rectangle()) }.pointer(.rect(cornerRadius: 10), on: !disabled && index < siblings.count - 1).disabled(disabled || index >= siblings.count - 1).called("Next version")
            }.font(.system(size: 12, weight: .semibold)).buttonStyle(.plain).foregroundStyle(Theme.inkMuted)
        }
    }

    private func go(_ id: String) {
        UISelectionFeedbackGenerator().selectionChanged()
        Task { do { try await ChatActions.switchBranch(store, to: id) } catch { store.error = ChatError.text(error) } }
    }
}

extension View {
    /// An icon in the row under a message: small to look at, large enough for a finger.
    func rowIcon() -> some View { frame(width: 38, height: 40).contentShape(Rectangle()) }
}
struct RowIconStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View { configuration.label.rowIcon().opacity(configuration.isPressed ? 0.45 : enabled ? 1 : 0.4).pointer(.rect(cornerRadius: 10), on: enabled) }
}

/// The emoji people put on a message in a shared conversation; tapping one adds or takes back yours.
struct ChatReactionPills: View {
    let store: AppStore
    let messageID: String
    /// What the conversation came with; what changed since is in the hub.
    let before: JSON
    let align: HorizontalAlignment
    private var hub: ChatHub { ChatHub.of(store) }
    private var me: String { hub.coop[store.selected ?? ""]?["me"].string ?? "" }
    private var live: [JSON] { hub.reactions[store.selected ?? ""]?[messageID] ?? before.array }

    var body: some View {
        if !live.isEmpty {
            HStack(spacing: 6) {
                ForEach(live, id: \.self) { reaction in
                    let mine = reaction["participants"].array.contains { $0.string == me }
                    Button {
                        Task { do { try await ChatActions.react(store, messageId: messageID, emoji: reaction["emoji"].string, on: !mine) } catch { store.error = ChatError.text(error) } }
                    } label: {
                        Text("\(reaction["emoji"].string) \(reaction["participants"].array.count)").font(.caption.weight(.medium)).padding(.horizontal, 9).padding(.vertical, 4)
                            .background(mine ? Theme.clay.opacity(0.15) : Theme.fill, in: Capsule())
                            .overlay(Capsule().stroke(mine ? Theme.clay.opacity(0.5) : .clear, lineWidth: 1))
                    }.buttonStyle(.plain).accessibilityLabel("\(reaction["emoji"].string), \(reaction["participants"].array.count) \(reaction["participants"].array.count == 1 ? "person" : "people")\(mine ? ", including you" : "")")
                }
            }.frame(maxWidth: .infinity, alignment: align == .trailing ? .trailing : .leading)
        }
    }
}

/// A reply that failed: what went wrong, the settings page that fixes it, and Try again.
struct ChatMessageError: View {
    let error: JSON
    var retry: (() -> Void)?
    private var fix: SettingsPageID? { error["fix"].stringOrNil.flatMap(SettingsPageID.fix) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.danger)
                Text(error["message"].string).font(.subheadline).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            HStack(spacing: 14) {
                if let fix { Button("Fix in Settings") { openSettings(fix) }.font(.subheadline.weight(.semibold)) }
                if error["code"].string == "limit_reached" { Button("See your usage") { openSettings(.usage) }.font(.subheadline.weight(.semibold)) }
                if let retry { Button { retry() } label: { Label("Try again", systemImage: "arrow.clockwise") }.font(.subheadline.weight(.semibold)) }
            }.tint(Theme.clay)
        }
        .padding(14).background(Theme.removed, in: RoundedRectangle(cornerRadius: 14, style: .continuous)).accessibilityElement(children: .contain)
    }
}

/// The provider ended the reply itself: said as theirs, not Atelier's.
struct ChatProviderStopped: View {
    var edit: (() -> Void)?
    var retry: (() -> Void)?
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("The model provider stopped this response.\(edit != nil || retry != nil ? " Edit your message or try again." : "")", systemImage: "hand.raised.slash").font(.subheadline).foregroundStyle(Theme.inkSecondary)
            HStack(spacing: 14) {
                if let edit { Button { edit() } label: { Label("Edit", systemImage: "pencil") } }
                if let retry { Button { retry() } label: { Label("Try again", systemImage: "arrow.clockwise") } }
            }.font(.subheadline.weight(.semibold)).tint(Theme.clay)
        }
    }
}

/// Editing a person's message inside its own bubble, which grows with the words: it is sent again as a new version, with its
/// pictures and quotes kept. The box stays until the server has it, and what was written is there again when it was left
/// without a decision (another chat, a notification).
struct ChatEditBox: View {
    let store: AppStore
    let turn: Turn
    @State private var text: String
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var focused: Bool
    @Environment(\.verticalSizeClass) private var height

    init(store: AppStore, turn: Turn) {
        self.store = store; self.turn = turn
        _text = State(initialValue: ChatHub.of(store).edits[turn.id] ?? Self.said(turn))
    }
    static func said(_ turn: Turn) -> String {
        turn.plainText.isEmpty ? turn.source["parts"].array.filter { $0["type"].string == "text" }.map { $0["text"].string }.joined(separator: "\n\n") : turn.plainText
    }
    /// What goes to the server: the new words, and everything that came with the old ones.
    static func parts(_ turn: Turn, text: String) -> [JSON] {
        turn.source["parts"].array.filter { part in
            let type = part["type"].string
            return type == "image" || type == "document" || (type == "context" && ["quote", "area"].contains(part["notice"]["kind"].string))
        } + [JSON.text(text.trimmingCharacters(in: .whitespacesAndNewlines))]
    }
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func cancel() {
        guard !sending else { return }
        ChatHub.of(store).edits[turn.id] = nil
        close()
    }
    private func close() {
        focused = false
        withAnimation(.smooth(duration: 0.25)) { ChatHub.of(store).editing = nil }
    }
    private func send() {
        guard !sending, !empty else { return }
        sending = true; problem = nil
        Task {
            defer { sending = false }
            do {
                try await ChatActions.edit(store, messageId: turn.id, parts: Self.parts(turn, text: text))
                ChatHub.of(store).edits[turn.id] = nil
                ChatHub.of(store).edited += 1
                if ChatHub.of(store).editing == turn.id { close() }
            } catch { problem = ChatError.text(error) }
        }
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            TextField("Message", text: $text, axis: .vertical)
                // Longer than this it scrolls inside, so that the buttons stay above the keyboard.
                .lineLimit(1...(height == .compact ? 3 : 9))
                .font(.system(.body)).foregroundStyle(Theme.ink).focused($focused).disabled(sending)
                .padding(.horizontal, 16).padding(.vertical, 11)
                .background(Theme.fill, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.clay.opacity(0.7), lineWidth: 1.5) }
                .environment(\.layoutDirection, MarkdownInline.isRightToLeft(text) ? .rightToLeft : .leftToRight)
                .accessibilityLabel("Edit message")
                .onChange(of: text) { _, new in ChatHub.of(store).edits[turn.id] = new }
            if let problem { Text(problem).font(.footnote).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .trailing).multilineTextAlignment(.trailing) }
            HStack(spacing: 8) {
                Button { cancel() } label: { Text("Cancel").padding(.horizontal, 14).frame(height: 36).contentShape(Capsule()) }
                    .foregroundStyle(Theme.inkSecondary).keyboardShortcut(.escape, modifiers: []).disabled(sending)
                Button { send() } label: {
                    Text("Send").opacity(sending ? 0 : 1).overlay { if sending { ProgressView().controlSize(.small).tint(.white) } }
                        .foregroundStyle(.white).padding(.horizontal, 18).frame(height: 36).background(Theme.clay, in: Capsule())
                }
                .keyboardShortcut(.return, modifiers: .command).disabled(sending || empty).opacity(empty ? 0.45 : 1)
                .accessibilityLabel(sending ? "Sending" : "Send edited message")
            }
            .buttonStyle(.plain).font(.subheadline.weight(.semibold))
        }
        .onAppear { focused = true }
    }
}
