import SwiftUI

/// What `/` offers, over a message box: as tall as what is in it, and scrolling once that is a lot.
struct ChatSlashMenu: View {
    let commands: [ChatSlashCommand]
    /// Gives way when the page has little room, instead of pushing the box under the keyboard.
    var shrinks = false
    var tallest: CGFloat = 280
    /// The row the arrow keys are on.
    var marked: Int?
    let pick: (ChatSlashCommand) -> Void
    @State private var height: CGFloat = 280

    /// How many rows it has at most.
    static let most = 40

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(commands.prefix(Self.most).enumerated()), id: \.element.id) { index, command in
                        Button { pick(command) } label: {
                            HStack(spacing: 12) {
                                Image(systemName: command.symbol).font(.system(size: 14)).foregroundStyle(Theme.inkSecondary).frame(width: 22)
                                VStack(alignment: .leading, spacing: 1) {
                                    HStack(spacing: 6) { Text(command.kind == .prompt ? command.name : "/\(command.name)").font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink); if !command.hint.isEmpty { Text(command.hint).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1) } }
                                    if !command.detail.isEmpty { Text(command.detail).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(2).multilineTextAlignment(.leading) }
                                }
                                Spacer(minLength: 0)
                            }.padding(.horizontal, 14).padding(.vertical, 9).background(marked == index ? Theme.fill : .clear).contentShape(Rectangle())
                        }.buttonStyle(.plain).id(command.id).accessibilityAddTraits(marked == index ? .isSelected : [])
                        if index < min(commands.count, Self.most) - 1 { Divider().overlay(Theme.hairline).padding(.leading, 48) }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
            .onChange(of: marked) { _, row in if let row, commands.indices.contains(row) { proxy.scrollTo(commands[row].id) } }
        }
        .frame(minHeight: shrinks ? min(60, height) : min(tallest, height), maxHeight: min(tallest, height))
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous)).clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Theme.hairline, lineWidth: 0.5))
        .accessibilityLabel("Commands")
    }
}
