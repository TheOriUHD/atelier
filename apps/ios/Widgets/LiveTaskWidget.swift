import ActivityKit
import SwiftUI
import WidgetKit

@main struct AtelierWidgets: WidgetBundle {
    var body: some Widget {
        MadeWidget()
        LiveTaskWidget()
    }
}

/// A chat at work, on the lock screen and in the Dynamic Island.
struct LiveTaskWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveTask.self) { context in
            LiveTaskCard(task: context.attributes, state: context.state, stale: context.isStale)
                .activityBackgroundTint(Theme.background)
                .widgetURL(context.attributes.link)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { AtelierMark(size: 24).padding(.leading, 8).padding(.top, 3) }
                DynamicIslandExpandedRegion(.trailing) { LiveTaskTime(task: context.attributes, state: context.state, stale: context.isStale).font(.footnote).foregroundStyle(Theme.inkMuted).padding(.trailing, 8).padding(.top, 3) }
                // Under the camera, where there is room for a title.
                DynamicIslandExpandedRegion(.bottom) {
                    // The island grows to 160 points and no further: with two lines for the step, every gap counts.
                    VStack(alignment: .leading, spacing: 1) {
                        Text(context.attributes.title).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1).minimumScaleFactor(0.85)
                        LiveTaskProgress(state: context.state, stale: context.isStale, spacing: 5)
                    }
                    // Clear of the island's round corners.
                    .padding(.horizontal, 8).padding(.bottom, 8)
                }
            } compactLeading: {
                AtelierMark(size: 20)
            } compactTrailing: {
                LiveTaskBadge(state: context.state)
            } minimal: {
                LiveTaskBadge(state: context.state)
            }
            .widgetURL(context.attributes.link)
            .keylineTint(Theme.clay)
        }
    }
}

struct LiveTaskCard: View {
    let task: LiveTask
    let state: LiveTask.ContentState
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                AtelierMark(size: 22)
                Text(task.title).font(.footnote).foregroundStyle(Theme.inkMuted).lineLimit(1).minimumScaleFactor(0.85)
                Spacer(minLength: 4)
                LiveTaskTime(task: task, state: state, stale: stale).font(.footnote).foregroundStyle(Theme.inkMuted)
            }
            LiveTaskProgress(state: state, stale: stale)
        }
        .padding(16)
        .accessibilityElement(children: .combine)
    }
}

/// What it does right now, large; under it the task that belongs to, and how much of its list is done.
struct LiveTaskProgress: View {
    let state: LiveTask.ContentState
    let stale: Bool
    var spacing: CGFloat = 8

    var body: some View {
        let words = stale || state.isOver ? .init() : state.words()
        VStack(alignment: .leading, spacing: spacing) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if !stale || state.isOver, let symbol = state.symbol { Image(systemName: symbol).foregroundStyle(state.color) }
                Text(stale && !state.isOver ? "Open Atelier to see how it stands" : words.step ?? state.line)
                    .foregroundStyle(Theme.ink).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
            .font(.subheadline.weight(.semibold))
            if words.task != nil || state.steps != nil {
                HStack(spacing: 8) {
                    if let task = words.task { Text(task).lineLimit(1) }
                    Spacer(minLength: 0)
                    if let steps = state.steps { Text(steps).monospacedDigit().layoutPriority(1) }
                }
                .font(.footnote).foregroundStyle(Theme.inkSecondary)
            }
            if state.total > 1 { ProgressView(value: Double(min(state.done, state.total)), total: Double(state.total)).tint(state.phase == "working" ? Theme.clay : state.color) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct LiveTaskTime: View {
    let task: LiveTask
    let state: LiveTask.ContentState
    let stale: Bool
    var body: some View {
        // It counts by itself; once it ended there is nothing to count.
        if !state.isOver, !stale { Text(timerInterval: task.started...task.started.addingTimeInterval(8 * 3600), countsDown: false).monospacedDigit().multilineTextAlignment(.trailing).frame(maxWidth: 64, alignment: .trailing) }
    }
}

private struct LiveTaskBadge: View {
    let state: LiveTask.ContentState
    var body: some View {
        if let symbol = state.symbol { Image(systemName: symbol).foregroundStyle(state.color) }
        else if state.total > 1 { Text("\(min(state.done, state.total))/\(state.total)").font(.caption2.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.clayBright) }
        else { Image(systemName: state.doingSymbol).foregroundStyle(Theme.clayBright) }
    }
}

extension LiveTask.ContentState {
    /// The colours of the dots in the list: yellow needs the person, blue is finished.
    var color: Color { phase == "waiting" ? Theme.waiting : phase == "done" ? Theme.finished : phase == "failed" ? Theme.danger : Theme.clay }
    var symbol: String? { phase == "waiting" ? "questionmark.circle.fill" : phase == "done" ? "checkmark.circle.fill" : phase == "failed" ? "exclamationmark.circle.fill" : nil }
}

#Preview("Lock screen", as: .content, using: LiveTask(session: "s", title: "Compare three heat pumps", started: .now)) {
    LiveTaskWidget()
} contentStates: {
    LiveTask.ContentState(phase: "working", done: 2, total: 5, doing: "web")
    LiveTask.ContentState(phase: "waiting", done: 3, total: 5, doing: "run")
    LiveTask.ContentState(phase: "done", done: 5, total: 5, doing: nil)
}
