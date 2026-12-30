import SwiftUI

/// A run of work in a reply, folded the way the desktop folds it: one quiet line, what it did ("Read 4 files, ran 2
/// commands") or what it is doing now, that opens into its steps, each of which opens into its command, diff or output.
struct WorkRunView: View {
    let store: AppStore
    let steps: [WorkStep]
    /// The newest part of a reply that is still being written.
    let live: Bool
    /// Whether this line says that work goes on: only the lowest such line on the page does.
    var telling = true
    /// When the turn began: the line counts the whole turn, not the step it is in.
    var since: Date?
    var output: [String: String] = [:]
    var onViewEdit: ((ToolStep) -> Void)?
    @State private var open = Theme.expandedForDemo || Launch.value("--expand-runs") != nil
    @Environment(\.transcriptDetail) private var detail

    private var code: Bool { store.head.session["mode"].string == "code" }
    private var root: String { store.head.session["root"].string }
    /// A chat doesn't show the end-of-turn check that sent the model on (Code does): the reply reads as one.
    private var shown: [WorkStep] { code ? steps : steps.filter { $0.notice?["kind"].string != "continued" } }
    /// In Code a plan, a sub-agent, memory and a command left running in the background keep rows of their own.
    private var kept: [WorkStep] {
        guard code else { return [] }
        return shown.filter { step in
            if case .thinking = step { return detail != .normal }
            guard let tool = step.tool else { return false }
            return ["ExitPlanMode", "Agent", "Task"].contains(tool.name) || ToolWords.memoryTools.contains(tool.name) || (tool.name == "Bash" && tool.call["input"]["run_in_background"].bool)
        }
    }

    var body: some View {
        let shown = shown, kept = kept, own = Set(kept.map(\.id))
        let folded = shown.filter { !own.contains($0.id) }
        VStack(alignment: .leading, spacing: 10) {
            if detail == .verbose { list(shown) }
            else if !folded.isEmpty {
                if folded.count == 1, case .thinking(_, let text) = folded[0] { ThinkingView(text: text, active: live && telling, since: since) }
                else if folded.count == 1, case .notice(_, let notice, let report) = folded[0] { NoticeLine(store: store, notice: notice, report: report) }
                else if folded.count == 1, case .error(_, let error) = folded[0] { PastErrorRow(error: error) }
                else if let memory = onlyMemory(folded), !live { MemoryStepView(store: store, steps: memory) }
                else {
                    line(folded)
                    if open { list(folded).transition(.opacity) }
                }
            }
            if detail != .verbose, !kept.isEmpty { list(kept) }
        }
        .onAppear { if detail == .verbose { open = true } }
    }

    // MARK: the line

