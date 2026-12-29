import SwiftUI

/// Side chats (`/btw`): a question beside a conversation. It sees the conversation, only reads, and never joins it.
struct ChatSideChatsSheet: View {
    let store: AppStore
    var open: (String) -> Void
    @State private var chats: [JSON] = []
    @State private var state: ChatGalleryModel.LoadState = .idle
    @State private var question = ""
    @State private var busy = false
    @FocusState private var asking: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.wideWindow) private var wide
    private var hub: ChatHub { ChatHub.of(store) }
    private var parent: String { store.selected ?? "" }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(alignment: .bottom, spacing: 8) {
                        TextField("Ask a side question", text: $question, axis: .vertical).lineLimit(1...5).focused($asking)
                            .onKeyPress(.return, phases: [.down, .repeat]) { press in
                                switch ReturnKey.meaning(press) {
                                case .text: return .ignored
                                case .nothing: return .handled
                                case .send: start(); return .handled
                                }
                            }
                        Button { start() } label: { Image(systemName: "arrow.up.circle.fill").font(.system(size: 28)).foregroundStyle(Theme.clay) }.buttonStyle(.plain).pointer(Circle(), on: !busy && !blank).disabled(busy || blank).called("Ask")
                    }
                } footer: { Text("A side chat sees this conversation and only reads. It doesn't join it or wait for it.") }
                Section {
                    switch state {
                    case .idle, .loading: HStack { Spacer(); ProgressView(); Spacer() }
                    case .failed(let message): InlineError(message: message) { Task { await load() } }.listRowBackground(Color.clear)
                    default:
                        if chats.isEmpty { Text("No side chats yet.").foregroundStyle(Theme.inkMuted) }
                        ForEach(chats, id: \.self) { chat in
                            Button { go(chat["id"].string) } label: {
                                HStack(spacing: 12) {
                                    IconTile(symbol: "bubble.left.and.text.bubble.right", size: 32)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(chat["title"].string.isEmpty ? "Side chat" : chat["title"].string).font(.body).foregroundStyle(Theme.ink).lineLimit(2)
                                        Text(Date(timeIntervalSince1970: chat["updatedAt"].double / 1000).relative).font(.footnote).foregroundStyle(Theme.inkMuted)
                                    }
                                    Spacer()
                                    if chat["status"].string == "running" { ProgressView().controlSize(.small) }
                                }.contentShape(Rectangle())
                            }.buttonStyle(.plain)
                            .swipeActions { Button { close(chat) } label: { Label("Delete", systemImage: "trash") }.tint(Theme.dangerFill) }
                            .contextMenu {
                                Button("Open", systemImage: "bubble.left") { go(chat["id"].string) }
                                Divider()
                                Button("Delete", systemImage: "trash", role: .destructive) { close(chat) }
                            }
                        }
                    }
                } header: { Text("Side chats") }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken)
            .navigationTitle("Side chats").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await load() }
            // On a phone the keyboard would cover the list; an iPad's panel stands clear of it. Not before the panel is there.
            .task { if wide { try? await Task.sleep(for: .milliseconds(350)); if !Task.isCancelled { asking = true } } }
            .onChange(of: hub.sideChatTick[parent]) { _, _ in Task { await load() } }
        }.tint(Theme.clay).sheetHeights([.medium, .large])
    }

    private func load() async {
        do { chats = try await ChatActions.sideChats(store, of: parent); state = .loaded } catch is CancellationError { return } catch { state = chats.isEmpty ? .failed(ChatError.text(error)) : .loaded }
    }

    private var blank: Bool { question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func start() {
        guard !busy, !blank else { return }
        busy = true
        let text = question
        Task {
            defer { busy = false }
            do { let id = try await ChatActions.startSideChat(store, question: text); question = ""; go(id) } catch { store.error = ChatError.text(error) }
        }
    }

    private func go(_ id: String) {
        hub.sideChatParent[id] = parent
        open(id)
    }

    private func close(_ chat: JSON) {
        Notices.ask("Delete this side chat?", "Its messages are deleted. This can't be undone.", action: "Delete") {
            Task { do { try await ChatActions.delete(store, chat["id"].string); chats.removeAll { $0["id"] == chat["id"] } } catch { store.error = ChatError.text(error) } }
        }
    }
}
