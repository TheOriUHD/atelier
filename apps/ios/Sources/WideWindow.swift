import SwiftUI

/// Whether the app's window is a wide one (an iPad, unless its window is narrow). Inside a sheet or a popover the size class
/// says "compact" whatever the window is, so what is shown there asks this instead.
extension EnvironmentValues { @Entry var wideWindow = false }

/// Around the whole app, so that everything presented from it knows.
struct KnowsItsWindow: ViewModifier {
    @Environment(\.horizontalSizeClass) private var size
    func body(content: Content) -> some View { content.environment(\.wideWindow, size == .regular) }
}

private struct SheetHeights: ViewModifier {
    let heights: Set<PresentationDetent>
    var selection: Binding<PresentationDetent>?
    @Environment(\.wideWindow) private var wide
    @State private var large = PresentationDetent.large
    func body(content: Content) -> some View {
        // Half a screen high is a phone's sheet: on an iPad the system hangs that one on the bottom edge, mostly empty.
        // There a window stands in the middle at the system's own size.
        if let selection { content.presentationDetents(wide ? [.large] : heights, selection: wide ? $large : selection).presentationDragIndicator(wide ? .hidden : .automatic) }
        else { content.presentationDetents(wide ? [.large] : heights).presentationDragIndicator(wide ? .hidden : .automatic) }
    }
}

/// The same content as a sheet on a phone, and on an iPad as a panel at the button that opens it.
private struct PanelAtButton<Panel: View>: ViewModifier {
    @Binding var shown: Bool
    let size: CGSize
    let edge: Edge
    var closed: () -> Void
    @ViewBuilder let panel: () -> Panel
    @Environment(\.wideWindow) private var wide
    func body(content: Content) -> some View {
        content
            .popover(isPresented: Binding(get: { shown && wide }, set: { if !$0, wide { shown = false } }), arrowEdge: edge) {
                panel().frame(width: size.width, height: size.height).onDisappear { closed() }
            }
            .sheet(isPresented: Binding(get: { shown && !wide }, set: { if !$0, !wide { shown = false } }), onDismiss: closed) { panel() }
    }
}

/// Only the iPad's panel: for a button in a toolbar, where a phone's sheet doesn't come up. The page brings that one itself.
private struct PopoverAtButton<Panel: View>: ViewModifier {
    @Binding var shown: Bool
    let size: CGSize
    @ViewBuilder let panel: () -> Panel
    @Environment(\.wideWindow) private var wide
    func body(content: Content) -> some View {
        content.popover(isPresented: Binding(get: { shown && wide }, set: { if !$0, wide { shown = false } }), arrowEdge: .top) { panel().frame(width: size.width, height: size.height) }
    }
}
private struct SheetOnAPhone<Panel: View>: ViewModifier {
    @Binding var shown: Bool
    @ViewBuilder let panel: () -> Panel
    @Environment(\.wideWindow) private var wide
    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { shown && !wide }, set: { if !$0, !wide { shown = false } })) { panel() }
    }
}

extension View {
    func popoverOnAPad<Panel: View>(isPresented: Binding<Bool>, size: CGSize, @ViewBuilder _ panel: @escaping () -> Panel) -> some View { modifier(PopoverAtButton(shown: isPresented, size: size, panel: panel)) }
    func sheetOnAPhone<Panel: View>(isPresented: Binding<Bool>, @ViewBuilder _ panel: @escaping () -> Panel) -> some View { modifier(SheetOnAPhone(shown: isPresented, panel: panel)) }
    func sheetHeights(_ heights: Set<PresentationDetent>) -> some View { modifier(SheetHeights(heights: heights)) }
    func sheetHeights(_ heights: Set<PresentationDetent>, selection: Binding<PresentationDetent>) -> some View { modifier(SheetHeights(heights: heights, selection: selection)) }
    func panel<Panel: View>(isPresented: Binding<Bool>, size: CGSize, edge: Edge = .bottom, closed: @escaping () -> Void = {}, @ViewBuilder _ panel: @escaping () -> Panel) -> some View {
        modifier(PanelAtButton(shown: isPresented, size: size, edge: edge, closed: closed, panel: panel))
    }
}
