import Foundation

/// What a tool call did, in words: "Read app.ts · 40 lines", "Ran 3 commands, read app.ts". The rules and the wording are
/// the ones of packages/client/src (tools.ts, activity.ts, phase.ts): change both together.
struct ToolInfo {
    let icon: String
    let verb: String
    let target: String
    /// What came back, once it did: "40 lines", "3 matches in 2 files".
    var meta = ""

    init(_ call: JSON, result: String? = nil, root: String = "") {
        let words = ToolWords.words(call, result: result, root: root)
        icon = ToolWords.icon(call["name"].string)
        verb = words.verb
        target = words.target
        meta = words.meta
    }

    /// "Read 4 files, ran 2 commands".
    static func summary(_ steps: [ToolStep], root: String = "") -> String { ToolWords.sentence(ToolWords.phrases(steps.map(\.shownCall), root: root)) }
}

enum ToolWords {
    typealias Words = (verb: String, target: String, meta: String)

    private static func count(_ n: Int, _ one: String, _ many: String? = nil) -> String { "\(n) \(n == 1 ? one : many ?? one + "s")" }
    private static func plural(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? one : many.replacingOccurrences(of: "#", with: String(n)) }
    static func capitalized(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }

    /// `path` relative to the session's folder when it lies inside it.
    static func path(_ path: String, _ root: String) -> String {
        guard !root.isEmpty, path.hasPrefix(root), let next = path.dropFirst(root.count).first, next == "/" || next == "\\" else { return path }
        return String(path.dropFirst(root.count + 1))
    }

    /// A folder as the transcript names it: the session's own is "the folder", another by its path.
    static func folder(_ folder: String, _ root: String) -> String {
        var shown = path(folder, root)
        while let last = shown.last, last == "/" || last == "\\" { shown.removeLast() }
        return shown.isEmpty || shown == "." || shown == "~" || (!root.isEmpty && (folder == root || folder == root + "/")) ? "the folder" : shown
    }

