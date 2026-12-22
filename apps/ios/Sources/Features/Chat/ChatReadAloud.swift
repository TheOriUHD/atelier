import AVFoundation
import NaturalLanguage
import SwiftUI

// Read aloud: a reply spoken by the phone's own voices, so the text goes nowhere. The same rules as
// packages/ui/src/features/chat/read-aloud.tsx.

enum SpeakableText {
    private static func replace(_ text: String, _ pattern: String, _ with: String, _ options: NSRegularExpression.Options = []) -> String {
        guard let expression = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
        return expression.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: with)
    }

    /// The text of a Markdown reply as it should be heard: no code blocks, link targets, tables' rules or markup.
    static func of(_ markdown: String) -> String {
        var text = markdown.replacingOccurrences(of: "\r\n", with: "\n")
        // A code block, closed or still open at the end.
        text = replace(text, "^[ \\t]*(```+|~~~+)[^\\n]*\\n[\\s\\S]*?(?:^[ \\t]*\\1[^\\n]*$|\\z)", "", .anchorsMatchLines)
        text = replace(text, "\\$\\$[\\s\\S]*?\\$\\$", "")
        text = replace(text, "!\\[[^\\]]*\\]\\([^)]*\\)", "")
        text = replace(text, "\\[([^\\]]+)\\]\\([^)]*\\)", "$1")
        text = replace(text, "<https?:[^>]+>|https?://\\S+", "")
        text = replace(text, "`([^`]+)`", "$1")
        text = replace(text, "^[ \\t]*(#{1,6}|>|[-*+]|\\d+[.)])[ \\t]+", "", .anchorsMatchLines)
        // The line under a table's header, and a rule across the page.
        text = replace(text, "^[ \\t]*\\|?[ \\t]*:?-{3,}.*$", "", .anchorsMatchLines)
        text = replace(text, "^[ \\t]*\\||\\|[ \\t]*$", "", .anchorsMatchLines)
        text = replace(text, "[ \\t]*\\|", ", ")
        text = replace(text, "(^|[^\\p{L}\\p{N}])(\\*\\*|__|\\*|_|~~)(?=\\S)([\\s\\S]*?\\S)\\2(?![\\p{L}\\p{N}])", "$1$3")
        text = replace(text, "<[^>]+>", "")
        // Paragraphs and list items end where a line ends: a pause between them.
        text = replace(text, "([^.!?:;,\\s])\\s*\\n+", "$1.\n")
        text = replace(text, "\\s+", " ")
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The language a text is in ("de"), or `fallback` when nothing stands out.
    static func language(of text: String, fallback: String) -> String {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(String(text.prefix(2000)))
        guard text.count >= 12, let best = recognizer.languageHypotheses(withMaximum: 1).first, best.value >= 0.5 else { return fallback }
        switch best.key {
        case .simplifiedChinese: return "zh-CN"
        case .traditionalChinese: return "zh-TW"
        case .norwegian: return "nb"
        default: return best.key.rawValue
        }
    }

    struct Voice: Equatable {
        let id: String
        let language: String
        /// 1 the ordinary one, 2 enhanced, 3 premium.
        var quality = 1
        var novelty = false
    }

    /// The best voice for a language ("de", "en-US"): its own region first, then the person's, the better voices first,
    /// never a joke voice. Nil leaves the choice to the system.
    static func pick(_ voices: [Voice], language: String, region: String?) -> Voice? {
        let wanted = language.lowercased(), base = wanted.split(separator: "-").first.map(String.init) ?? wanted
        func score(_ voice: Voice) -> Int? {
            let own = voice.language.lowercased().split(separator: "-").map(String.init)
            guard !voice.novelty, own.first == base else { return nil }
            let place = own.count > 1 ? own.last : nil
            return (own.joined(separator: "-") == wanted ? 8 : 0) + (region != nil && place == region?.lowercased() ? 4 : 0) + voice.quality
        }
        var best: (voice: Voice, score: Int)?
        for voice in voices { if let mine = score(voice), mine > (best?.score ?? -1) { best = (voice, mine) } }
        return best?.voice
    }
}

/// One reply is read at a time, across the app.
@MainActor @Observable final class ChatSpeech: NSObject, AVSpeechSynthesizerDelegate {
    static let shared = ChatSpeech()
    private(set) var speaking: String?
    @ObservationIgnored private let synthesizer = AVSpeechSynthesizer()
    /// What is being said now: the end of an earlier reply says nothing about this one.
    @ObservationIgnored private var current: ObjectIdentifier?

    override private init() { super.init(); synthesizer.delegate = self }

    func toggle(id: String, text: String) {
        if speaking == id { stop(); return }
        stop()
        let words = SpeakableText.of(text)
        guard !words.isEmpty else { return }
        let device = Locale.preferredLanguages.first ?? "en-US"
        let language = SpeakableText.language(of: words, fallback: device)
        let utterance = AVSpeechUtterance(string: words)
        utterance.voice = Self.voice(for: language) ?? AVSpeechSynthesisVoice(language: language)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        speaking = id
        current = ObjectIdentifier(utterance)
        synthesizer.speak(utterance)
    }

    func stop() {
        guard speaking != nil else { return }
        current = nil
        speaking = nil
        synthesizer.stopSpeaking(at: .immediate)
    }

    private static func voice(for language: String) -> AVSpeechSynthesisVoice? {
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { !$0.voiceTraits.contains(.isPersonalVoice) }.map {
            SpeakableText.Voice(id: $0.identifier, language: $0.language, quality: $0.quality == .premium ? 3 : $0.quality == .enhanced ? 2 : 1, novelty: $0.voiceTraits.contains(.isNoveltyVoice))
        }
        return SpeakableText.pick(voices, language: language, region: Locale.current.region?.identifier).flatMap { AVSpeechSynthesisVoice(identifier: $0.id) }
    }

    private func ended(_ utterance: ObjectIdentifier) {
        guard utterance == current else { return }
        current = nil
        speaking = nil
        // Music that was playing goes on.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in ended(done) }
    }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in ended(done) }
    }
}

struct ChatReadAloudButton: View {
    let id: String
    let text: String
    var body: some View {
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let speaking = ChatSpeech.shared.speaking == id
            Button { ChatSpeech.shared.toggle(id: id, text: text) } label: { Image(systemName: speaking ? "stop.fill" : "speaker.wave.2") }
                .accessibilityLabel(speaking ? "Stop reading" : "Read aloud")
        }
    }
}
