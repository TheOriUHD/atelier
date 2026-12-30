import SwiftUI
import UIKit

/// What the app has to say or ask in a line, shown over whatever is open. A SwiftUI alert on the root doesn't show while a
/// sheet is up, and one belonging to a menu or a swiped row is gone together with it; these come from the topmost screen.
@MainActor enum Notices {
    /// Something went wrong. The same words twice are said once.
    @discardableResult static func fail(_ message: String, title: String = "Atelier", closed: @escaping () -> Void = {}) -> UIAlertController {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in closed() })
        show(alert)
        return alert
    }

    /// Asks before something that can't be taken back. Closed together with what is under it, it calls neither.
    @discardableResult static func ask(_ title: String, _ message: String? = nil, action: String, destructive: Bool = true, cancelled: @escaping () -> Void = {}, run: @escaping () -> Void) -> UIAlertController {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancelled() })
        let yes = UIAlertAction(title: action, style: destructive ? .destructive : .default) { _ in run() }
        alert.addAction(yes)
        if !destructive { alert.preferredAction = yes }
        show(alert)
        return alert
    }

    /// Asks for one short text. Nothing but spaces can't be saved.
    static func prompt(_ title: String, _ message: String? = nil, placeholder: String = "", text: String = "", action: String = "Save", code: Bool = false, run: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        let yes = UIAlertAction(title: action, style: .default) { [weak alert] _ in run((alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)) }
        yes.isEnabled = !text.trimmingCharacters(in: .whitespaces).isEmpty
        alert.addTextField { field in
            field.placeholder = placeholder; field.text = text; field.clearButtonMode = .whileEditing
            if code { field.autocapitalizationType = .none; field.autocorrectionType = .no; field.keyboardType = .asciiCapable } else { field.autocapitalizationType = .sentences }
            field.addAction(UIAction { action in yes.isEnabled = !((action.sender as? UITextField)?.text ?? "").trimmingCharacters(in: .whitespaces).isEmpty }, for: .editingChanged)
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(yes)
        alert.preferredAction = yes
        show(alert)
    }

    /// A short confirmation at the bottom, also over sheets and full-screen pictures.
    static func say(_ words: String) {
        guard let window = CodePresenter.topController()?.view.window else { return }
        window.viewWithTag(tag)?.removeFromSuperview()
        let host = UIHostingController(rootView: Text(words).font(.subheadline.weight(.medium)).padding(.horizontal, 16).padding(.vertical, 10).glassEffect(.regular, in: .capsule))
        guard let view = host.view else { return }
        view.tag = tag; view.backgroundColor = .clear; view.isUserInteractionEnabled = false; view.alpha = 0
        view.translatesAutoresizingMaskIntoConstraints = false
        window.addSubview(view)
        NSLayoutConstraint.activate([view.centerXAnchor.constraint(equalTo: window.centerXAnchor), view.bottomAnchor.constraint(equalTo: window.safeAreaLayoutGuide.bottomAnchor, constant: -72), view.widthAnchor.constraint(lessThanOrEqualTo: window.widthAnchor, constant: -32)])
        UIAccessibility.post(notification: .announcement, argument: words)
        UIView.animate(withDuration: 0.2) { view.alpha = 1 }
        UIView.animate(withDuration: 0.3, delay: 2.2) { view.alpha = 0 } completion: { _ in view.removeFromSuperview() }
    }
    private static let tag = 7_041

    /// Puts words on the clipboard and says so: a tap of the phone alone is nothing on an iPad, which has none.
    static func copy(_ text: String, said: String = "Copied") {
        UIPasteboard.general.string = text
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        say(said)
    }

    /// The system's share sheet, from the topmost screen: a menu it was chosen in is gone by the time the file is there.
    /// At the button it was asked for with, where that is known; else in the middle, pointing at nothing.
    static func share(_ url: URL, at place: CGRect? = nil) {
        guard let top = CodePresenter.topController() else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = top.view
        // A button that has been scrolled away since is no place either.
        if let spot = place.map({ top.view.convert($0, from: nil) }), !spot.isEmpty, top.view.bounds.intersects(spot) {
            sheet.popoverPresentationController?.sourceRect = spot
        } else {
            sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
            sheet.popoverPresentationController?.permittedArrowDirections = []
        }
        top.present(sheet, animated: true)
    }

    /// Waits for its turn: until there is a window, and while a menu, a sheet or another alert is there or on its way out.
    private static func show(_ alert: UIAlertController, tries: Int = 40) {
        let top = CodePresenter.topController()
        guard let top, !top.isBeingPresented, !top.isBeingDismissed, top.presentedViewController == nil, !(top is UIAlertController) else {
            guard tries > 0 || top is UIAlertController else { return }
            Task { try? await Task.sleep(for: .milliseconds(250)); show(alert, tries: tries - 1) }
            return
        }
        alert.view.tintColor = UIColor(Theme.clay)
        top.present(alert, animated: true)
    }
}

/// Where a Share button is in the window. Not observed: it changes with every bit of scrolling, and only a tap asks for it.
@MainActor final class SharePlace { var rect: CGRect? }

extension View {
    func notes(_ place: SharePlace) -> some View {
        onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { place.rect = $0 }
    }

    /// A question before something happens, with a way out of it. The system draws its own kind of these (`confirmationDialog`) as a
    /// bubble that points at whatever it hangs on, and leaves out Cancel.
    func asks<A: View, M: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: @escaping () -> A, @ViewBuilder message: @escaping () -> M) -> some View {
        alert(title, isPresented: isPresented, actions: { Button("Cancel", role: .cancel) {}; actions() }, message: message)
    }
    func asks<A: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: @escaping () -> A) -> some View {
        alert(title, isPresented: isPresented) { Button("Cancel", role: .cancel) {}; actions() }
    }
    func asks<T, A: View, M: View>(_ title: String, isPresented: Binding<Bool>, presenting data: T?, @ViewBuilder actions: @escaping (T) -> A, @ViewBuilder message: @escaping (T) -> M) -> some View {
        alert(title, isPresented: isPresented, presenting: data, actions: { data in Button("Cancel", role: .cancel) {}; actions(data) }, message: message)
    }
    func asks<T, A: View>(_ title: String, isPresented: Binding<Bool>, presenting data: T?, @ViewBuilder actions: @escaping (T) -> A) -> some View {
        alert(title, isPresented: isPresented, presenting: data) { data in Button("Cancel", role: .cancel) {}; actions(data) }
    }
}

/// The app's error, over whatever is open.
struct ErrorNotice: ViewModifier {
    let store: AppStore
    @State private var shown = Shown()
    @MainActor private final class Shown { weak var alert: UIAlertController?; var message = "" }

    func body(content: Content) -> some View {
        content.onChange(of: store.error, initial: true) { _, message in if let message { say(message) } }
    }
    private func say(_ message: String) {
        // The same words are said once at a time. An alert that went away together with the sheet under it doesn't count.
        if shown.alert != nil, shown.message == message { return }
        shown.message = message
        shown.alert = Notices.fail(message) { if store.error == message { store.error = nil } }
    }
}