    static func host(_ url: String) -> String {
        guard let host = URL(string: url)?.host else { return url }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// Names connectors are known by, where capitalizing the first letter isn't how they are written.
    private static let connectors = ["github": "GitHub", "gitlab": "GitLab", "notion": "Notion", "linear": "Linear", "gmail": "Gmail", "google_drive": "Google Drive", "slack": "Slack", "figma": "Figma", "youtube": "YouTube", "openai": "OpenAI", "hubspot": "HubSpot"]
    static func connector(_ server: String) -> String {
        if let known = connectors[server.lowercased()] { return known }
        let words = server.replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return words.isEmpty ? server : capitalized(words)
    }
    static func connector(ofTool name: String) -> String? {
        let parts = name.components(separatedBy: "__")
        return parts.count >= 3 && parts[0] == "mcp" ? parts[1] : nil
    }

    /// Who a SendMessage call writes to: "parent", a sub-agent's task id, or a session id.
    static func recipient(_ to: String) -> String { to == "parent" ? "the parent session" : to.hasPrefix("agent:") ? "a sub-agent" : "another session" }
    static func sender(_ relation: String) -> String { relation == "parent" ? "the parent session" : relation == "sub-agent" ? "a sub-agent" : "another session" }

    static let looks: Set<String> = ["read", "find", "screenshot", "tabs"]
    static let memoryTools: Set<String> = ["MemorySearch", "MemoryView", "MemoryUpdate", "ChatSearch", "ChatRead"]

    /// Why Auto mode didn't let a call run, from its result; nil for any other (packages/client/src/tools.ts, `autoBlockReason`).
    static func autoBlockReason(_ text: String) -> String? {
        let ends = [("Auto mode blocked this action: ", " Don't reach the same result another way."), ("Auto mode suggests a less intrusive way: ", " Reach the same result that way.")]
        for (start, end) in ends where text.hasPrefix(start) {
            guard let stop = text.range(of: end) else { continue }
            // The kind in front ("[Force push]:") is for the agent.
            let why = String(text[text.index(text.startIndex, offsetBy: start.count)..<stop.lowerBound]).replacingOccurrences(of: #"^\[[^\]]*\]:\s*"#, with: "", options: .regularExpression)
            return why.isEmpty ? nil : why
        }
        return nil
    }

    // MARK: a finished run

    /// What a run did, lowercase, in the order its tools were first used.
    static func phrases(_ calls: [JSON], root: String = "") -> [String] {
        var order: [String] = [], groups: [String: [JSON]] = [:]
        for call in calls {
            let name = call["name"].string, input = call["input"]
            let group: String
            if let server = connector(ofTool: name) { group = "mcp:" + server }
            // The browser only looking at a page reads it, as WebFetch does: one count for both.
            else if name == "Browser", looks.contains(input["action"].string) { group = "WebFetch" }
            else {
                switch name {
                case "Glob": group = "Grep"
                case "MemoryView": group = "MemorySearch"
                case "MemoryUpdate": group = "MemoryUpdate:" + input["op"].string
                case "MultiEdit", "NotebookEdit": group = "Edit"
                default: group = name
                }
            }
            if groups[group] == nil { order.append(group) }
            groups[group, default: []].append(call)
        }
        return order.map { phrase($0, groups[$0] ?? [], root) }
    }

    private static func phrase(_ name: String, _ list: [JSON], _ root: String) -> String {
        let n = list.count
        func files(_ verb: String, _ noun: String) -> String {
            var names: [String] = []
            for call in list {
                let given = call["input"]["file_path"].string.isEmpty ? call["input"]["notebook_path"].string : call["input"]["file_path"].string
                let file = given.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? given
                if !names.contains(file) { names.append(file) }
            }
            return names.count == 1 ? "\(verb) \(names[0].isEmpty ? "a file" : names[0])" : "\(verb) \(names.count) \(noun)"
        }
        switch name {
        case "Bash": return plural(n, "ran a command", "ran # commands")
        case "ViewedImage": return files("looked at", "images")
        case "ListedFolder":
            let folders = Set(list.map { folder($0["input"]["file_path"].string, root) })
            return folders.count == 1 ? "listed \(folders.first!)" : "listed \(folders.count) folders"
        case "Read": return files("read", "files")
        case "Write": return files("created", "files")
        case "Edit": return files("edited", "files")
        case "SaveImage": return files("saved", "images")
        case "SaveVideo": return files("saved", "videos")
        case "SaveAudio": return files("saved", "sounds")
        case "ViewImage": return plural(n, "looked at a picture", "looked at # pictures")
        case "Grep": return plural(n, "searched the code", "searched the code # times")
        case "WebSearch": return plural(n, "searched the web", "searched the web # times")
        case "WebFetch": return plural(n, "read a page", "read # pages")
        case "MemorySearch": return "looked at memories"
        case "MemoryUpdate:delete": return plural(n, "forgot a memory", "forgot # memories")
        case "MemoryUpdate:update": return plural(n, "updated a memory", "updated # memories")
        case "MemoryUpdate:create", "MemoryUpdate:": return plural(n, "saved a memory", "saved # memories")
        case "ChatSearch": return "searched past chats"
        case "ChatRead": return plural(n, "read a past chat", "read # past chats")
        case "GenerateImage": return plural(n, "made an image", "made # images")
        case "GenerateVideo": return plural(n, "made a video", "made # videos")
        case "GenerateAudio": return plural(n, "made a sound", "made # sounds")
        case "BashOutput": return "checked command output"
        case "KillShell", "KillBash": return plural(n, "stopped a command", "stopped # commands")
        case "TaskStop": return plural(n, "stopped a background task", "stopped # background tasks")
        case "ChangeDirectory": return "changed folder"
        case "AddConnector": return plural(n, "added a connector", "added # connectors")
        case "ComputerAccess": return "asked to use apps"
        case "ComputerApps": return "looked up apps"
        case "OpenApp": return n == 1 ? "opened \(list[0]["input"]["app"].string)" : "opened \(n) apps"
        case "Screenshot": return plural(n, "took a screenshot", "took # screenshots")
        case "FullControl": return list.contains { $0["input"]["action"].string == "request" } ? "took over the mouse and keyboard" : "handed back the mouse and keyboard"
        case "ComputerAction": return plural(list.reduce(0) { $0 + $1["input"]["actions"].array.count }, "used the computer once", "used the computer # times")
        case "Browser": return plural(n, "used the browser once", "used the browser # times")
        case "SendMessage": return n == 1 ? "messaged \(recipient(list[0]["input"]["to"].string))" : "sent \(n) messages"
        case "ListSessions": return "looked up sessions"
        case "ArtifactState": return "checked the artifact"
        case "Time": return "checked the time"
        case "Usage": return "checked usage"
        case "Schedule":
            let actions = Set(list.map { $0["input"]["action"].string })
            return actions.contains("create") ? "scheduled something" : actions.contains("update") || actions.contains("delete") ? "changed what is scheduled" : "checked what is scheduled"
        case "TodoWrite": return "updated the task list"
        case "artifact": return plural(n, "made an artifact", "made # artifacts")
        case "Preview": return plural(n, "opened a page", "opened # pages")
        case "Show": return plural(n, "made a card", "made # cards")
        case "Panes": return list.allSatisfy { $0["input"]["action"].string == "open_terminal" } ? plural(n, "opened a terminal", "opened # terminals") : "looked at the open panes"
        case "ToolSearch": return "looked up tools"
        case "Skill":
            let skill = list[0]["input"]["skill"].string
            return n == 1 && !skill.isEmpty ? "used the \(skill) skill" : plural(n, "used a skill", "used # skills")
        case "Decide": return plural(n, "made a decision", "made # decisions")
        case "ExitPlanMode": return "presented a plan"
        case "Agent", "Task": return plural(n, "ran an agent", "ran # agents")
        case "AskUser", "AskUserQuestion": return "asked you"
        default:
            if name.hasPrefix("mcp:") { let known = connector(String(name.dropFirst(4))); return plural(n, "used \(known)", "used \(known) # times") }
            return "used \(name)"
        }
    }

    /// Phrases as one sentence, at most `max` of them and then how many more.
    static func sentence(_ phrases: [String], max: Int = 3) -> String {
        let list = phrases.filter { !$0.isEmpty }
        let shown = list.count > max + 1 ? Array(list.prefix(max)) : list
        let line = shown.joined(separator: ", ")
        return capitalized(list.count > shown.count ? "\(line) and \(list.count - shown.count) more" : line)
    }

    /// The part of a run's line for what other agents, terminals and checks said.
    static func noticePhrases(_ notices: [JSON]) -> [String] {
        var phrases: [String] = []
        for (relation, many) in [("session", "other sessions"), ("parent", "the parent session"), ("sub-agent", "sub-agents")] {
            let n = notices.count { $0["kind"].string == "message" && $0["from"]["relation"].string == relation }
            if n > 0 { phrases.append(n == 1 ? "a message from \(sender(relation))" : "\(n) messages from \(many)") }
        }
        let ended = notices.count { $0["kind"].string == "agent" }
        if ended > 0 { phrases.append(ended == 1 ? "a background agent finished" : "\(ended) background agents finished") }
        if notices.contains(where: { $0["kind"].string == "terminal" }) { phrases.append("heard from the terminal") }
        let checked = notices.count { $0["kind"].string == "continued" }
        if checked > 0 { phrases.append(checked == 1 ? "carried on after a check" : "carried on after \(checked) checks") }
        return phrases
    }

    // MARK: a running step

    private static let showing = ["pictures": "Finding pictures", "products": "Putting the products side by side", "sounds": "Getting the sounds ready", "quiz": "Making a quiz", "places": "Finding the places", "weather": "Getting the forecast", "timer": "Setting up the timer"]

    /// What a running call does now. `asking`: an open card asks the person about this very call.
    static func running(_ call: JSON, root: String = "", asking: Bool = false) -> String {
        let input = call["input"], name = call["name"].string
        // The model's own words for the step come first, but not over a question to the person.
        if !asking, let line = StepLine.of(call) { return line }
        func file() -> String { path(input["file_path"].string, root) }
        switch name {
        case "Bash": return input["description"].string.isEmpty ? "Running a command" : input["description"].string
        case "Read": return folder(input["file_path"].string, root) == "the folder" ? "Looking through the folder" : "Reading \(file())"
        case "Write": return "Creating \(file())"
        case "Edit", "MultiEdit": return "Editing \(file())"
        case "SaveImage", "SaveVideo", "SaveAudio": return "Saving \(file())"
        case "Glob", "Grep": return "Searching for \(input["pattern"].string)"
        case "WebFetch": return "Reading \(host(input["url"].string))"
        case "WebSearch": return "Searching the web"
        case "Show": return showing[input["kind"].string] ?? "Making a card"
        case "Widget": return input["action"].string == "offer" ? "Thinking" : input["action"].string == "data" ? "Updating a widget" : "Reading how widgets are made"
        case "Schedule": return input["action"].string == "create" ? "Scheduling" : "Checking what is scheduled"
        case "TodoWrite": return "Updating the task list"
        case "Skill": return "Loading a skill"
        case "ToolSearch": return "Looking up tools"
        case "AskUser", "AskUserQuestion": return "Asking a question"
        case "BashOutput": return "Checking a command"
        case "KillShell", "KillBash": return "Stopping a command"
        case "TaskStop": return "Stopping a background task"
        case "ChangeDirectory": return "Changing folder"
        case "AddConnector": return "Adding \(input["name"].string.isEmpty ? "a connector" : input["name"].string)"
        case "ComputerAccess": return asking ? "Asking to use your computer" : "Using your computer"
        case "ComputerApps": return "Looking up apps"
        case "OpenApp": return asking ? "Asking to use your computer" : "Opening \(input["app"].string)"
        case "Screenshot": return "Taking a screenshot"
        case "FullControl": return input["action"].string == "release" ? "Handing back the mouse and keyboard" : asking ? "Asking for the mouse and keyboard" : "Using your computer"
        case "ComputerAction": return "Using your computer"
        case "Browser": return "Using the browser"
        case "Agent", "Task": return "Running an agent"
        case "SendMessage": return "Messaging \(recipient(input["to"].string))"
        case "ListSessions": return "Looking up sessions"
        case "ArtifactState": return "Checking the artifact"
        case "Time": return "Checking the time"
        case "Usage": return "Checking usage"
        case "Decide": return "Making a decision"
        case "Panes": return "Looking at the open panes"
        case "Preview": return "Opening a page"
        case "ViewImage": return "Looking at a picture"
        case "ExitPlanMode": return "Presenting a plan"
        case "MemorySearch", "MemoryView": return "Looking at memories"
        case "MemoryUpdate": return input["op"].string == "delete" ? "Forgetting a memory" : input["op"].string == "update" ? "Updating a memory" : "Saving a memory"
        case "ChatSearch": return "Searching past chats"
        case "ChatRead": return "Reading a past chat"
        default: return connector(ofTool: name).map { "Using \(connector($0))" } ?? "Using \(name)"
        }
    }

    // MARK: one step

    static let actionsDone = ["left_click": "Clicked", "right_click": "Right-clicked", "middle_click": "Middle-clicked", "double_click": "Double-clicked", "triple_click": "Triple-clicked", "mouse_move": "Moved the pointer", "left_click_drag": "Dragged", "scroll": "Scrolled", "type": "Typed", "key": "Pressed", "wait": "Waited", "screenshot": "Took a screenshot", "zoom": "Zoomed in", "cursor_position": "Checked the pointer"]
    static func action(_ action: JSON) -> String {
        if !action["summary"].string.isEmpty { return action["summary"].string }
        let words = actionsDone[action["action"].string] ?? action["action"].string
        return action["action"].string == "key" ? "\(words) \(action["text"].string)" : words
    }

    private static func listed(_ text: String) -> Int { (text.components(separatedBy: "\n\n").first ?? "").split(separator: "\n").count }
    private static func groups(_ pattern: String, in text: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } ?? "" }
    }
    private static func found(_ result: String) -> String {
        if result.hasPrefix("No files found") || result.hasPrefix("No matches found") { return "no matches" }
        if let m = groups(#"^Found (\d+) files"#, in: result) { return count(Int(m[1]) ?? 0, "file") }
        if let m = groups(#"(\d+) matching lines in (\d+) files"#, in: result) { return "\(count(Int(m[1]) ?? 0, "match", "matches")) in \(count(Int(m[2]) ?? 0, "file"))" }
        return count(listed(result), "line")
    }

    /// What a call did, to what, and (once it has a result) what came back.
    static func words(_ call: JSON, result: String? = nil, root: String = "") -> Words {
        let input = call["input"], name = call["name"].string
        func file(_ key: String = "file_path") -> String { path(input[key].string, root) }
        switch name {
        case "ViewedImage": return ("Looked at", file(), "")
        case "ListedFolder":
            let entries = (result ?? "").components(separatedBy: "\n").dropFirst().filter { !$0.isEmpty && !$0.hasPrefix("[Only the first") }.count
            return ("Listed", folder(input["file_path"].string, root), result == nil ? "" : entries > 0 ? count(entries, "item") : "empty")
        case "Read":
            let lines = result.map { text in text.split(separator: "\n").count { $0.range(of: #"^\s*\d+\t"#, options: .regularExpression) != nil } } ?? 0
            return ("Read", file(), lines > 0 ? count(lines, "line") : "")
        case "Glob": return ("Searched for", input["pattern"].string, result.map { $0.hasPrefix("No files found") ? "no files" : count(listed($0), "file") } ?? "")
        case "Grep": return ("Searched for", input["pattern"].string + (input["path"].string.isEmpty ? "" : " in \(file("path"))"), result.map(found) ?? "")
        case "Edit", "MultiEdit": return ("Edited", file(), "")
        case "NotebookEdit": return ("Edited", file("notebook_path"), "")
        case "Write": return ("Created", file(), "")
        case "SaveImage", "SaveVideo", "SaveAudio": return ("Saved", file(), "")
        case "ViewImage": return ("Looked at a picture", "", "")
        case "Bash": return ("Ran", input["description"].string.isEmpty ? String(input["command"].string.split(separator: "\n").first ?? "") : input["description"].string, input["terminal"].string.isEmpty ? "" : "in a terminal")
        case "artifact":
            if !input["file_path"].string.isEmpty { return ("Showed", file(), "as an artifact") }
            return (["create", ""].contains(input["command"].string) ? "Made" : "Updated", input["title"].string.isEmpty ? input["identifier"].string : input["title"].string, "artifact")
        case "Preview": return ("Opened", input["page"].string.contains("://") ? host(input["page"].string) : file("page"), "in the Browser pane")
        case "Show":
            let kinds = ["pictures": "pictures", "products": "products", "sounds": "sounds", "quiz": "a quiz", "places": "a map", "weather": "the weather", "timer": "a timer"]
            return ("Showed", kinds[input["kind"].string] ?? "a card", "")
        case "Panes":
            let browser = input["pane"].string.replacingOccurrences(of: "#", with: "").replacingOccurrences(of: "pane/", with: "").hasPrefix("browser")
            switch input["action"].string {
            case "open_terminal": return ("Opened", input["title"].string.isEmpty ? "a terminal" : "terminal \(input["title"].string)", "")
            case "read": return ("Read", browser ? "the page in the Browser pane" : "the terminal", "")
            case "screenshot": return ("Looked at", "the page in the Browser pane", "")
            default: return ("Checked", "the open panes", "")
            }
        case "BashOutput": return ("Checked the output of", input["bash_id"].string.isEmpty ? "a command" : input["bash_id"].string, "")
        case "KillShell", "KillBash": return ("Stopped", input["shell_id"].string.isEmpty ? "a command" : input["shell_id"].string, "")
        case "TaskStop":
            let ids = input["task_ids"].array
            return ("Stopped", input["all"].bool ? "all background tasks" : ids.count > 1 ? "\(ids.count) background tasks" : input["task_id"].string.isEmpty ? ids.first?.string ?? "a background task" : input["task_id"].string, "")
        case "ChangeDirectory": return ("Moved to", input["path"].string.isEmpty ? "another folder" : input["path"].string, "")
        case "AddConnector": return ("Added connector", input["name"].string.isEmpty ? input["url"].string : input["name"].string, "")
        case "ComputerAccess": return ("Got access to", input["apps"].array.map(\.string).filter { !$0.isEmpty }.joined(separator: ", "), "")
        case "ComputerApps": return ("Looked up apps", input["query"].string, "")
        case "OpenApp": return ("Opened", input["app"].string, "")
        case "Screenshot": return ("Took a screenshot", input["display"].string, "")
        case "FullControl": return (input["action"].string == "release" ? "Handed back the mouse and keyboard" : "Took over the mouse and keyboard", "", "")
        case "ComputerAction":
            let actions = input["actions"].array
            return actions.count == 1 ? (action(actions[0]), "", "") : ("\(actions.count) actions:", actions.map(action).joined(separator: ", "), "")
        case "Browser": return browser(input)
        case "WebFetch": return ("Read", host(input["url"].string), "")
        case "WebSearch":
            guard let result else { return ("Searched the web for", input["query"].string, "") }
            let view = ChatSearchResult.parse(result)
            return ("Searched the web for", input["query"].string, view.via.map { "\(count(view.rows.count, "result")) · \($0)" } ?? (view.rows.isEmpty && result.hasPrefix("No results") ? "no results" : ""))
        case "TodoWrite":
            let todos = input["todos"].array
            return ("Updated the task list", "", "\(todos.count { $0["status"].string == "completed" }) of \(todos.count) done")
        case "AskUser", "AskUserQuestion": return ("Asked", count(input["questions"].array.count, "question"), "")
        case "Agent", "Task": return ("Delegated", input["description"].string, "")
        case "SendMessage":
            let sent = result.flatMap(receipt)
            return ("Messaged \(sent?.kind ?? recipient(input["to"].string))", "", sent?.title ?? "")
        case "ListSessions": return ("Looked up sessions", input["query"].string, "")
        case "ArtifactState": return ("Checked", "the artifact", "")
        case "Widget": return input["action"].string == "data" ? ("Updated", "a widget", "") : ("Checked", input["action"].string == "list" ? "the widgets" : "how widgets are made", "")
        case "Schedule":
            guard let verb = ["create": "Scheduled", "update": "Changed", "delete": "Deleted"][input["action"].string] else { return ("Checked", "what is scheduled", "") }
            return (verb, input["title"].string.isEmpty ? "a scheduled item" : input["title"].string, "")
        case "Time": return ("Checked", "the time", "")
        case "Usage": return ("Checked", "plan usage", "")
        case "ToolSearch": return ("Looked up tools", input["query"].string, "")
        case "Skill": return ("Used the skill", input["skill"].string, "")
        case "Decide": return ("Made a decision", "", "")
        case "ExitPlanMode": return ("Presented a plan", "", "")
        case "MemorySearch", "MemoryView": return ("Looked at memories", input["query"].string, "")
        case "MemoryUpdate": return (input["op"].string == "delete" ? "Forgot a memory" : input["op"].string == "update" ? "Updated a memory" : "Saved a memory", input["title"].string, "")
        case "ChatSearch": return ("Searched past chats", input["query"].string, "")
        case "ChatRead": return ("Read a past chat", "", "")
        default:
            if let server = connector(ofTool: name) {
                let tool = name.components(separatedBy: "__").dropFirst(2).joined(separator: " ").replacingOccurrences(of: "_", with: " ")
                return ("Used \(connector(server))", tool, "")
            }
            return ("Used \(name)", input.entries.first { !$0.1.string.isEmpty }?.1.string ?? "", "")
        }
    }

    private static func browser(_ input: JSON) -> Words {
        if !input["summary"].string.isEmpty { return (input["summary"].string, "", "") }
        switch input["action"].string {
        case "open": return ("Opened", host(input["url"].string), "")
        case "navigate": return ("Went to", host(input["url"].string), "")
        case "back": return ("Went back", "", "")
        case "read": return ("Read the page", "", "")
        case "find": return ("Looked for", input["query"].string, "")
        case "click": return ("Clicked", "on the page", "")
        case "type": return ("Typed", input["text"].string, "")
        case "key": return ("Pressed", input["keys"].array.map(\.string).joined(separator: "+"), "")
        case "scroll": return (input["dy"].double < 0 ? "Scrolled up" : "Scrolled down", "", "")
        case "select": return ("Chose", input["option"].string, "")
        case "screenshot": return ("Took a screenshot of the page", "", "")
        case "tabs": return ("Looked at its tabs", "", "")
        case "close": return ("Closed the tab", "", "")
        default: return ("Used the browser", "", "")
        }
    }

    /// Where a SendMessage result says the message went, and what happens next.
    static func receipt(_ result: String) -> (kind: String, title: String, id: String, status: String)? {
        guard let m = groups(#"^Sent to (the session|the sub-agent|your parent session) "([\s\S]*)" \((?:id|task) (\S+)\)\.\s*([\s\S]*)$"#, in: result) else { return nil }
        return (m[1] == "the session" ? "another session" : m[1] == "the sub-agent" ? "a sub-agent" : "the parent session", m[2], m[3], m[4].trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The code a command ended with, when it says one ("Exit code 1." after a blank line), or that it timed out.
    static func ending(_ result: String) -> (output: String, code: Int?, note: String?) {
        guard let cut = result.range(of: "\n\n", options: .backwards) else { return (result, nil, nil) }
        let notes = String(result[cut.upperBound...])
        let exit = groups(#"(?m)^Exit code (-?\d+)\.$"#, in: notes).flatMap { Int($0[1]) }
        guard exit != nil || notes.hasPrefix("Timed out") else { return (result, nil, nil) }
        let output = String(result[..<cut.lowerBound])
        return (output == "(no output)" ? "" : output, exit, exit == nil ? notes.components(separatedBy: "\n").first : nil)
    }

    /// Lines an Edit or Write adds and removes.
    static func changed(_ call: JSON) -> (added: Int, removed: Int) {
        func lines(_ text: String) -> [String] {
            guard !text.isEmpty else { return [] }
            var all = text.components(separatedBy: "\n")
            if all.last == "" { all.removeLast() }
            return all
        }
        let input = call["input"]
        switch call["name"].string {
        case "Write": return (lines(input["content"].string).count, 0)
        case "Edit":
            let a = lines(input["old_string"].string), b = lines(input["new_string"].string)
            var head = 0, tail = 0
            while head < a.count, head < b.count, a[head] == b[head] { head += 1 }
            while tail < a.count - head, tail < b.count - head, a[a.count - 1 - tail] == b[b.count - 1 - tail] { tail += 1 }
            return (b.count - head - tail, a.count - head - tail)
        default: return (0, 0)
        }
    }

    static func icon(_ name: String) -> String {
        switch name {
        case "Read", "WebFetch": name == "Read" ? "doc.text" : "globe"
        case "ViewedImage", "ViewImage": "photo"
        case "ListedFolder", "ChangeDirectory": "folder"
        case "Edit", "MultiEdit", "NotebookEdit": "square.and.pencil"
        case "Write": "doc.badge.plus"
        case "Bash", "BashOutput", "KillShell", "KillBash", "Panes": "terminal"
        case "TaskStop": "stop.circle"
        case "Grep", "Glob": "magnifyingglass"
        case "WebSearch", "Browser", "Preview": "globe"
        case "Show", "artifact": "rectangle.on.rectangle"
        case "Schedule", "Time": "clock"
        case "Agent", "Task": "person.2"
        case "TodoWrite": "checklist"
        case "AskUser", "AskUserQuestion": "questionmark.bubble"
        case "ExitPlanMode": "list.bullet.clipboard"
        case "SaveImage", "SaveVideo", "SaveAudio": "square.and.arrow.down"
        case "AddConnector": "powerplug"
        case "SendMessage": "paperplane"
        case "ListSessions": "list.bullet"
        case "OpenApp", "ComputerApps", "ComputerAccess": "macwindow"
        case "ComputerAction", "FullControl": "cursorarrow.click.2"
        case "Screenshot": "camera.viewfinder"
        case "MemorySearch", "MemoryView", "MemoryUpdate": "brain"
        case "ChatSearch", "ChatRead": "clock.arrow.circlepath"
        case "Usage": "gauge.with.dots.needle.33percent"
        case "Skill": "book"
        case "ToolSearch": "wrench.and.screwdriver"
        case "Decide": "arrow.triangle.branch"
        default: name.hasPrefix("mcp__") ? "puzzlepiece.extension" : "wrench.and.screwdriver"
        }
    }
}

/// What a silent run is waiting for: the text changes the longer it takes.
enum RunPhase {
    private static let texts: [String: [(after: Double, text: String)]] = [
        "retrying": [(0, "Waiting to reconnect")],
        "thinking": [(0, "Thinking"), (120, "Still thinking, a high effort setting can take a few minutes"), (600, "Still thinking, this is taking much longer than usual")],
        "quiet": [(0, "No output for a minute, it may be writing a long call"), (120, "Still no output, the model may have stalled. Stop ends the turn"), (600, "No output for ten minutes, the model has probably stalled")],
        "loading": [(0, "Loading the model"), (20, "Still loading the model, a large one takes a while"), (60, "Still loading, this is taking longer than usual")],
        "reading": [(0, "Reading the conversation"), (20, "Still reading, a long conversation takes a while"), (60, "Still reading, this is taking longer than usual")],
        "waking": [(0, "Waking your codespace"), (30, "Still waking it, a codespace can take a minute"), (90, "Still waking it, this is taking longer than usual")],
    ]
    static func text(_ phase: String, seconds: Double) -> String? { texts[phase]?.last { $0.after <= seconds }?.text }

    static func tokens(_ n: Double) -> String {
        func short(_ value: Double, _ unit: String) -> String { let v = (value * 10).rounded() / 10; return (v == v.rounded() ? String(Int(v)) : String(v)) + unit }
        return n >= 1_000_000 ? short(n / 1_000_000, "M") : n >= 1000 ? short(n / 1000, "k") : String(Int(n.rounded()))
    }
}