    private func line(_ steps: [WorkStep]) -> some View {
        let tools = steps.compactMap(\.tool)
        let working = live && telling
        return Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
            HStack(spacing: 8) {
                if working { Working(size: 5).padding(.vertical, -6) }
                Text(working ? running(steps) : finished(steps, tools)).font(.subheadline).lineLimit(1)
                if working { ElapsedText(since: since) }
                else if code { changes(tools) }
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Theme.inkMuted)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }.buttonStyle(.plain).padding(.vertical, -6).accessibilityHint(open ? "Hides the steps" : "Shows the steps")
    }

    private func finished(_ steps: [WorkStep], _ tools: [ToolStep]) -> String {
        let phrases = ToolWords.phrases(tools.map(\.shownCall), root: root) + ToolWords.noticePhrases(steps.compactMap(\.notice))
        let failed = tools.count(where: \.failed)
        // What the only step was for says more than "Ran a command"; a changed file is named instead.
        if tools.count == 1, failed == 0, steps.allSatisfy({ if case .thinking = $0 { true } else { $0.tool != nil } }), !["Edit", "MultiEdit", "Write"].contains(tools[0].name), let purpose = StepLine.of(tools[0].call) { return purpose }
        let line = ToolWords.sentence(phrases)
        let errors = steps.count { if case .error = $0 { true } else { false } }
        let broke = errors == 0 ? "" : errors == 1 ? "an error occurred" : "\(errors) errors occurred"
        if line.isEmpty, errors > 0 { return ToolWords.capitalized(broke) }
        if errors > 0 { return line + (code && failed > 0 ? " (\(failed) failed)" : "") + ", " + broke }
        if code { return (line.isEmpty ? "Thought it over" : line) + (failed > 0 ? " (\(failed) failed)" : "") }
        // One thing that failed on the way to a good answer is no news in a chat.
        return (line.isEmpty ? "Thought" : line) + (failed > 0 && failed == tools.count ? " · failed" : "")
    }

    /// The step still running, else the latest one.
    private func running(_ steps: [WorkStep]) -> String {
        let step = steps.last { $0.tool.map { !$0.finished } ?? false } ?? steps.last
        switch step {
        case .tool(_, let tool):
            let pending = store.transcript.pending
            return ToolWords.running(tool.call, root: root, asking: pending["kind"].string == "permission" && pending["payload"]["callId"].string == tool.id)
        case .thinking(_, let text): return code ? "Thinking" : ThinkingView.lastLine(text)
        case .notice(_, let notice, _):
            switch notice["kind"].string {
            case "continued": return "Not finished yet, carrying on"
            case "terminal": return "Reading the terminal"
            case "agent": return "A background agent finished"
            default: return "Reading a message from \(ToolWords.sender(notice["from"]["relation"].string))"
            }
        // The next thing is thought about.
        case .error: return "Thinking"
        case nil: return "Working"
        }
    }

    @ViewBuilder private func changes(_ tools: [ToolStep]) -> some View {
        let sum = tools.filter { !$0.failed }.map { ToolWords.changed($0.call) }.reduce((added: 0, removed: 0)) { ($0.added + $1.added, $0.removed + $1.removed) }
        if sum.added > 0 || sum.removed > 0 {
            HStack(spacing: 5) {
                if sum.added > 0 { Text("+\(sum.added)").foregroundStyle(Theme.success) }
                if sum.removed > 0 { Text("−\(sum.removed)").foregroundStyle(Theme.danger) }
            }.font(.footnote.monospacedDigit()).accessibilityLabel("\(sum.added) lines added, \(sum.removed) removed")
        }
    }

    // MARK: the steps

    private func onlyMemory(_ steps: [WorkStep]) -> [ToolStep]? {
        let tools = steps.compactMap(\.tool)
        guard tools.count == steps.count, let first = tools.first, ToolWords.memoryTools.contains(first.name) else { return nil }
        let look = { (step: ToolStep) in ["MemorySearch", "MemoryView"].contains(step.name) }
        return tools.count == 1 || tools.allSatisfy(look) ? tools : nil
    }

    private func list(_ steps: [WorkStep]) -> some View {
        let purposes = StepLine.rows(steps.compactMap { $0.tool?.call })
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(steps) { step in
                Group {
                    switch step {
                    case .tool(_, let tool):
                        if ToolWords.memoryTools.contains(tool.name), tool.finished { MemoryStepView(store: store, steps: [tool]) }
                        else { ToolStepRow(step: tool, purpose: purposes[tool.id], root: root, running: live && !tool.finished, output: output[tool.id] ?? "", startsOpen: detail == .verbose, onViewEdit: onViewEdit) }
                    case .thinking(_, let text): ThinkingView(text: text, startsOpen: detail != .normal)
                    case .notice(_, let notice, let report): NoticeLine(store: store, notice: notice, report: report)
                    case .error(_, let error): PastErrorRow(error: error)
                    }
                }.padding(.leading, 12)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // A plain list under its line, close together: a frame and two lines for each step took half the screen.
        .overlay(alignment: .leading) { Capsule().fill(Theme.hairline).frame(width: 1.5).padding(.vertical, 6) }
    }
}

/// "12s", "3m 4s", counting.
struct ElapsedText: View {
    let since: Date?
    var body: some View {
        if let since {
            TimelineView(.periodic(from: since, by: 1)) { context in
                Text(ChatText.elapsed(context.date.timeIntervalSince(since) * 1000)).font(.footnote.monospacedDigit()).foregroundStyle(Theme.inkMuted)
            }
        }
    }
}

/// Memory and past chats a reply looked at or changed: one line that opens to the memories or chats themselves.
struct MemoryStepView: View {
    let store: AppStore
    let steps: [ToolStep]
    @State private var open = false

