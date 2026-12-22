import SwiftUI

// MARK: - A PDF's pages (`workspaces.pdfPages`), ten at a time, as pictures

struct CodePdfPages: Equatable, Sendable {
    static let step = 10
    /// The next pages to ask for once `shown` of `total` are there, as the server writes ranges ("11-20"); nil when none are left.
    static func next(shown: Int, total: Int) -> ClosedRange<Int>? {
        guard shown < total else { return nil }
        return (shown + 1)...min(total, shown + step)
    }
    static func label(_ range: ClosedRange<Int>, of total: Int) -> String {
        range.count == 1 ? "Show page \(range.lowerBound) of \(total)" : "Show pages \(range.lowerBound)\u{2013}\(range.upperBound) of \(total)"
    }
}

struct CodePdfView: View {
    struct Page: Identifiable { let number: Int; let image: UIImage; var id: Int { number } }
    let store: AppStore
    let workspace: CodeWorkspace
    let path: String
    let total: Int
    @State var pages: [Page]
    @State private var loading = false
    @State private var problem: String?

    /// Nil when the server can't show PDFs (an older one).
    static func load(_ store: AppStore, workspace: CodeWorkspace, path: String, range: ClosedRange<Int>) async throws -> (total: Int, pages: [Page])? {
        do {
            let answer = try await store.rpc.call("workspaces.pdfPages", ["workspaceId": .string(workspace.id), "path": .string(path), "pages": .string("\(range.lowerBound)-\(range.upperBound)")])
            let pages = answer["pages"].array.compactMap { page in Data(base64Encoded: page["dataBase64"].string).flatMap(UIImage.init(data:)).map { Page(number: page["number"].int, image: $0) } }
            return pages.isEmpty ? nil : (answer["total"].int, pages)
        } catch {
            if ChatError.isUnsupported(error) { return nil }
            throw error
        }
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 14) {
                ForEach(pages) { page in
                    Image(uiImage: page.image).resizable().scaledToFit()
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
                        .accessibilityLabel("\(CodePath.name(path)), page \(page.number) of \(total)")
                }
                if let problem { Text(problem).font(.footnote).foregroundStyle(Theme.danger).multilineTextAlignment(.center) }
                if let range = CodePdfPages.next(shown: pages.last?.number ?? 0, total: total) {
                    Button(loading ? "Loading…" : CodePdfPages.label(range, of: total)) { more(range) }.buttonStyle(QuietButtonStyle()).disabled(loading)
                }
            }
            .padding(16).frame(maxWidth: 820).frame(maxWidth: .infinity)
        }
    }

    private func more(_ range: ClosedRange<Int>) {
        loading = true; problem = nil
        Task {
            defer { loading = false }
            do {
                guard let next = try await Self.load(store, workspace: workspace, path: path, range: range) else { problem = "These pages could not be shown."; return }
                pages += next.pages
            } catch is CancellationError {} catch { problem = CodeFailure.words(error) }
        }
    }
}
