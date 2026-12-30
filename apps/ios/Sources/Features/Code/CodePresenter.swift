import SwiftUI
import UIKit

// MARK: - Showing panels from a menu
//
// A conversation's "…" menu is a SwiftUI `Menu`, and what is inside a menu can't hold sheets: it is gone the moment an
// item is chosen. So the Code entries show their panels the way UIKit does: a hosting controller presented from the
// topmost screen, as a sheet. The same way shows the SSH questions that come up while a folder is being added.

/// Wraps what is shown so it follows the app's appearance and tint like the rest of the app.
struct CodeHosted<Content: View>: View {
    @AppStorage("appearance") private var appearance = "system"
    @ViewBuilder var content: Content
    var body: some View {
        content
            .tint(Theme.clay)
            .preferredColorScheme(appearance == "dark" ? .dark : appearance == "light" ? .light : nil)
    }
}

enum CodeRoom {
    /// Most of the window, with enough of the page around it to see that this lies over it, and to tap there.
    static func size(in window: CGSize) -> CGSize { CGSize(width: (window.width * 0.92).rounded(), height: window.height - 64) }
}

/// A window that stays as big as the app's window lets it while that one is turned or resized.
private final class RoomyHost<Content: View>: UIHostingController<Content> {
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard let window = view.window else { return }
        let size = CodeRoom.size(in: window.bounds.size)
        if preferredContentSize != size { preferredContentSize = size }
    }
}

@MainActor enum CodePresenter {
    /// Shows `content` as a sheet over whatever is on screen. Returns the controller, to dismiss it from outside.
    /// `roomy`: on an iPad it takes most of the window, for what is wide itself (code, a diff, a terminal).
    @discardableResult
    static func present<Content: View>(_ content: Content, detents: [UISheetPresentationController.Detent] = [.large()], modal: Bool = false, roomy: Bool = false, tall: Bool = false, retries: Int = 6) -> UIViewController? {
        guard let top = topController() else { return nil }
        if top.isBeingPresented || top.isBeingDismissed {
            // Another sheet is still coming or going: try again in a moment.
            if retries > 0 { Task { try? await Task.sleep(for: .milliseconds(250)); present(content, detents: detents, modal: modal, roomy: roomy, tall: tall, retries: retries - 1) } }
            return nil
        }
        // The window decides, not the sheet on top of it: that one counts as narrow on an iPad, too.
        let wide = top.viewIfLoaded?.window?.rootViewController?.traitCollection.horizontalSizeClass == .regular
        let root = CodeHosted { content }.environment(\.wideWindow, wide)
        let host = controller(root, roomy: wide && roomy)
        // A form sheet unless there is a lot to read (`tall`): in the page's size, a few rows leave most of the window empty. It is
        // also the only one that takes a size of its own (`roomy`).
        host.modalPresentationStyle = wide && (roomy || !tall) ? .formSheet : .pageSheet
        if wide, roomy, let window = top.viewIfLoaded?.window { host.preferredContentSize = CodeRoom.size(in: window.bounds.size) }
        host.isModalInPresentation = modal
        if let sheet = host.sheetPresentationController {
            // Half a screen high is a phone's sheet: on an iPad it would hang on the bottom edge.
            sheet.detents = wide ? [.large()] : detents
            sheet.prefersGrabberVisible = !modal && !wide
            sheet.preferredCornerRadius = 28
        }
        top.present(host, animated: true)
        return host
    }

    private static func controller<Root: View>(_ root: Root, roomy: Bool) -> UIHostingController<Root> {
        guard roomy else { return UIHostingController(rootView: root) }
        let host = RoomyHost(rootView: root)
        // Its size is the window's business, not the content's.
        host.sizingOptions = []
        return host
    }

    static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        var top = window?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }
}

