import Foundation
import WidgetKit

// Run by the app when a widget changed (apps/desktop/src/mac-widgets.ts). It sits beside the app's own program, so that
// macOS takes it for the app: only that may ask for its widgets to be drawn again.
WidgetCenter.shared.reloadAllTimelines()
// The request goes out by itself, but not from a program that has ended.
RunLoop.main.run(until: .now + 1)
