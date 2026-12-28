import SwiftUI

/// Messages someone sends often: picked with "/" in any message box, kept from a message they sent, or written in Settings.
enum SavedPrompts {
    /// A first name for a prompt: its first few words.
    static func name(for text: String) -> String {
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").first ?? ""
        var name = ""
        for word in line.split(whereSeparator: \.isWhitespace) {
            if !name.isEmpty, name.count + 1 + word.count > 32 { break }
            name += (name.isEmpty ? "" : " ") + word
        }
        name = String(name.prefix(80))
        while let last = name.last, ".,:;!?…".contains(last) { name.removeLast() }
        return name
    }

    /// Keeps a message under a name; its text is there already, so the name is all there is to ask.
    @MainActor static func keep(_ text: String, store: AppStore) {
        Notices.prompt("Save as prompt", "Type / and a few letters of the name in any message box to use it.", placeholder: "Name", text: name(for: text)) { name in
            Task {
                do {
                    _ = try await store.rpc.call("savedPrompts.save", ["name": .string(String(name.prefix(80))), "text": .string(text)])
                    await ChatHub.of(store).loadSavedPrompts()
                    store.notify("Prompt saved")
                } catch { store.error = ChatError.text(error) }
            }
        }
    }
}

struct SavedPromptSheet: View {
    let store: AppStore
    let id: String?
    @State private var name: String
    @State private var text: String
    @State private var saving = false
    @State private var problem: String?
    @Environment(\.dismiss) private var dismiss

    /// `prompt`: the one to change; `text`: the message a new one is made from.
    init(store: AppStore, prompt: JSON? = nil, text: String = "") {
        self.store = store
        id = prompt?["id"].string
        _name = State(initialValue: prompt?["name"].string ?? SavedPrompts.name(for: text))
        _text = State(initialValue: prompt?["text"].string ?? text)
    }

    private var ready: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !saving }

    var body: some View {
        NavigationStack {
            Form {
                Section { TextField("Name", text: $name) } footer: { Text("Type / and a few letters of it in any message box.") }
                Section("Prompt") { TextField("Prompt", text: $text, axis: .vertical).lineLimit(6...18).labelsHidden() }
                if let problem { Section { Text(problem).font(.footnote).foregroundStyle(Theme.danger) } }
            }
            .scrollContentBackground(.hidden).background(Theme.sunken)
            .navigationTitle(id == nil ? "Save prompt" : "Edit prompt").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { save() }.disabled(!ready) }
            }
        }
        .tint(Theme.clay).presentationDetents([.medium, .large])
    }

    private func save() {
        saving = true
        Task {
            defer { saving = false }
            var params: [String: JSON] = ["name": .string(String(name.trimmingCharacters(in: .whitespaces).prefix(80))), "text": .string(text)]
            if let id { params["id"] = .string(id) }
            do {
                _ = try await store.rpc.call("savedPrompts.save", params)
                await ChatHub.of(store).loadSavedPrompts()
                if id == nil { store.notify("Prompt saved") }
                dismiss()
            } catch { problem = ChatError.text(error) }
        }
    }
}

struct SavedPromptsSettings: View {
    let store: AppStore
    @State private var editing: Editing?
    private struct Editing: Identifiable { let id = UUID(); var prompt: JSON? }
    private var hub: ChatHub { ChatHub.of(store) }

    var body: some View {
        List {
            if hub.savedPrompts.isEmpty {
                EmptyState(title: "No saved prompts yet", symbol: "bookmark", message: "Keep messages you send often. Type / and a few letters of the name in any message box to put one in.", actionTitle: "New prompt") { editing = Editing() }
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            } else {
                Section {
                    ForEach(hub.savedPrompts, id: \.self) { prompt in
                        Button { editing = Editing(prompt: prompt) } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(prompt["name"].string).foregroundStyle(Theme.ink).lineLimit(1)
                                Text(prompt["text"].string).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(2)
                            }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .swipeActions { Button("Remove", systemImage: "trash") { remove(prompt) }.tint(Theme.dangerFill) }
                        .contextMenu { Button("Remove", systemImage: "trash", role: .destructive) { remove(prompt) } }
                    }
                } footer: { Text("Type / and a few letters of the name in any message box, or hold a message you sent to keep it here.") }
            }
        }
        .scrollContentBackground(.hidden).background(Theme.sunken)
        .navigationTitle("Saved prompts").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { editing = Editing() } label: { Image(systemName: "plus") }.accessibilityLabel("New prompt") } }
        .sheet(item: $editing) { SavedPromptSheet(store: store, prompt: $0.prompt) }
        .task { await hub.loadSavedPrompts() }
    }

    private func remove(_ prompt: JSON) {
        Notices.ask("Remove “\(prompt["name"].string)”?", action: "Remove") {
            Task { do { _ = try await store.rpc.call("savedPrompts.remove", ["id": prompt["id"]]); await hub.loadSavedPrompts() } catch { store.error = ChatError.text(error) } }
        }
    }
}
