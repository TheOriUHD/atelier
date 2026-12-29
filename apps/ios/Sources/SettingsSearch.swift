import SwiftUI

// Search in Settings: every row, the words people look for it with, and the page it is on. A row that only some servers or
// people have is found only where its page is open to them. The words follow the desktop's search-index.ts.

struct SettingsRowEntry: Identifiable, Equatable {
    let page: SettingsPageID
    let label: String
    let keywords: String
    /// On a page everyone has, but shown to admins only.
    let admin: Bool
    /// What the server must offer (`app.info`) for the row to be there.
    let needs: String?
    var id: String { "\(page.rawValue) \(label)" }

    init(_ page: SettingsPageID, _ label: String, _ keywords: String = "", admin: Bool = false, needs: String? = nil) {
        self.page = page; self.label = label; self.keywords = keywords; self.admin = admin; self.needs = needs
    }
}

enum SettingsSearch {
    static let index: [SettingsRowEntry] = [
        .init(.general, "Theme", "dark mode light mode color scheme appearance"),
        .init(.general, "Chat font", "typeface serif sans system dyslexic opendyslexic appearance"),
        .init(.general, "Transcript text size", "font size zoom small medium large appearance"),
        .init(.general, "Transcript width", "column narrow wide layout appearance"),
        .init(.general, "Motion", "animation reduced motion accessibility appearance"),
        .init(.general, "Default model", "default chat model picker server default"),
        .init(.general, "Start with the model I used last", "remember last used new conversation"),
        .init(.general, "Default image model", "image generation pictures comfyui server default", needs: "imageGeneration"),
        .init(.general, "Default video model", "video generation clips animation server default", needs: "imageGeneration"),
        .init(.general, "Default speech model", "text to speech tts voice read aloud narration", needs: "audioGeneration"),
        .init(.general, "Default music model", "music generation songs lyrics instrumental", needs: "audioGeneration"),
        .init(.general, "Default sound effects model", "sfx foley ambience", needs: "audioGeneration"),
        .init(.general, "Dictation", "voice speech to text microphone transcription stt talk", admin: true),
        .init(.general, "Speech-to-text service", "voxtral whisper transcribe scribe deepgram groq stt dictation", admin: true),
        .init(.general, "Atelier's speech model", "nemotron speech to text offline local download dictation", admin: true),
        .init(.general, "Dictation language", "voice speech microphone transcription spoken language"),
        .init(.general, "Hold to record", "push to talk press and hold voice microphone dictation"),
        .init(.general, "Notify me when a reply finishes", "notifications alert done finished turn code background push"),
        .init(.general, "Notify me when Atelier needs me", "notifications alert permission question input push"),
        .init(.general, "Notifications on this device", "push reminder scheduled phone background closed lock screen"),

        .init(.account, "Profile photo", "avatar picture image"),
        .init(.account, "Full name", "profile display name"),
        .init(.account, "What should Atelier call you?", "profile nickname greeting call me"),
        .init(.account, "Instructions", "custom instructions system prompt preferences about me personalization"),
        .init(.account, "Your ATELIER.md", "personal instructions instruction file conventions memory code"),
        .init(.account, "Personality", "presets custom modes tone emoji technical relaxed personalization"),
        .init(.account, "Response style", "tone concise explanatory formal personalization"),
        .init(.account, "Remote control", "devices sessions privacy"),
        .init(.account, "Content safeguards", "filter safety"),
        .init(.account, "Username", "login user name"),
        .init(.account, "Change password", "set a password security login"),
        .init(.account, "Pair mobile app", "qr code mobile iphone ipad scan sign in phone", needs: "terminalSignIn"),
        .init(.account, "Approve a sign-in", "terminal cli code browser extension device link", needs: "terminalSignIn"),
        .init(.account, "Log out", "sign out logout leave"),
        .init(.account, "Log out of all devices", "sign out everywhere sessions security"),
        .init(.account, "Passkeys", "webauthn security key touch id face id login"),
        .init(.account, "Connected sign-ins", "sso single sign-on oidc openid connect authentik keycloak google"),
        .init(.account, "Active sessions", "sign out revoke logins security"),
        .init(.account, "Devices", "computers desktop machines browsers"),

        .init(.privacy, "Keep conversations", "history retention auto-delete old chats days"),
        .init(.privacy, "Temporary chats", "incognito private memory fresh ghost"),
        .init(.privacy, "Export my data", "download backup zip archive takeout"),
        .init(.privacy, "Delete all conversations", "erase wipe clear history remove chats sessions"),
        .init(.privacy, "Clear drafts on this device", "unsent messages"),
        .init(.privacy, "What leaves this device", "connections network telemetry"),

        .init(.memory, "Search and reference chats", "history past conversations recall remember"),
        .init(.memory, "Generate memory from chats", "remember learn personalization context about me"),
        .init(.memory, "Include sensitive topics in memory", "health religion private personal"),
        .init(.memory, "Import memory from other AI providers", "import migrate move switch"),
        .init(.memory, "Model for memory", "small model imports"),
        .init(.memory, "Your memory", "preferences profile topics areas people projects forget delete"),

        .init(.usage, "Your usage", "tokens requests cost spend statistics dollars"),
        .init(.usage, "Tokens by day", "chart daily history"),
        .init(.usage, "By model", "models tokens per second speed throughput"),
        .init(.usage, "Images, videos and sounds", "image generation cost estimate"),
        .init(.usage, "Your limits", "limit quota cap budget reset"),
        .init(.usage, "Prices", "pricing price table cost dollars cache", admin: true),

        .init(.code, "Always-allowed actions", "permissions rules always allow approve bash connector"),
        .init(.code, "Explain each change", "reason why rationale permission edit write"),
        .init(.code, "Code appearance", "syntax theme highlighting colors diff light dark"),
        .init(.code, "Default transcript view", "verbose thinking expand details tool calls"),
        .init(.code, "Permanent goal mode", "tasks todos continue automatic goal"),
        .init(.code, "Suggested replies", "suggestion autocomplete next message"),
        .init(.code, "Code font", "typeface monospace mono"),
        .init(.code, "Interface font", "typeface ui font sans dyslexic"),
        .init(.code, "Commit author", "git user.name user.email identity commit"),

        .init(.folders, "Folders", "workspaces projects repositories directories trusted open folder"),
        .init(.folders, "SSH connections", "ssh remote host password known_hosts key server"),
        .init(.cloud, "GitHub", "connect sign in account personal access token pat disconnect"),
        .init(.cloud, "Codespaces", "remote machine devcontainer idle timeout repository"),

        .init(.yourModels, "Models on your computers", "personal my models local models ollama llama.cpp lm studio comfyui forge image server"),
        .init(.yourModels, "Claude plan", "sign in claude code subscription pro max"),
        .init(.onDevice, "On-device models", "download offline local gemma qwen lfm this iphone ipad"),
        .init(.onDevice, "Use mobile data", "cellular download"),
        .init(.personalConnectors, "Your connectors", "mcp model context protocol integrations servers"),
        .init(.skills, "Skills", "slash commands agent skills skill.md"),
        .init(.skills, "Install from GitHub", "add skill download repository", admin: true),
        .init(.prompts, "Saved prompts", "templates snippets reuse message slash"),
        .init(.shortcuts, "Keyboard shortcuts", "hotkey keybinding hardware keyboard"),

        .init(.help, "Report an issue", "bug feedback support problem crash broken error contact screenshot"),
        .init(.help, "Request a feature", "idea suggestion wish feedback improvement"),
        .init(.help, "Allow reports to the Atelier developer", "bug feedback diagnostics telemetry disable", admin: true),
        .init(.help, "Documentation", "help manual guide docs faq how to"),
        .init(.help, "What's new", "release notes changelog update version highlights"),
        .init(.help, "Diagnostics", "debug logs version copy support"),
        .init(.help, "About this app", "version build server website source code"),
        .init(.help, "Licenses", "license legal noncommercial"),

        .init(.providers, "Add a provider", "connect api key base url endpoint ollama llama.cpp anthropic openai mistral vibe openrouter vllm claude plan chatgpt copilot"),
        .init(.providers, "Detected on this server", "auto-detect scan ollama llama.cpp lm studio environment"),
        .init(.providers, "Share a provider", "share code give access someone else limits"),
        .init(.providers, "Use a share code", "shared with you redeem"),
        .init(.providers, "Memory budget", "vram gpu requests at once context"),

        .init(.media, "Image, video and audio providers", "image generation comfyui forge automatic1111 openai gemini fal replicate speech music"),
        .init(.media, "Image, video and audio models", "hide favorite description workflows"),
        .init(.media, "Default media models for everyone", "server default image video speech music sound"),
        .init(.media, "Let models make images", "turn off disable pictures generate image"),
        .init(.media, "Let models make videos", "turn off disable clips generate video"),
        .init(.media, "Let models make sounds", "turn off disable speech tts music sound effects"),
        .init(.media, "Media limits per person", "images per day spend quota budget dollars per turn"),

        .init(.models, "Default model for everyone", "default chat model server default system default"),
        .init(.models, "Small model", "titles summaries memory compaction background fast model"),
        .init(.models, "Available models", "hide favorite visibility context length tool calling probe vision temperature overrides prompt size unreachable"),
        .init(.models, "System prompt for a model", "instructions override per model"),
        .init(.models, "Recalculate all", "calculate context memory budget"),
        .init(.models, "Claude Code names", "alias opus sonnet haiku fable agent skill"),

        .init(.decisions, "Use decision models", "decide classifier classify yes or no probability turn off"),
        .init(.decisions, "Decision model", "nimble tev1 jev ollama llama.cpp openrouter automatic local"),
        .init(.decisions, "Add decision service", "typesafe jev system one decisionmodels llama-server api key endpoint"),
        .init(.decisions, "Auto mode check", "auto mode reviewer approve permissions compare faster"),
        .init(.decisions, "Compared with the reviewer", "auto mode misses accuracy reset statistics"),
        .init(.decisions, "Let the assistant sort many things at once", "decide tool sort classify triage batch emails"),
        .init(.decisions, "Use it for Atelier's small choices", "background memory web search questions faster"),

        .init(.capabilities, "Web search", "internet search engine duckduckgo bing brave browse online searxng tavily api key"),
        .init(.capabilities, "Test search", "status limited blocked working"),
        .init(.capabilities, "Web fetch", "url browse read page internet"),
        .init(.capabilities, "Instructions for every conversation", "organization company system prompt admin instructions policy"),
        .init(.capabilities, "Let people edit memory by hand", "manual entries preferences"),
        .init(.capabilities, "Extra safeguards for everyone", "content filter moderation nsfw adult sexual hate harassment self-harm safety"),
        .init(.capabilities, "Younger people", "children teen minor school safeguards"),
        .init(.capabilities, "Crisis resource", "helpline hotline safeguards"),

        .init(.adminCode, "Default permission mode", "auto mode ask accept edits plan mode bypass permissions"),
        .init(.adminCode, "Permission rules", "allow ask deny block allowlist denylist bash"),
        .init(.adminCode, "Additional directories", "permissions folders paths workspace roots"),
        .init(.adminCode, "Ultracode", "effort sub-agents agents orchestration tokens cost budget"),
        .init(.adminCode, "Claude Code compatibility", "claude.md .claude settings.json import rules skills commands agents hooks"),
        .init(.adminCode, "Hooks", "pretooluse posttooluse stop sessionstart automation lint format"),
        .init(.adminCode, "Keep checkpoints for", "rewind undo restore history days storage"),
        .init(.adminCode, "System AGENTS.md", "claude.md system prompt instructions global"),

        .init(.connectors, "Connectors", "mcp model context protocol servers integrations add import tool permissions"),
        .init(.plugins, "Installed plugins", "enable disable uninstall skills commands agents extensions"),
        .init(.plugins, "Add from a marketplace", "install plugin browse github"),
        .init(.secrets, "Keys and secrets", "api key token credentials rotate delete secret store encrypted"),

        .init(.users, "Users", "people accounts members add user role admin reset password disable delete"),
        .init(.users, "Waiting for approval", "approve reject sign up pending requests"),
        .init(.users, "Invite codes", "invite join code link"),
        .init(.limits, "Tokens per person", "limit cap quota budget daily monthly"),
        .init(.limits, "Cost per person", "limit cap quota budget dollars money spend daily monthly"),
        .init(.limits, "Requests per person per hour", "limit rate limit hourly throttle"),
        .init(.limits, "Limits for one person", "exempt override near limit people"),

        .init(.server, "Server version", "update upgrade release latest docker image"),
        .init(.server, "Update channel", "beta stable prerelease early access new version"),
        .init(.server, "Update automatically", "auto update upgrade download install restart updater"),
        .init(.server, "Update server", "upgrade docker compose pull restart updater new version"),
        .init(.server, "Sign-up", "registration open sign-up invite only join policy"),
        .init(.server, "Single sign-on", "sso oidc openid connect oauth authentik keycloak identity provider"),
        .init(.server, "Data folder", "storage location database backup back up"),
        .init(.activity, "Activity log", "audit history who did changes sign-ins failed login security events"),
        .init(.activity, "Keep activity for", "audit retention days delete old"),
        .init(.activity, "Export activity", "audit download json backup report"),
        .init(.serverDeveloper, "Record provider requests", "inspector debug network http api requests headers"),
        .init(.serverDeveloper, "Connector logs", "mcp connectors stderr debug errors"),
        .init(.serverDeveloper, "Reload connectors and extensions", "restart refresh mcp skills plugins"),
        .init(.developer, "Developer options", "connection check reconnect request log"),
    ]

