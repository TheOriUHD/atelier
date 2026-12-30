import Foundation
import WidgetKit

// Run by the app (apps/desktop/src/mac-widgets.ts). `folder <group>` prints the folder the app and its widgets share, which
// only macOS may make, when a program of that group asks for it.
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "folder" {
    guard let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: CommandLine.arguments[2]) else { exit(1) }
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    print(folder.path(percentEncoded: false))
    exit(0)
}

// Without arguments, when a widget changed. It sits beside the app's own program, so that
// macOS takes it for the app: only that may ask for its widgets to be drawn again.
WidgetCenter.shared.reloadAllTimelines()
// The request goes out by itself, but not from a program that has ended.
RunLoop.main.run(until: .now + 1)
