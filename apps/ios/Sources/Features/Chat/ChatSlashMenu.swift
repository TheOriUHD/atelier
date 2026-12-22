import SwiftUI

/// What `/` offers, over a message box: as tall as what is in it, and scrolling once that is a lot.
struct ChatSlashMenu: View {
    let commands: [ChatSlashCommand]
    /// Gives way when the page has little room, instead of pushing the box under the keyboard.
    var shrinks = false
    let pick: (ChatSlashCommand) -> Void
    @State private var height: CGFloat = 280

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(Array(commands.prefix(40).enumerated()), id: \.element.id) { index, command in
                    Button { pick(command) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: command.symbol).font(.system(size: 14)).foregroundStyle(Theme.inkSecondary).frame(width: 22)
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: 6) { Text(command.kind == .prompt ? command.name : "/\(command.name)").font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink); if !command.hint.isEmpty { Text(command.hint).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) } }
                                if !command.detail.isEmpty { Text(command.detail).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(2).multilineTextAlignment(.leading) }
                            }
                            Spacer(minLength: 0)
                        }.padding(.horizontal, 14).padding(.vertical, 9).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    if index < min(commands.count, 40) - 1 { Divider().overlay(Theme.hairline).padding(.leading, 48) }
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(minHeight: shrinks ? min(60, height) : min(280, height), maxHeight: min(280, height))
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .accessibilityLabel("Commands")
    }
}
