import XCTest
@testable import Atelier

/// What the settings pages say and decide since app 1.1: sign-in approval, away models, the update notice, decision models,
/// shares, the Claude plan, what's new, the pairing code and the search.
@MainActor final class SettingsParityTests: XCTestCase {
    private func json(_ text: String) -> JSON { try! JSONDecoder().decode(JSON.self, from: Data(text.utf8)) }

    // MARK: Approving a sign-in

    func testASignInIsAskedAboutForWhatItIs() {
        let chrome = PersonalRequester(platform: "chrome-extension", deviceName: "studio-mac")
        XCTAssertEqual(chrome.question, "Sign in Atelier for Chrome (studio-mac)?")
        XCTAssertTrue(chrome.warning.hasPrefix("Only approve a browser you just started signing in yourself"))
        XCTAssertTrue(chrome.work.contains("in that browser"))
        XCTAssertEqual(PersonalRequester(platform: "firefox-extension", deviceName: "pc").named, "Atelier for Firefox (pc)")
        let terminal = PersonalRequester(platform: "darwin", deviceName: "studio-mac")
        XCTAssertEqual(terminal.question, "Sign in Atelier CLI on studio-mac?")
        XCTAssertEqual(terminal.done, "Your terminal is signed in")
        XCTAssertEqual(PersonalRequester(platform: "iOS", deviceName: "Atelier on iPhone / iPad").thing, "device")
    }

    // MARK: Models that are away

