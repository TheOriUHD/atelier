import CryptoKit
import Foundation
import Security

/// What the server seals notifications with, so that neither Atelier's relay nor Apple can read them. Made on this device and
/// kept in its keychain; the notification extension reads it there, also while the screen is locked.
enum PhoneKey {
    private static var item: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.atelier.push", kSecAttrAccount as String: "key"] }

    static func read() -> Data? {
        var query = item; query[kSecReturnData as String] = true; query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess ? result as? Data : nil
    }

    /// The key, made the first time. Nil when the keychain refuses: a server isn't told about this phone then.
    static func make() -> Data? {
        if let known = read() { return known }
        let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        var query = item
        query[kSecValueData as String] = key
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess ? key : nil
    }

    /// Something the server sealed with this phone's key (`seal` in packages/core/src/personal/phone-push.ts).
    static func open<T: Decodable>(_ type: T.Type, _ sealed: String, key: Data) -> T? {
        guard let data = Data(base64Encoded: sealed), let box = try? AES.GCM.SealedBox(combined: data),
              let words = try? AES.GCM.open(box, using: SymmetricKey(data: key)) else { return nil }
        return try? JSONDecoder().decode(type, from: words)
    }

    /// Another account or none: what an earlier server still sends can't be opened here any more.
    static func forget() { SecItemDelete(item as CFDictionary) }
}

/// A notification, opened (`PhoneNotice` in packages/protocol/src/personal.ts).
struct PhoneNotice: Decodable, Equatable {
    var title: String
    /// What it wants of the person, under the chat's name.
    var subtitle: String?
    var body: String
    var sessionId: String?
    var mode: String?
    /// A permission that can be answered from the notification.
    var permission: String?
    /// The reminder it is, which this phone may have rung for already.
    var reminder: String?

    static func open(_ sealed: String, key: Data) -> PhoneNotice? {
        PhoneKey.open(PhoneNotice.self, sealed, key: key)
    }

    static let permissionCategory = "permission"
    /// How this phone names a reminder it rings for by itself.
    static func local(reminder id: String) -> String { "reminder:\(id)" }
}
