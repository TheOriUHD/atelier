/// The parts of the account's preferences this device draws with.
@MainActor enum ReplyLook {
    static func take(_ prefs: JSON) {
        ChatFont.shared.take(prefs["appearance"]["chatFont"].string)
        ReplySize.shared.take(prefs["appearance"]["textSize"].string)
    }
}
