import SwiftUI
import UIKit

/// "Atelier" in the share sheet of any app: what is shared goes into a new chat, without opening the app.
@objc(ShareViewController) final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let items = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        let model = ShareModel()
        let page = UIHostingController(rootView: SharePage(model: model) { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) } cancel: { [weak self] in
            self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        })
        // Behind the keyboard's rounded corners, too.
        page.view.backgroundColor = UIColor(Theme.sunken)
        view.backgroundColor = UIColor(Theme.sunken)
        addChild(page)
        page.view.frame = view.bounds
        page.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(page.view)
        page.didMove(toParent: self)
        Task { await model.load(items) }
    }
}

struct SharePage: View {
    @Bindable var model: ShareModel
    let done: () -> Void
    let cancel: () -> Void
    @FocusState private var writing: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    TextField("What should Atelier do with it?", text: $model.text, axis: .vertical)
                        .lineLimit(3...10).font(.body).focused($writing).disabled(model.isSending)
                        .padding(14).background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
                        .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.hairline) }
                    ForEach(model.items) { item in row(item) }
                    if model.isLoading { ProgressView().frame(maxWidth: .infinity) }
                    if let problem = model.problem { Text(problem).font(.footnote).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true) }
                }.padding(16)
            }
            .background { Theme.sunken.ignoresSafeArea(.all) }
            .navigationTitle("New chat").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                ToolbarItem(placement: .confirmationAction) {
                    if model.isSending { ProgressView() } else { Button("Send") { Task { if await model.send() { done() } } }.disabled(!model.canSend) }
                }
            }
        }
        .tint(Theme.clay)
        .onAppear { writing = model.signedIn }
    }

    private func row(_ item: ShareItem) -> some View {
        HStack(spacing: 12) {
            Group {
                if let picture = item.preview { Image(uiImage: picture).resizable().scaledToFill() }
                else { Image(systemName: item.link == nil ? "doc" : "link").foregroundStyle(Theme.inkMuted) }
            }
            .frame(width: 44, height: 44).background(Theme.fill).clipShape(.rect(cornerRadius: 10, style: .continuous))
            Text(item.name).font(.subheadline).foregroundStyle(Theme.ink).lineLimit(2)
            Spacer(minLength: 0)
            if !model.isSending { Button("Remove", systemImage: "xmark") { model.items.removeAll { $0.id == item.id } }.labelStyle(.iconOnly).font(.footnote.weight(.semibold)).foregroundStyle(Theme.inkMuted).frame(width: 44, height: 44) }
        }
    }
}