/// A confirmation that shows inside a sheet: toasts of the app sit behind sheets, so the Code screens show their own.
struct CodeToastModifier: ViewModifier {
    let store: AppStore
    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let toast = store.toast {
                    Text(toast).font(.subheadline.weight(.medium)).padding(.horizontal, 16).padding(.vertical, 10)
                        .glassEffect(.regular, in: .capsule).padding(.bottom, 28)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .accessibilityAddTraits(.updatesFrequently)
                }
            }
            .animation(.snappy, value: store.toast)
    }
}
extension View {
    func codeToast(_ store: AppStore) -> some View { modifier(CodeToastModifier(store: store)) }
}

// MARK: - What the "…" menu offers

/// One panel of a Code session.
enum CodePanel: String, CaseIterable, Identifiable {
    case files, changes, git, terminal, plan, tasks, checkpoints, folder
    var id: String { rawValue }
    var title: String {
        switch self {
        case .files: "Files"
        case .changes: "Changes"
        case .git: "Git"
        case .terminal: "Terminal"
        case .plan: "Plan"
        case .tasks: "Background tasks"
        case .checkpoints: "Checkpoints"
        case .folder: "Folder"
        }
    }
    var symbol: String {
        switch self {
        case .files: "folder"
        case .changes: "plusminus"
        case .git: "arrow.triangle.branch"
        case .terminal: "terminal"
        case .plan: "list.bullet.clipboard"
        case .tasks: "square.stack.3d.up"
        case .checkpoints: "clock.arrow.circlepath"
        case .folder: "folder.badge.gearshape"
        }
    }

    @MainActor @ViewBuilder func view(store: AppStore) -> some View {
        switch self {
        case .files: CodeFilesPanel(store: store)
        case .changes: CodeChangesPanel(store: store)
        case .git: CodeGitPanel(store: store)
        case .terminal: CodeTerminalPanel(store: store)
        case .plan: CodePlanPanel(store: store)
        case .tasks: CodeTasksPanel(store: store)
        case .checkpoints: CodeCheckpointsPanel(store: store)
        case .folder: CodeFolderPanel(store: store)
        }
    }

    @MainActor func present(store: AppStore) {
        CodePresenter.present(view(store: store), detents: [.large()], roomy: [.files, .changes, .git, .terminal].contains(self), tall: self == .plan)
    }
}

/// The Code entries of a conversation's "…" menu: Files, Changes, Git, Terminal, Plan, Background tasks, Checkpoints and the
/// folder. Used inside a `Menu`; each opens its panel as a sheet.
struct CodeToolsMenu: View {
    let store: AppStore

    private var session: CodeSession { CodeSession(store: store) }
    private var running: Int { session.tasks.filter(\.running).count }

    /// Shells go on when their window closes: how many there are is said here.
    private func title(_ panel: CodePanel) -> String {
        let open = panel == .terminal ? CodeTerminals.shared.running(session.id ?? "") : 0
        return open > 0 ? "\(panel.title) (\(open) open)" : panel.title
    }

    var body: some View {
        if session.isCode {
            Section("Code") {
                ForEach([CodePanel.files, .changes, .git, .terminal]) { panel in
                    Button(title(panel), systemImage: panel.symbol) { panel.present(store: store) }
                }
            }
            Section {
                Button(running > 0 ? "Background tasks (\(running) running)" : CodePanel.tasks.title, systemImage: CodePanel.tasks.symbol) { CodePanel.tasks.present(store: store) }
                Button(CodePanel.plan.title, systemImage: CodePanel.plan.symbol) { CodePanel.plan.present(store: store) }
                if session.summary?.isGuest != true { Button("Rewind", systemImage: CodePanel.checkpoints.symbol) { CodeRewind.open(store) } }
                Button("Move to another folder", systemImage: CodePanel.folder.symbol) { CodePanel.folder.present(store: store) }
                TranscriptDetailMenu(store: store)
            }
        }
    }
}

/// Wraps a panel's content in the navigation bar every panel has: a title and Done. A panel adds its own toolbar items.
struct CodePanelFrame<Content: View>: View {
    let title: String
    let store: AppStore
    @ViewBuilder var content: Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content
                .background(Theme.sunken)
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Theme.clay)
        .codeToast(store)
    }
}
