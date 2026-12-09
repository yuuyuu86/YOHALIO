import WidgetKit
import SwiftUI
import AppIntents
import ActivityKit

@main
struct YohalioWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        CaptureControl()
        FocusLiveActivity()
    }
}

// MARK: - Today (home + lock screen)

struct TodayEntry: TimelineEntry {
    let date: Date
    let tasks: [TaskView]
    let event: CalEvent?
    let inbox: Int
    let snapshot: Snapshot
}

struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry { TodayEntry(date: Date(), tasks: [], event: nil, inbox: 0, snapshot: .empty) }
    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) { completion(entry(Date())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        // Re-render when the next event starts/ends so "次の予定" moves on without the app.
        let now = Date(); let s = SharedStore.snapshot()
        var stops = s.events.flatMap { [Date(ms: $0.startAt), Date(ms: $0.endAt)] }.filter { $0 > now }.sorted().prefix(6).map { $0 }
        stops.insert(now, at: 0)
        completion(Timeline(entries: stops.map { entry($0) }, policy: .after(now.addingTimeInterval(30 * 60))))
    }
    private func entry(_ d: Date) -> TodayEntry {
        let s = SharedStore.snapshot(); let p = SharedStore.pending()
        return TodayEntry(date: d, tasks: SharedStore.todayList(s, p).filter { !$0.task.isDone }, event: SharedStore.nextEvent(s, now: d), inbox: SharedStore.inbox(s, p).count, snapshot: s)
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "today", provider: TodayProvider()) { e in
            TodayWidgetView(e: e).containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("今日")
        .description("今日やることと次の予定。チェックで完了にできます。")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) var family
    let e: TodayEntry
    var body: some View {
        switch family {
        case .accessoryInline:
            if let ev = e.event { Text("\(hm(ev.startAt)) \(ev.title)") } else { Text("今日 残り\(e.tasks.count)件") }
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) { Text("\(e.tasks.count)").font(.title2.bold()); Text("残り").font(.caption2) }
            }.widgetURL(URL(string: "yohalio://today"))
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                if let ev = e.event { Text("\(hm(ev.startAt)) \(ev.title)").font(.headline).lineLimit(1) }
                ForEach(e.tasks.prefix(e.event == nil ? 3 : 2)) { v in Text("・" + v.task.title).lineLimit(1) }
                if e.tasks.isEmpty && e.event == nil { Text("今日やることはありません") }
            }.widgetURL(URL(string: "yohalio://today"))
        default:
            home
        }
    }
    private var limit: Int { family == .systemSmall ? 3 : family == .systemMedium ? 3 : 8 }
    private var home: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("今日").font(.headline)
                Spacer()
                if e.inbox > 0 { Link(destination: URL(string: "yohalio://inbox")!) { Label("\(e.inbox)", systemImage: "tray").font(.caption) } }
                Link(destination: URL(string: "yohalio://voice")!) { Image(systemName: "mic.fill").font(.caption) }
            }
            if let ev = e.event, family != .systemSmall {
                Text("\(hm(ev.startAt)) \(ev.title)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            if e.tasks.isEmpty { Spacer(); Text("やることはありません").font(.caption).foregroundStyle(.secondary); Spacer() }
            ForEach(e.tasks.prefix(limit)) { v in
                HStack(spacing: 6) {
                    Button(intent: CompleteTaskIntent(taskId: v.id)) { Image(systemName: "circle") }.buttonStyle(.plain)
                    Text(v.task.title).font(.caption).lineLimit(1)
                    Spacer(minLength: 0)
                    if family != .systemSmall, let t = SharedStore.planTime(e.snapshot, v.id) { Text(t).font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                }
            }
            Spacer(minLength: 0)
        }
    }
}

// MARK: - Control Center / Lock Screen / Action button control

struct CaptureControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.yohalio.capture") {
            ControlWidgetButton(action: OpenURLIntent(URL(string: "yohalio://voice")!)) {
                Label("YOHALIOに話す", systemImage: "mic.circle")
            }
        }
        .displayName("YOHALIOに話して追加")
        .description("話した内容をタスクにします")
    }
}

// MARK: - Live Activity: what you're working on now

struct FocusLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FocusAttributes.self) { ctx in
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("作業中").font(.caption).foregroundStyle(.secondary)
                    Text(ctx.attributes.title).font(.headline).lineLimit(2)
                    if let n = ctx.state.next { Text("次: \(n)").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 6) {
                    timer(ctx.state).font(.title3.monospacedDigit())
                    Button(intent: CompleteTaskIntent(taskId: ctx.attributes.taskId)) { Label("完了", systemImage: "checkmark") }
                        .buttonStyle(.borderedProminent).tint(.primary)
                }
            }
            .padding(16)
            .activityBackgroundTint(Color(.systemBackground))
        } dynamicIsland: { ctx in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Image(systemName: "circle.dashed").padding(.leading, 4) }
                DynamicIslandExpandedRegion(.trailing) { timer(ctx.state).monospacedDigit().padding(.trailing, 4) }
                DynamicIslandExpandedRegion(.center) { Text(ctx.attributes.title).font(.headline).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        if let n = ctx.state.next { Text("次: \(n)").font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                        Spacer()
                        Button(intent: CompleteTaskIntent(taskId: ctx.attributes.taskId)) { Label("完了", systemImage: "checkmark") }.tint(.white)
                    }
                }
            } compactLeading: {
                Image(systemName: "circle.dashed")
            } compactTrailing: {
                timer(ctx.state).monospacedDigit().frame(maxWidth: 52)
            } minimal: {
                Image(systemName: "circle.dashed")
            }
        }
    }
    @ViewBuilder private func timer(_ s: FocusAttributes.ContentState) -> some View {
        if let end = s.endsAt, end > Date() { Text(timerInterval: Date()...end, countsDown: true) }
        else { Text(s.startedAt, style: .timer) }
    }
}