    struct Hit: Equatable { let id: String; let title: String; let detail: String; var chat = false }

    /// The memories or chats a result names (packages/protocol/src/memory.ts writes these lines).
    static func hits(_ step: ToolStep) -> [Hit] {
        guard step.result?["isError"].bool == false || step.result?["isError"] == .null else { return [] }
        let lines = step.resultText.components(separatedBy: "\n")
        func below(_ index: Int) -> String { index + 1 < lines.count && lines[index + 1].hasPrefix("  ") ? lines[index + 1].trimmingCharacters(in: .whitespaces) : "" }
        switch step.name {
        case "MemorySearch", "MemoryView":
            return lines.enumerated().compactMap { index, line in
                guard line.hasPrefix("- id: ") else { return nil }
                let parts = line.dropFirst(6).components(separatedBy: " | ")
                return parts.count >= 3 ? Hit(id: parts[0], title: parts[2...].joined(separator: " | "), detail: below(index)) : nil
            }
        case "ChatSearch":
            return lines.enumerated().compactMap { index, line in
                guard line.hasPrefix("- session: ") else { return nil }
                let parts = line.dropFirst(11).components(separatedBy: " | ")
                return parts.count >= 5 ? Hit(id: parts[0], title: parts[4...].joined(separator: " | "), detail: below(index), chat: true) : nil
            }
        case "MemoryUpdate":
            guard let m = step.resultText.firstMatch(of: #/the memory "(.*)" \(id: (\S+)\)/#) else { return [] }
            return [Hit(id: String(m.2), title: String(m.1), detail: "")]
        case "ChatRead":
            guard let m = step.resultText.firstMatch(of: #/^Chat "(.*)" \(session: (\S+), /#) else { return [] }
            return [Hit(id: String(m.2), title: String(m.1), detail: "Open this chat", chat: true)]
        default: return []
        }
    }

    private var hits: [Hit] {
        var seen = Set<String>()
        return steps.flatMap(Self.hits).filter { seen.insert($0.id).inserted }
    }
    private var failed: Bool { steps.allSatisfy(\.failed) }
    private var nothing: String {
        guard let first = steps.first else { return "" }
        switch first.name {
        case "MemorySearch", "MemoryView": return failed ? "It couldn't look at memory." : "No memories matched."
        case "ChatSearch": return "No past chats matched."
        default: return first.resultText
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: ToolWords.icon(steps.first?.name ?? "")).font(.system(size: 13)).frame(width: 18)
                    Text(ToolWords.sentence(ToolWords.phrases(steps.map(\.call)))).font(.subheadline)
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                    Spacer(minLength: 0)
                }.foregroundStyle(Theme.inkMuted).padding(.vertical, 5).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint(open ? "Hides the details" : "Shows the details")
            if open {
                VStack(alignment: .leading, spacing: 0) {
                    let hits = hits
                    if hits.isEmpty { Text(nothing).font(.subheadline).foregroundStyle(failed ? Theme.danger : Theme.inkMuted).padding(.vertical, 6) }
                    ForEach(hits, id: \.id) { hit in
                        if hit.chat { Button { Task { await ChatNav.open(store, hit.id) } } label: { row(hit, arrow: true) }.buttonStyle(.plain) } else { row(hit, arrow: false) }
                    }
                }.padding(.leading, 26)
            }
        }
    }

    private func row(_ hit: Hit, arrow: Bool) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(hit.title).font(.subheadline).foregroundStyle(Theme.ink).lineLimit(2)
                if !hit.detail.isEmpty { Text(hit.detail).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(2) }
            }.multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if arrow { Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Theme.inkMuted) }
        }.padding(.vertical, 7).contentShape(Rectangle())
    }
}

/// An error the conversation went on from: one quiet line that opens to its message.
struct PastErrorRow: View {
    let error: JSON
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.circle").font(.system(size: 13)).frame(width: 18)
                    Text("An error occurred").font(.subheadline)
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                    Spacer(minLength: 0)
                }.foregroundStyle(Theme.inkMuted).padding(.vertical, 5).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint(open ? "Hides the message" : "Shows the message")
            if open { ChatMessageError(error: error).transition(.opacity) }
        }
    }
}

