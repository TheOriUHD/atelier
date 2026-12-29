import XCTest

/// Every page of the app on an iPad, both ways round, as pictures to look at: `padwalk.sh`. Not part of the usual run.
@MainActor final class PadWalkUITests: XCTestCase {
    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name; picture.lifetime = .keepAlways
        add(picture)
    }
    override func tearDown() async throws { XCUIDevice.shared.orientation = .portrait }

    /// `name|arguments|tap,tap`: `@box` is the message box (its keyboard comes up), anything else a button's label.
    private func walk(_ scenes: [String], _ orientation: UIDeviceOrientation) throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "for an iPad")
        continueAfterFailure = true
        XCUIDevice.shared.orientation = orientation
        let turn = orientation == .portrait ? "p" : "l"
        for scene in scenes {
            let parts = scene.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
            let app = XCUIApplication()
            app.launchArguments = parts[1].split(separator: " ").map(String.init) + ["-AppleLocale", "en_US", "-AppleLanguages", "(en)"]
            app.launch()
            sleep(2)
            for tap in parts.count > 2 ? parts[2].split(separator: ",").map(String.init) : [] {
                let target = tap == "@box" ? app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'Message' OR placeholderValue BEGINSWITH 'Message Atelier' OR placeholderValue BEGINSWITH 'Describe a task'")).firstMatch
                    : tap == "@search" ? app.searchFields.firstMatch : app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", tap)).firstMatch
                if target.waitForExistence(timeout: 3), target.isHittable { target.tap(); sleep(1) } else { shot("\(turn)-\(parts[0])-MISSING") }
            }
            sleep(1)
            #if !targetEnvironment(simulator)
            // The + window shows the photos of whoever owns the iPad.
            if parts[0].contains("add") { continue }
            #endif
            shot("\(turn)-\(parts[0])")
        }
    }

    private static let start = ["start|--demo home|", "start-keys|--demo home|@box", "start-add|--demo home|Add files and more", "start-model|--demo home|Model", "start-effort|--demo home|Effort", "start-temporary|--demo home|Temporary chat", "start-search|--demo home|@search",
        "code-start|--demo code --open home/newcode|", "code-start-keys|--demo code --open home/newcode|@box", "code-start-add|--demo code --open home/newcode|Add files and more", "code-start-model|--demo code --open home/newcode|Model"]
    private static let chat = ["chat|--demo conversation-root|", "chat-keys|--demo conversation-root|@box", "chat-add|--demo conversation-root|Add files and more", "chat-add-keys|--demo conversation-root|@box,Add files and more", "chat-model|--demo conversation-root|Model", "chat-menu|--demo conversation-root|Conversation actions", "chat-usage|--demo conversation-root --open conversation/usage|", "chat-effort|--demo conversation-root --open conversation/effort|", "chat-artifacts|--demo conversation-root --state reply-files --open conversation/artifacts|", "chat-permission|--demo conversation-root --state permission|", "chat-question|--demo conversation-root --state question|", "chat-plan|--demo conversation-root --state plan|", "chat-media|--demo conversation-root --state media|", "chat-cards|--demo conversation-root --state cards|"]
    private static let pages = ["projects|--demo home --open home/projects|", "project|--demo home --open home/project|", "artifacts|--demo home --open home/artifacts|", "artifact|--demo home --open home/artifacts --artifact ar-react|", "scheduled|--demo home --open home/scheduled|", "scheduled-new|--demo home --open home/scheduled --sheet schedule|", "images|--demo home --open home/images|", "archived|--demo home --open home/archived|", "groups|--demo home --open home/groups|", "decide|--demo home --open home/decide|", "search|--demo home --open home/search|", "cards2|--demo conversation-root --state cards2|", "cards3|--demo conversation-root --state cards3|", "signin|--demo signin|"]
    private static func settings(_ pages: String) -> [String] { pages.split(separator: " ").map { "set-\($0)|--demo conversation-root --open settings/\($0)|" } }
    private static let one = settings("general account privacy memory usage code folders cloud yourModels onDevice personalConnectors skills prompts plugins")
    private static let two = settings("shortcuts help providers media models decisions capabilities adminCode connectors secrets users limits server activity")
    private static let code = "files changes git terminal plan tasks checkpoints folder stats rewind newloop ssh-key ssh-password ssh-connection repos viewer strip-tracks".split(separator: " ").map { "code-\($0)|--demo conversation-root --open code/\($0)|" }

    /// The pages changed last, to look at them again.
    private static let again = ["start|--demo home|", "start-keys|--demo home|@box", "start-effort|--demo home|Effort", "start-search|--demo home|@search", "code-start-keys|--demo code --open home/newcode|@box", "projects|--demo home --open home/projects|", "project|--demo home --open home/project|", "scheduled|--demo home --open home/scheduled|", "archived|--demo home --open home/archived|"] + settings("models users") + code.filter { ["code-terminal", "code-folder", "code-stats", "code-newloop", "code-ssh-connection", "code-rewind", "code-ssh-password", "code-tasks", "code-plan"].contains(String($0.prefix { $0 != "|" })) }
    func testAgainL() throws { try walk(Self.again, .landscapeLeft) }

    func testStartL() throws { try walk(Self.start, .landscapeLeft) }
    func testChatL() throws { try walk(Self.chat, .landscapeLeft) }
    func testPagesL() throws { try walk(Self.pages, .landscapeLeft) }
    func testSettings1L() throws { try walk(Self.one, .landscapeLeft) }
    func testSettings2L() throws { try walk(Self.two, .landscapeLeft) }
    func testCodeL() throws { try walk(Self.code, .landscapeLeft) }
    func testStartP() throws { try walk(Self.start, .portrait) }
    func testChatP() throws { try walk(Self.chat, .portrait) }
    func testPagesP() throws { try walk(Self.pages, .portrait) }
}