    struct Result: Identifiable, Equatable {
        let page: SettingsPageID
        /// Nil when the page itself is what was found.
        let row: SettingsRowEntry?
        var id: String { row?.id ?? page.rawValue }
        var title: String { row?.label ?? page.title }
    }

    private static func plain(_ text: String) -> String { text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).replacingOccurrences(of: "\u{2019}", with: "'") }

    /// Every word typed must be found somewhere: in the name, the words for it, or the name of its page. A name that starts
    /// with what was typed comes first, then one that holds it, then the rest, each in the order of the pages.
    static func results(_ query: String, open: (SettingsPageID) -> Bool, row: (SettingsRowEntry) -> Bool) -> [Result] {
        let typed = plain(query).trimmingCharacters(in: .whitespacesAndNewlines)
        let words = typed.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !words.isEmpty else { return [] }
        func rank(_ name: String, _ rest: String) -> Int? {
            let title = plain(name), all = title + " " + plain(rest)
            guard words.allSatisfy(all.contains) else { return nil }
            return title == typed ? 0 : title.hasPrefix(typed) ? 1 : words.allSatisfy(title.contains) ? 2 : 3
        }
        var found: [(rank: Int, order: Int, result: Result)] = []
        for page in SettingsPageID.allCases where open(page) {
            let titles = index.filter { $0.page == page && row($0) }
            // The page is found by its name, unless a row of the same name says the same.
            if !titles.contains(where: { $0.label == page.title }), let rank = rank(page.title, "") { found.append((rank, found.count, Result(page: page, row: nil))) }
            for entry in titles { if let rank = rank(entry.label, "\(entry.keywords) \(page.title)") { found.append((rank, found.count, Result(page: page, row: entry))) } }
        }
        return found.sorted { ($0.rank, $0.order) < ($1.rank, $1.order) }.map(\.result)
    }

    @MainActor static func results(_ query: String, for store: AppStore) -> [Result] {
        let local = store.authStatus["local"].bool
        let signIn: Set<String> = ["Username", "Change password", "Pair mobile app", "Approve a sign-in", "Log out", "Log out of all devices", "Passkeys", "Connected sign-ins", "Active sessions", "Devices"]
        return results(query, open: { $0.available(for: store) }, row: { entry in
            if entry.admin && !store.isAdmin { return false }
            if let needs = entry.needs, !store.offers(needs) { return false }
            // A desktop app shared on the network has one person and no accounts.
            return !(local && entry.page == .account && signIn.contains(entry.label))
        })
    }
}

/// The results in place of the list of pages; a tap opens the page the row is on.
struct SettingsSearchResults: View {
    let store: AppStore
    let query: String
    /// On an iPad, where the page opens beside the list. Without it a result is a link in the list's own stack.
    var choose: (@MainActor (SettingsPageID) -> Void)?
    var body: some View {
        let results = SettingsSearch.results(query, for: store)
        if results.isEmpty {
            ContentUnavailableView("No setting matches \"\(query.trimmingCharacters(in: .whitespaces))\"", systemImage: "magnifyingglass").listRowBackground(Color.clear)
        } else {
            Section {
                ForEach(results) { result in
                    if let choose { Button { choose(result.page) } label: { label(result) } } else { NavigationLink(value: result.page) { label(result) } }
                }
            }
        }
    }

    private func label(_ result: SettingsSearch.Result) -> some View {
        NavRow(symbol: result.page.symbol, title: result.title, subtitle: result.row == nil ? nil : result.page.isAdmin ? "Admin › \(result.page.title)" : result.page.title)
    }
}