struct ToolStepRow: View {
    let step: ToolStep
    /// What the model says the step is for.
    var purpose: String?
    var root = ""
    let running: Bool
    var output = ""
    var startsOpen = false
    var onViewEdit: ((ToolStep) -> Void)?
    @State private var toggled: Bool?
    private var open: Bool { toggled ?? (startsOpen || Theme.expandedForDemo) }
    private var info: ToolInfo { ToolInfo(purpose == nil ? step.shownCall : StepLine.bare(step.shownCall), result: step.finished && !step.failed ? step.resultText : nil, root: root) }
    /// Auto mode didn't let it run, and says why.
    private var held: String? { step.failed ? ToolWords.autoBlockReason(step.resultText) : nil }
    /// How a command that didn't end well ended.
    private var outcome: String? {
        guard step.failed else { return nil }
        if held != nil { return "Blocked" }
        guard step.name == "Bash" else { return "Failed" }
        let end = ToolWords.ending(step.resultText)
        return end.note ?? end.code.map { "Exit code \($0)" } ?? "Failed"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy(duration: 0.25)) { toggled = !open } } label: {
                HStack(spacing: 10) {
                    Group {
                        if running { ProgressView().controlSize(.mini) }
                        else { Image(systemName: step.failed ? "exclamationmark.triangle" : info.icon).font(.system(size: 13)) }
                    }
                    .frame(width: 18)
                    .foregroundStyle(step.failed ? Theme.danger : Theme.inkMuted)
                    if let purpose {
                        Text(purpose).font(.subheadline).foregroundStyle(Theme.inkSecondary).lineLimit(1)
                    } else {
                        Text(info.verb).font(.subheadline).foregroundStyle(Theme.inkSecondary)
                        if !info.target.isEmpty { Text(info.target).font(.subheadline).foregroundStyle(Theme.inkMuted).lineLimit(1).truncationMode(.middle) }
                    }
                    Spacer(minLength: 0)
                    if let outcome { Text(outcome).font(.caption.weight(.semibold)).foregroundStyle(Theme.danger).lineLimit(1) }
                    else if !info.meta.isEmpty { Text(info.meta).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) }
                }
                .padding(.vertical, 5)
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
                .accessibilityLabel("\(purpose.map { "\($0). " } ?? "")\(info.verb) \(info.target)\(step.failed ? ", failed" : running ? ", running" : "")")
                .accessibilityHint(open ? "Hides the details" : "Shows the details")
            if !open, let held { Text(held).font(.footnote).foregroundStyle(Theme.warning).lineLimit(3).fixedSize(horizontal: false, vertical: true).padding(.leading, 28).padding(.bottom, 4) }
            if open, purpose != nil, !info.target.isEmpty, step.name != "Bash" { Text("\(info.verb) \(info.target)").font(.footnote).foregroundStyle(Theme.inkMuted).fixedSize(horizontal: false, vertical: true).padding(.leading, 28) }
            if open { ToolDetail(step: step, output: output, onViewEdit: onViewEdit).transition(.opacity.combined(with: .move(edge: .top))) }
            else if running, !output.isEmpty { ToolDetail.mono(String(output.suffix(600)), muted: true).padding(.leading, 28) }
        }
    }
}

