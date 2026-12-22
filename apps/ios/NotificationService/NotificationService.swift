import UserNotifications

/// Opens a sealed notification on the phone before it is shown.
final class NotificationService: UNNotificationServiceExtension {
    private var handler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else { return contentHandler(request.content) }
        self.content = content
        guard let sealed = content.userInfo["sealed"] as? String, let key = PhoneKey.read(), let notice = PhoneNotice.open(sealed, key: key) else { return finish() }
        content.title = notice.title
        content.subtitle = notice.subtitle ?? ""
        content.body = notice.body
        var info: [String: String] = [:]
        info["sessionId"] = notice.sessionId
        info["mode"] = notice.mode
        info["permission"] = notice.permission
        content.userInfo = info
        if notice.permission != nil { content.categoryIdentifier = PhoneNotice.permissionCategory }
        guard let reminder = notice.reminder else { return finish() }
        // The phone rings for reminders it knows by itself, also without a network. One of the two is enough.
        let id = PhoneNotice.local(reminder: reminder), center = UNUserNotificationCenter.current()
        nonisolated(unsafe) let this = self
        center.getDeliveredNotifications { delivered in
            if delivered.contains(where: { $0.request.identifier == id }) { this.content?.sound = nil }
            center.removeDeliveredNotifications(withIdentifiers: [id])
            this.finish()
        }
    }

    override func serviceExtensionTimeWillExpire() { finish() }

    private func finish() {
        guard let handler, let content else { return }
        self.handler = nil
        handler(content)
    }
}
