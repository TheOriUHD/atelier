import CoreImage.CIFilterBuiltins
import SwiftUI

// A QR code that signs in another phone or iPad as this person, shown by this app as the desktop app and the browser do
// (phone-sign-in.tsx). The code works once and for a few minutes.

extension PairingLink {
    init(token: String, servers: [String]) { self.init(token: token, addresses: servers) }

    /// The text of the QR code, which `parse` reads back. Everything but plain letters and digits is escaped, so an address
    /// can hold any character.
    var text: String {
        var plain = CharacterSet.alphanumerics.intersection(CharacterSet(charactersIn: Unicode.Scalar(0)..."\u{7F}"))
        plain.insert(charactersIn: "-._~")
        func escaped(_ value: String) -> String { value.addingPercentEncoding(withAllowedCharacters: plain) ?? "" }
        return "atelier://pair?" + (["token=\(escaped(token))"] + addresses.map { "server=\(escaped($0))" }).joined(separator: "&")
    }
}

/// What a phone said about itself when it signed in with the code (`account.phonePaired`).
struct PairedPhone: Equatable {
    let name: String
    let model: String
    let appVersion: String
    init(name: String, model: String, appVersion: String) { self.name = name; self.model = model; self.appVersion = appVersion }
    init(json: JSON) { self.init(name: json["name"].string, model: json["model"].string, appVersion: json["appVersion"].string) }

    /// "Philipp's iPhone": the name the phone gave itself, or, when it gave only its kind (iOS keeps the name a person gave it
    /// from most apps), the person's first name and what it is.
    func title(account: String) -> String {
        let given = name.trimmingCharacters(in: .whitespaces)
        guard ["", "iphone", "ipad", "phone", "ipod touch"].contains(given.lowercased()) else { return given }
        let hint = "\(given) \(model)".lowercased()
        let kind = hint.contains("ipad") ? "iPad" : hint.contains("iphone") ? "iPhone" : "phone"
        let first = account.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
        return first.isEmpty ? kind == "phone" ? "Phone" : kind : "\(first)'s \(kind)"
    }
    var detail: String {
        let version = appVersion.trimmingCharacters(in: .whitespaces)
        let parts = [model.trimmingCharacters(in: .whitespaces), version.isEmpty ? "" : "Atelier \(version)"].filter { !$0.isEmpty }
        return parts.isEmpty ? "Signed in with the QR code." : parts.joined(separator: " · ")
    }
}

/// Black squares on a white sheet in every theme: scanners want dark on light.
struct QRCodeImage: View {
    let text: String
    let label: String
    var body: some View {
        if let image = Self.image(text) {
            Image(uiImage: image).interpolation(.none).resizable().scaledToFit().padding(14)
                .background(.white, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .accessibilityLabel(label)
        }
    }
    static func image(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage, let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

struct PairPhoneSheet: View {
    let store: AppStore
    @State private var link: PairingLink?
    @State private var expires: Date?
    @State private var asking = false
    @State private var failure: String?
    @State private var paired: PairedPhone?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if let paired { done(paired) } else { code }
                }.frame(maxWidth: 420).padding(24).frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .background(Theme.sunken)
            .navigationTitle("Pair mobile app").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .tint(Theme.clay)
        .presentationDetents([.large])
        .task { await ask() }
        .onServerEvent("account.phonePaired") { value in withAnimation { paired = PairedPhone(json: value) } }
    }

    @ViewBuilder private var code: some View {
        Text("Open Atelier on your other phone or iPad, choose Scan QR code and point the camera here.").font(.subheadline).foregroundStyle(Theme.inkSecondary).multilineTextAlignment(.center)
        if let failure {
            InlineError(message: failure) { Task { await ask() } }
        } else if let link, let expires, !asking {
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let left = expires.timeIntervalSince(timeline.date)
                VStack(spacing: 14) {
                    if left > 0 { QRCodeImage(text: link.text, label: "QR code to sign in your phone").frame(width: 260, height: 260) }
                    else { Text("The code ran out.").foregroundStyle(Theme.inkMuted).frame(width: 260, height: 260).background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous)) }
                    Text(left > 0 ? "Works once, for \(AMCountdown.clock(Int(left))) more." : "Show a new code to try again.").font(.subheadline).foregroundStyle(Theme.inkSecondary).monospacedDigit()
                }
            }
            Text("Anyone who scans it before it runs out signs in as you. Show it only to your own phone.").font(.footnote).foregroundStyle(Theme.inkMuted).multilineTextAlignment(.center)
            Button("Show a new code") { Task { await ask() } }.buttonStyle(QuietButtonStyle()).frame(maxWidth: 260)
        } else {
            VStack(spacing: 14) { ProgressView(); Text("Making a code…").font(.subheadline).foregroundStyle(Theme.inkMuted) }.frame(height: 260)
        }
    }

    private func done(_ phone: PairedPhone) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "checkmark").font(.system(size: 26, weight: .semibold)).foregroundStyle(Theme.success).frame(width: 64, height: 64).background(Theme.success.opacity(0.13), in: Circle()).accessibilityHidden(true)
            Text("\(phone.title(account: store.userName)) is logged in!").font(.system(.title3, weight: .semibold)).foregroundStyle(Theme.ink).multilineTextAlignment(.center)
            Text(phone.detail).font(.subheadline).foregroundStyle(Theme.inkMuted)
        }.padding(.vertical, 32).accessibilityElement(children: .combine)
    }

    private func ask() async {
        guard !asking else { return }
        asking = true; failure = nil
        defer { asking = false }
        do {
            let answer = try await store.personalCall("account.pairStart", [:])
            link = PairingLink(token: answer["pollToken"].string, servers: answer["addresses"].strings)
            expires = answer["expiresAt"].date
        } catch is CancellationError {} catch { failure = PersonalFailure.text(error) }
    }
}