private struct ToolDetail: View {
    let step: ToolStep
    let output: String
    var onViewEdit: ((ToolStep) -> Void)?
    private var input: JSON { StepLine.bare(step.call)["input"] }
    private var name: String { step.name }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch name {
            case "Bash":
                Self.mono("$ " + input["command"].string)
            case "Edit", "MultiEdit":
                DiffLines(old: input["old_string"].string, new: input["new_string"].string)
                if step.finished, !step.failed, name == "Edit", let onViewEdit {
                    Button("See the whole file") { onViewEdit(step) }.font(.subheadline.weight(.medium)).tint(Theme.clay)
                }
            case "Write":
                Self.mono(String(input["content"].string.prefix(1500)) + (input["content"].string.count > 1500 ? "\n…" : ""))
            case "WebSearch":
                SearchResultRows(text: step.resultText)
            case "Read", "Grep", "Glob", "WebFetch", "TodoWrite", "Agent", "Task", "ViewImage": EmptyView()
            default:
                if input != .null, input != .object([:]) { Self.mono(input.pretty) }
            }
            let text = step.resultText.isEmpty ? output : name == "Bash" ? ToolWords.ending(step.resultText).output : step.resultText
            if !text.isEmpty, name != "Write", name != "Edit", name != "MultiEdit", name != "TodoWrite", name != "WebSearch" {
                Self.mono(String(text.prefix(2400)) + (text.count > 2400 ? "\n…" : ""), muted: true)
            }
            if !step.resultImages.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) { ForEach(Array(step.resultImages.enumerated()), id: \.offset) { _, image in BlobImage(blob: image["blob"].string, mime: image["mime"].string, maxHeight: 140, corner: 10) } }
                }
            }
        }
        .padding(.leading, 28).padding(.bottom, 6)
    }

    static func mono(_ text: String, muted: Bool = false) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Text(text).font(.system(size: 12.5, design: .monospaced)).lineSpacing(2).foregroundStyle(muted ? Theme.inkSecondary : Theme.ink).fixedSize(horizontal: true, vertical: false).textSelection(.enabled).padding(12)
                .environment(\.layoutDirection, .leftToRight)
        }
        .background(Theme.fill.opacity(0.7), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

/// A web search's results as rows that open the page: title, where it is and what it says.
struct SearchResultRows: View {
    let text: String
    var body: some View {
        let view = ChatSearchResult.parse(text)
        VStack(alignment: .leading, spacing: 10) {
            if let note = view.note { Text(note).font(.footnote).foregroundStyle(Theme.inkMuted) }
            ForEach(Array(view.rows.enumerated()), id: \.offset) { _, row in
                Link(destination: row.link) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.title).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink).multilineTextAlignment(.leading).lineLimit(2)
                        Text([row.host, row.published].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(Theme.clay).lineLimit(1)
                        if !row.snippet.isEmpty { Text(row.snippet).font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(3).multilineTextAlignment(.leading) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if view.rows.isEmpty, !text.isEmpty { ToolDetail.mono(String(text.prefix(1200)), muted: true) }
            if let via = view.via { Text("Results from \(via)\(view.cached ? " (saved)" : "")").font(.caption).foregroundStyle(Theme.inkMuted) }
        }
    }
}

enum ChatSearchResult {
    struct Row { let title: String; let url: String; let host: String; let snippet: String; let published: String
        var link: URL { URL(string: url) ?? URL(string: "https://")! }
    }
    struct Parsed { var rows: [Row] = []; var via: String?; var cached = false; var note: String? }

    /// Reads a WebSearch result back into rows: a numbered list with a `(via Engine · 8 results)` footer.
    static func parse(_ text: String) -> Parsed {
        var view = Parsed()
        var notes: [String] = []
        for block in text.components(separatedBy: "\n\n").map({ $0.trimmingCharacters(in: .newlines) }) where !block.isEmpty {
            if block.hasPrefix("(via "), block.hasSuffix(")") {
                let inner = block.dropFirst(5).dropLast()
                view.via = inner.components(separatedBy: " · ").first
                view.cached = inner.contains("cached")
                continue
            }
            let lines = block.components(separatedBy: "\n")
            if let first = lines.first, let dot = first.range(of: #"^\d+\. "#, options: .regularExpression), lines.count > 1,
               let url = lines[1].trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init), url.hasPrefix("http://") || url.hasPrefix("https://") {
                let rest = lines.dropFirst(2).map { $0.trimmingCharacters(in: .whitespaces) }
                let meta = { (line: String) in line.hasPrefix("Published: ") || line.hasPrefix("Source: ") || line.hasPrefix("Page: ") }
                let host = URL(string: url)?.host?.replacingOccurrences(of: "www.", with: "") ?? url
                view.rows.append(Row(title: String(first[dot.upperBound...]), url: url, host: host, snippet: rest.filter { !meta($0) }.joined(separator: " "), published: rest.first { meta($0) && !$0.hasPrefix("Page: ") }.map { $0.replacingOccurrences(of: "Published: ", with: "").replacingOccurrences(of: "Source: ", with: "") } ?? ""))
            } else if !block.hasPrefix("No results") { notes.append(block) }
        }
        view.note = view.rows.isEmpty ? nil : (notes.isEmpty ? nil : notes.joined(separator: " "))
        return view
    }
}

/// An edit as removed and added lines.
struct DiffLines: View {
    let old: String
    let new: String
    var body: some View {
        let removed = old.isEmpty ? [] : old.components(separatedBy: "\n")
        let added = new.isEmpty ? [] : new.components(separatedBy: "\n")
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(removed.prefix(14).enumerated()), id: \.offset) { _, line in row("−", line, Theme.removed, Theme.danger) }
            ForEach(Array(added.prefix(14).enumerated()), id: \.offset) { _, line in row("+", line, Theme.added, Theme.success) }
            if removed.count > 14 || added.count > 14 { Text("…").font(.mono(.caption)).foregroundStyle(Theme.inkMuted).padding(.horizontal, 12).padding(.vertical, 4) }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .accessibilityElement(children: .combine)
    }
    private func row(_ sign: String, _ line: String, _ background: Color, _ tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(sign).foregroundStyle(tint)
            Text(line.isEmpty ? " " : line)
        }
        .font(.system(size: 12.5, design: .monospaced)).padding(.horizontal, 12).padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading).background(background)
    }
}