    func testAnAwayModelSaysWhy() {
        XCTAssertEqual(ChatModels.subtitle(json(#"{"available":false}"#)), "Its provider can't be reached right now")
        XCTAssertEqual(ChatModels.subtitle(json(#"{"available":false,"personal":{"deviceName":"studio-mac"}}"#)), "studio-mac isn't connected")
    }

    func testANewConversationStartsWithAModelThatCanAnswer() {
        XCTAssertEqual(ChatModels.starting(json(#"[{"ref":"a","hidden":true},{"ref":"b","available":false},{"ref":"c"}]"#).array), "c")
        XCTAssertEqual(ChatModels.starting(json(#"[{"ref":"a","hidden":true},{"ref":"b","available":false}]"#).array), "b")
        XCTAssertEqual(ChatModels.starting([]), "")
    }

    func testAProviderIsAwayByItsModelsOrItsLastCheck() {
        func model(_ ref: String, _ provider: String, away: Bool, manual: Bool = false) -> AMModel { AMModel(json: ["ref": .string(ref), "providerId": .string(provider), "available": .bool(!away), "manual": .bool(manual)]) }
        var snapshot = AMModelsSnapshot(models: [model("a/1", "a", away: true), model("a/2", "a", away: false, manual: true), model("b/1", "b", away: false)], providerNames: [:], providerOrder: ["a", "b", "c", "d", "e"],
                                        providerTypes: ["c": .ollama, "d": .chatgpt, "e": .ollama],
                                        statuses: ["b", "c", "d"].map { AMProviderStatus(json: ["providerId": .string($0), "ok": false, "checkedAt": 1000]) } + [AMProviderStatus(json: ["providerId": "e", "ok": false, "checkedAt": 0])])
        XCTAssertTrue(snapshot.isAway("a"), "a model added by hand doesn't count")
        XCTAssertFalse(snapshot.isAway("b"), "its models say it is there")
        XCTAssertTrue(snapshot.isAway("c"))
        XCTAssertFalse(snapshot.isAway("d"), "a plan nobody signed in to is not away")
        XCTAssertFalse(snapshot.isAway("e"), "not checked yet")
        snapshot.models = []
        XCTAssertTrue(snapshot.isAway("b"))
    }

    func testAModelsOwnPromptIsWrittenClearedAndLimited() {
        var form = AMOverrideForm(overrides: json(#"{"systemPrompt":"Old text."}"#))
        XCTAssertEqual(form.systemPrompt, "Old text.")
        form.systemPrompt = "  Answer in British English. "
        XCTAssertEqual(form.changes(from: json(#"{"systemPrompt":"Old text."}"#)).first { $0.key == "systemPrompt" }?.value, .string("Answer in British English."))
        form.systemPrompt = " "
        let cleared = form.changes(from: json(#"{"systemPrompt":"Old text."}"#))
        XCTAssertEqual(cleared.map(\.key), ["systemPrompt"]); XCTAssertNil(cleared[0].value)
        form.systemPrompt = String(repeating: "a", count: 20_001)
        XCTAssertEqual(form.errors()[.systemPrompt], "Keep it under 20,000 characters.")
    }

    // MARK: The server updates

    func testAnUpdateIsSaidCalmlyAndEnds() {
        XCTAssertEqual(ServerUpdating(json(#"{"installing":true,"version":"0.11.1"}"#))?.words, "Atelier is installing an update (0.11.1). This app reconnects in a moment.")
        XCTAssertEqual(ServerUpdating(json(#"{"installing":true,"version":null}"#))?.words, "Atelier is installing an update. This app reconnects in a moment.")
        XCTAssertNil(ServerUpdating(json(#"{"installing":false,"version":"0.11.1"}"#)))
    }

    func testTheChannelDecidesWhatNewestMeans() {
        func update(_ version: String, _ latest: String, _ channel: String?) -> AdminServerUpdate {
            var object: [String: JSON] = ["version": .string(version), "latest": ["version": .string(latest)], "install": "updater"]
            if let channel { object["channel"] = .string(channel); object["exactVersions"] = false }
            return AdminServerUpdate(.object(object))!
        }
        XCTAssertEqual(update("0.11.0", "0.11.1-beta.1", "beta").versionDetail, "Atelier 0.11.1-beta.1 is available (a beta).")
        XCTAssertEqual(update("0.11.0", "0.11.0", "stable").versionDetail, "Up to date: 0.11.0 is the newest release.")
        XCTAssertEqual(update("0.11.1-beta.1", "0.11.1-beta.1", "beta").versionDetail, "Up to date: 0.11.1-beta.1 is the newest version, betas included.")
        XCTAssertEqual(update("0.11.1-beta.1", "0.11.0", "stable").versionDetail, "Up to date: newer than the newest release, 0.11.0.")
        XCTAssertNil(update("0.10.0", "0.10.0", nil).channel)
        XCTAssertFalse(update("0.10.0", "0.10.0", nil).updaterTooOld)
        XCTAssertTrue(update("0.11.0", "0.11.0", "beta").updaterTooOld)
    }

    // MARK: Decision models

    func testADecisionServiceIsSentAsTheServerWantsIt() {
        var form = AMDecisionServiceForm(preset: .custom)
        XCTAssertEqual(form.errors()[.name], "Give it a name.")
        XCTAssertNotNil(form.errors()[.address])
        form.name = " Home "; form.address = "http://10.0.0.5:8080/v1/"; form.models = "a, b , ,a"
        XCTAssertTrue(form.errors().isEmpty)
        let draft = form.draft(existing: nil)
        XCTAssertEqual(draft["baseUrl"], "http://10.0.0.5:8080"); XCTAssertEqual(draft["name"], "Home")
        XCTAssertEqual(draft["models"], ["a", "b"]); XCTAssertNil(draft["apiKey"]); XCTAssertNil(draft["id"])
        XCTAssertEqual(form.draft(existing: json(#"{"id":"x","preset":"typesafe","type":"systemone"}"#))["preset"], "typesafe")
    }

    func testADecisionTestReadsAsASentence() {
        XCTAssertEqual(AMDecisionServiceForm.summary(json(#"{"ok":true,"ms":84.2,"models":["s1-fast","s1-pro"]}"#)), "It answered in 84 ms. Models: s1-fast, s1-pro.")
        XCTAssertEqual(AMDecisionServiceForm.summary(json(#"{"ok":true,"models":[]}"#)), "It answered. It lists no models: type the ones to use.")
        XCTAssertEqual(AMDecisionServiceForm.summary(json(#"{"ok":false}"#)), "It didn't answer.")
    }

    func testTheDecisionModelInUseIsNamed() {
        let status = AMDecisionStatus(json: json(#"{"source":{"id":"a","label":"nimble","provider":"Ollama","local":true},"sources":[{"id":"a","label":"nimble","provider":"Ollama","local":true}],"problems":[{"provider":"LM Studio","error":"timed out"}]}"#))
        XCTAssertEqual(status.automatic(chosen: nil), "Automatic: nimble on Ollama.")
        XCTAssertNil(status.automatic(chosen: "a"))
        XCTAssertTrue(status.isGone("b")); XCTAssertEqual(status.automatic(chosen: "b"), "Automatic: nimble on Ollama.")
        XCTAssertEqual(status.problems, ["Couldn't ask LM Studio: timed out"])
        XCTAssertNil(status.comparison)
    }

    // MARK: Shares and the Claude plan

    func testAShareSaysWhatWasUsed() {
        XCTAssertEqual(AMShareTerms(json: json(#"{"usedTokens":12500,"maxTokens":500000}"#)).usageLine, "12.5k of 500k tokens")
        XCTAssertEqual(AMShareTerms(json: json(#"{"usedCostUsd":0.5,"maxCostUsd":5}"#)).usageLine, "$0.500 of $5.00")
        XCTAssertEqual(AMCountdown.clock(252), "4:12")
        XCTAssertTrue(AMProviderType.mistral.shareable); XCTAssertFalse(AMProviderType.claudeCode.shareable); XCTAssertFalse(AMProviderType.shared.shareable); XCTAssertFalse(AMProviderType.ollama.shareable)
    }

    func testAPlanIsSharedOnlyWithAnExplicitYes() {
        var form = AMShareForm(type: .chatgpt)
        XCTAssertFalse(form.ready)
        form.accepted = true
        XCTAssertTrue(form.ready)
        XCTAssertEqual(form.params(providerID: "p")["acceptPlanTerms"], true)
        form.limit = .plan; form.amount = "120"
        XCTAssertFalse(form.ready); XCTAssertEqual(form.amountProblem, "Enter a percentage from 1 to 100.")
    }

    func testInstallAndSignInGoOnByThemselves() async {
        var asked: [String] = []
        var installs = 0
        let flow = ClaudePlanFlow { method, _ in
            asked.append(method)
            switch method {
            case "claudeCode.install": return ["installed": false, "installing": nil, "signedIn": false, "perPerson": true]
            case "claudeCode.signIn": return ["installed": true, "signedIn": false, "signingIn": ["url": "https://example.com/a"], "perPerson": true]
            case "claudeCode.status": installs += 1; return ["installed": .bool(installs > 1), "signedIn": false, "perPerson": true]
            default: return ["ok": true]
            }
        }
        await flow.load()
        await flow.start()
        XCTAssertTrue(flow.watching, "a download of unknown size is still a download")
        await flow.load()
        XCTAssertEqual(asked, ["claudeCode.status", "claudeCode.install", "claudeCode.status", "claudeCode.signIn"])
        XCTAssertEqual(flow.status?.url?.absoluteString, "https://example.com/a")
        await flow.leave()
        XCTAssertEqual(asked.last, "claudeCode.cancel")
    }

    func testAnOlderServerHasNoClaudePlan() async {
        let flow = ClaudePlanFlow { _, _ in throw AMFailure.unsupported }
        await flow.load()
        XCTAssertNil(flow.status); XCTAssertNil(flow.shownProblem)
    }

    // MARK: What's new

    func testTheNewsShowsOnceAndNeverOnAFirstInstall() {
        XCTAssertTrue(WhatsNew.unseen(seen: nil, current: "1.1", usedBefore: false).isEmpty, "a fresh install")
        XCTAssertEqual(WhatsNew.unseen(seen: nil, current: "1.1", usedBefore: true).map(\.version), ["1.1"], "1.0 wrote nothing down")
        XCTAssertTrue(WhatsNew.unseen(seen: "1.1", current: "1.1", usedBefore: true).isEmpty)
        XCTAssertTrue(WhatsNew.unseen(seen: nil, current: "1.0", usedBefore: true).isEmpty, "not before the version is out")
        let versions = ["1.3", "1.2", "1.1"].map { WhatsNewVersion(version: $0, intro: "", highlights: [], also: []) }
        XCTAssertEqual(WhatsNew.unseen(seen: "1.1", current: "1.3", usedBefore: true, versions: versions).map(\.version), ["1.3", "1.2"])
    }

    func testAnUpdateIsRememberedOnceShown() {
        let defaults = UserDefaults(suiteName: "whatsnew-test")!
        defaults.removePersistentDomain(forName: "whatsnew-test")
        let fresh = WhatsNewState(); fresh.launched(defaults: defaults, current: "1.1")
        XCTAssertTrue(fresh.pending.isEmpty); XCTAssertEqual(defaults.string(forKey: WhatsNew.seenKey), "1.1")
        defaults.removePersistentDomain(forName: "whatsnew-test")
        defaults.set("https://atelier.example.com", forKey: "server")
        let updated = WhatsNewState(); updated.launched(defaults: defaults, current: "1.1")
        XCTAssertEqual(updated.pending.map(\.version), ["1.1"]); XCTAssertNil(defaults.string(forKey: WhatsNew.seenKey), "kept until it was shown")
        updated.shown(defaults: defaults, current: "1.1")
        let again = WhatsNewState(); again.launched(defaults: defaults, current: "1.1")
        XCTAssertTrue(again.pending.isEmpty)
        defaults.removePersistentDomain(forName: "whatsnew-test")
    }

    // MARK: Pairing another phone

    func testThePairingCodeIsReadBackAsItWasWritten() {
        let link = PairingLink(token: "abc+/=0123456789&x", servers: ["https://atelier.example.com/a?b=c&d=é", "http://192.168.1.20:7340"])
        XCTAssertEqual(PairingLink.parse(link.text), link)
        XCTAssertNotNil(QRCodeImage.image(link.text))
    }

    func testThePhoneThatSignedInIsNamed() {
        XCTAssertEqual(PairedPhone(name: "iPhone", model: "iPhone 17 Pro", appVersion: "1.1").title(account: "Maya Lindqvist"), "Maya's iPhone")
        XCTAssertEqual(PairedPhone(name: "", model: "iPad Air", appVersion: "").title(account: ""), "iPad")
        XCTAssertEqual(PairedPhone(name: "Work phone", model: "", appVersion: "").title(account: "Maya"), "Work phone")
        XCTAssertEqual(PairedPhone(name: "iPhone", model: "iPhone 17 Pro", appVersion: "1.1").detail, "iPhone 17 Pro · Atelier 1.1")
        XCTAssertEqual(PairedPhone(name: "", model: "", appVersion: "").detail, "Signed in with the QR code.")
    }

    // MARK: Names and small things

    func testBrowsersWithTheExtensionAreNamed() {
        XCTAssertEqual(PersonalClientName.name(kind: "extension", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15) Firefox/146.0"), "Atelier for Firefox on macOS")
        XCTAssertEqual(PersonalClientName.name(kind: "extension", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/142.0 Safari/537.36"), "Atelier for Chrome on Windows")
        XCTAssertEqual(PersonalClientName.platform("firefox-extension"), "Atelier for Firefox")
    }

    func testTheTextSizeIsTheComputersShareAndUnknownIsMedium() {
        let before = ReplySize.shared.choice.rawValue
        defer { ReplySize.shared.take(before) }
        ReplySize.shared.take("l"); XCTAssertEqual(Theme.replyScale, 16.0 / 15)
        ReplySize.shared.take("xxl"); XCTAssertEqual(Theme.replyScale, 1)
    }

    func testARequestKeepsItsPlaceWhenItIsAnswered() {
        let first = AdminInspectedRequest(json: json(#"{"id":"1","method":"POST","url":"https://api.example.com:8443/v1/chat?key=x"}"#))
        XCTAssertEqual(first.shortURL, "api.example.com:8443/v1/chat"); XCTAssertEqual(first.badge.text, "…")
        let list = AdminDeveloperModel.adding(AdminInspectedRequest(json: json(#"{"id":"2"}"#)), to: [first])
        let done = AdminDeveloperModel.adding(AdminInspectedRequest(json: json(#"{"id":"1","status":200,"ms":12}"#)), to: list)
        XCTAssertEqual(done.map(\.id), ["2", "1"]); XCTAssertEqual(done[1].badge.text, "200")
    }

    // MARK: Search

    private func search(_ query: String, admin: Bool = true) -> [SettingsSearch.Result] {
        SettingsSearch.results(query, open: { admin || !$0.isAdmin }, row: { admin || !$0.admin })
    }

    func testSettingsAreFoundByNameByOtherWordsAndByPage() {
        XCTAssertEqual(search("chat font").first?.page, .general)
        XCTAssertEqual(search("dark mode").map(\.title), ["Theme"])
        XCTAssertEqual(search("DICTÉE").count, 0)
        XCTAssertEqual(search("beta").first?.title, "Update channel")
        XCTAssertTrue(search("memory sensitive").contains { $0.title == "Include sensitive topics in memory" })
        XCTAssertEqual(search("privacy").first?.title, "Privacy")
        XCTAssertTrue(search("  ").isEmpty)
    }

    func testAdminRowsAreFoundOnlyByAdmins() {
        XCTAssertTrue(search("prices").contains { $0.title == "Prices" })
        XCTAssertFalse(search("prices", admin: false).contains { $0.title == "Prices" })
        XCTAssertTrue(search("single sign-on", admin: false).allSatisfy { !$0.page.isAdmin })
    }

    func testEveryPageHasRowsAndNoRowTwice() {
        for page in SettingsPageID.allCases { XCTAssertTrue(SettingsSearch.index.contains { $0.page == page }, "\(page) has nothing to find") }
        XCTAssertEqual(Set(SettingsSearch.index.map(\.id)).count, SettingsSearch.index.count)
    }
}