/// The model's thinking: a muted line that opens into what it wrote.
struct ThinkingView: View {
    let text: String
    /// Still being written: the newest line shows as the summary.
    var active = false
    var since: Date?
    var startsOpen = false
    @State private var toggled: Bool?
    private var open: Bool { toggled ?? (startsOpen || Theme.expandedForDemo) }

    static func lastLine(_ text: String) -> String {
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").last.map(String.init) ?? ""
        let plain = line.replacingOccurrences(of: "**", with: "").trimmingCharacters(in: CharacterSet(charactersIn: " #>*-"))
        return plain.isEmpty ? "Thinking" : plain
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.snappy(duration: 0.25)) { toggled = !open } } label: {
                HStack(spacing: 8) {
                    if active { Working(size: 5).padding(.vertical, -6) }
                    Text(active ? Self.lastLine(text) : "Thought process").font(.subheadline).lineLimit(1)
                    if active { ElapsedText(since: since) }
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                }.foregroundStyle(Theme.inkMuted).padding(.vertical, 6).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityHint(open ? "Hides the thinking" : "Shows the thinking")
            if open {
                Text(MarkdownInline.attributed(text)).font(.reading(.subheadline)).foregroundStyle(Theme.inkSecondary).lineSpacing(4).textSelection(.enabled)
                    .padding(.leading, 14)
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.hairline).frame(width: 1) }
            }
        }
    }
}

/// A line among the steps: another agent's word, a background agent or a terminal's command that ended, or a check that
/// sent the model back to work.
struct NoticeLine: View {
    let store: AppStore
    let notice: JSON
    var report = ""
    @State private var open = false

    private var kind: String { notice["kind"].string }
    /// A message opens to what it says, a check to what it found.
    private var opens: Bool { kind == "message" || (kind == "continued" && (!notice["reason"].string.isEmpty || !report.isEmpty)) }

    static func line(_ notice: JSON) -> String {
        switch notice["kind"].string {
        case "agent": return "Background agent \(["done": "finished", "failed": "failed"][notice["status"].string] ?? "stopped") · \(notice["title"].string)"
        case "terminal":
            let news = ["finished": "finished", "password": "asks for a password", "closed": "was closed"][notice["state"].string] ?? "is still running"
            return "\(notice["title"].string) \(news) · \(notice["command"].string)"
        case "continued": return notice["goal"].bool ? "Goal not reached yet, carried on" : "Not finished yet, carried on"
        default: return "Received a message from \(ToolWords.sender(notice["from"]["relation"].string))"
        }
    }
    private var symbol: String {
        switch kind {
        case "agent": notice["status"].string == "failed" ? "exclamationmark.triangle" : "person.2"
        case "terminal": "terminal"
        case "continued": "arrow.clockwise"
        default: "bubble.left"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
                    HStack(spacing: 8) {
                        Image(systemName: symbol).font(.system(size: 12)).frame(width: 18)
                        Text(Self.line(notice)).font(.footnote).lineLimit(2).multilineTextAlignment(.leading)
                        if opens { Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0)) }
                    }.foregroundStyle(Theme.inkMuted).padding(.vertical, 5).contentShape(Rectangle())
                }.buttonStyle(.plain).disabled(!opens)
                Spacer(minLength: 0)
                if kind == "agent" { link("View") { CodePanel.tasks.present(store: store) } }
                if kind == "terminal", notice["state"].string != "closed" { link("Show") { CodePanel.terminal.present(store: store) } }
            }
            if open {
                VStack(alignment: .leading, spacing: 8) {
                    if kind == "continued" {
                        Text(notice["reason"].string).font(.footnote).foregroundStyle(Theme.inkSecondary)
                        if !report.isEmpty {
                            Text("The reply it replaced").font(.caption).foregroundStyle(Theme.inkMuted)
                            MarkdownView(text: report)
                        }
                    } else {
                        let from = notice["from"]
                        HStack(spacing: 6) {
                            Text("From \(from["title"].string.isEmpty ? "Untitled" : from["title"].string)").font(.footnote).foregroundStyle(Theme.inkSecondary).lineLimit(1)
                            if from["relation"].string == "sub-agent" { link("View") { CodePanel.tasks.present(store: store) } }
                            else { link("Open session") { Task { await ChatNav.open(store, from["sessionId"].string) } } }
                        }
                        Text(notice["text"].string).font(.subheadline).foregroundStyle(Theme.ink).textSelection(.enabled)
                    }
                }.padding(.leading, 26).padding(.bottom, 4)
            }
        }
    }

    private func link(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).font(.footnote.weight(.medium)).tint(Theme.clay).buttonStyle(.borderless)
    }
}

/// A reminder the person asked for, come due.
struct ReminderLine: View {
    let notice: JSON
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "bell").font(.system(size: 14)).foregroundStyle(Theme.inkSecondary).accessibilityLabel("Reminder")
            VStack(alignment: .leading, spacing: 2) {
                Text(notice["title"].string).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                if !notice["text"].string.isEmpty { Text(notice["text"].string).font(.subheadline).foregroundStyle(Theme.inkSecondary) }
            }
            Spacer(minLength: 0)
        }.padding(14).overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }
}

/// The task list: one line above the message box that opens into the list.
struct TodosCard: View {
    let todos: [JSON]
    @State private var open = false
    private var done: Int { todos.filter { $0["status"].string == "completed" }.count }
    private var current: JSON? { todos.first { $0["status"].string == "in_progress" } ?? todos.first { $0["status"].string != "completed" } }
    private var title: String {
        if done == todos.count { return "All tasks done" }
        guard let current else { return "Tasks" }
        let active = current["activeForm"].string
        return active.isEmpty ? current["content"].string : active
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy(duration: 0.28)) { open.toggle() } } label: {
                HStack(spacing: 12) {
                    ZStack {
                        Circle().stroke(Theme.fillStrong, lineWidth: 2.5)
                        Circle().trim(from: 0, to: todos.isEmpty ? 0 : Double(done) / Double(todos.count)).stroke(Theme.clay, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
                    }.frame(width: 20, height: 20)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(title).font(.subheadline.weight(.medium)).lineLimit(1)
                        Text("\(done) of \(todos.count) done").font(.caption).foregroundStyle(Theme.inkMuted)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.up").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.inkMuted).rotationEffect(.degrees(open ? 180 : 0))
                }
                .padding(.horizontal, 16).padding(.vertical, 12).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("Tasks: \(done) of \(todos.count) done").accessibilityHint(open ? "Hides the list" : "Shows the list")
            if open {
                Divider().overlay(Theme.hairline)
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(todos.enumerated()), id: \.offset) { _, todo in
                        let status = todo["status"].string
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: status == "completed" ? "checkmark.circle.fill" : status == "in_progress" ? "circle.dotted" : "circle")
                                .foregroundStyle(status == "completed" ? Theme.clay : Theme.inkMuted).font(.system(size: 15))
                            Text(todo["content"].string).font(.subheadline).foregroundStyle(status == "completed" ? Theme.inkMuted : Theme.ink).strikethrough(status == "completed", color: Theme.inkMuted)
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 22, style: .continuous))
    }
}
