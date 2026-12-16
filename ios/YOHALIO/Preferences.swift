import SwiftUI
import UserNotifications

/// Settings kept on this iPhone (not synced to the Mac).
enum Prefs {
    static let haptics = "yohalio.haptics"            // Bool, default on
    static let liveActivity = "yohalio.liveActivity"  // Bool, default on
    static let appearance = "yohalio.appearance"      // "system" | "light" | "dark"
    static let notifyMorning = "yohalio.notifyMorning"
    static let notifyStart = "yohalio.notifyStart"
    static let lastMorningDay = "yohalio.lastMorningDay"

    static func bool(_ key: String, default d: Bool) -> Bool {
        UserDefaults.standard.object(forKey: key) == nil ? d : UserDefaults.standard.bool(forKey: key)
    }
    static var colorScheme: ColorScheme? {
        switch UserDefaults.standard.string(forKey: appearance) {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }
}

/// Every vibration in the app goes through here so the setting can turn them all off.
enum Haptics {
    private static var on: Bool { Prefs.bool(Prefs.haptics, default: true) }
    static func success() { if on { UINotificationFeedbackGenerator().notificationOccurred(.success) } }
    static func impact(_ s: UIImpactFeedbackGenerator.FeedbackStyle, intensity: CGFloat = 1) {
        if on { UIImpactFeedbackGenerator(style: s).impactOccurred(intensity: intensity) }
    }
    static func select() { if on { UISelectionFeedbackGenerator().selectionChanged() } }
}

/// Local notifications only (no server): built from the Mac's snapshot after each sync.
enum Notifier {
    private static let startPrefix = "yh.start."
    static func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Called after every sync: today's plan arrived (once a day) and reminders 5 minutes before things start.
    static func refresh(_ s: Snapshot, today: [TaskView]) {
        let center = UNUserNotificationCenter.current()
        let now = Date()

        if Prefs.bool(Prefs.notifyMorning, default: false), s.day == now.localDay,
           UserDefaults.standard.string(forKey: Prefs.lastMorningDay) != s.day {
            UserDefaults.standard.set(s.day, forKey: Prefs.lastMorningDay)
            let open = today.filter { !$0.task.isDone }
            let c = UNMutableNotificationContent()
            c.title = "今日の計画が届きました"
            c.body = open.isEmpty ? "今日やることはありません" : "\(open.count)件。最初は「\(open[0].task.title)」"
            center.add(UNNotificationRequest(identifier: "yh.morning.\(s.day)", content: c, trigger: nil))
        }

        center.getPendingNotificationRequests { reqs in
            center.removePendingNotificationRequests(withIdentifiers: reqs.map(\.identifier).filter { $0.hasPrefix(startPrefix) })
            guard Prefs.bool(Prefs.notifyStart, default: false) else { return }
            var items: [(String, String, Double)] = s.events.map { ($0.id, $0.title, $0.startAt) }
            let base = Calendar.current.startOfDay(for: now).timeIntervalSince1970 * 1000
            if s.day == now.localDay {
                for p in s.plan {
                    let hm = p.start.split(separator: ":").compactMap { Double($0) }
                    if hm.count == 2 { items.append((p.taskId, p.title, base + (hm[0] * 60 + hm[1]) * 60_000)) }
                }
            }
            for (id, title, start) in items {
                let fire = Date(ms: start - 5 * 60_000)
                guard fire > now, fire < now.addingTimeInterval(36 * 3600) else { continue }
                let c = UNMutableNotificationContent()
                c.title = "5分後に開始"; c.body = title; c.sound = .default
                let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
                center.add(UNNotificationRequest(identifier: startPrefix + id, content: c,
                                                 trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)))
            }
        }
    }

    static func clearAll() {
        UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
    }
}

/// What this iPhone has done that the Mac has not picked up yet; each can be taken back.
struct PendingListView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        List {
            if model.pending.isEmpty {
                Text("Mac に届いていない操作はありません").foregroundStyle(.secondary)
            } else {
                Section {
                    ForEach(model.pending.reversed()) { op in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(label(op)).lineLimit(2)
                            Text(Date(ms: op.at).formatted(.dateTime.month().day().hour().minute().locale(Locale(identifier: "ja_JP"))))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        .swipeActions {
                            Button(role: .destructive) { model.discard(op) } label: { Label("取り消す", systemImage: "arrow.uturn.backward") }
                        }
                    }
                } footer: {
                    Text("左にスワイプで取り消せます。Mac が起きていれば、次の同期で反映されます。")
                }
            }
        }
        .navigationTitle("未反映の操作")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.sync() }
    }
    private func label(_ op: PhoneOp) -> String {
        if op.kind == .capture { return "追加: \(op.title ?? op.text ?? "")" }
        let title = op.taskId.flatMap { id in model.all.first { $0.id == id }?.task.title } ?? "タスク"
        switch op.kind {
        case .accept: return "Inbox から追加: \(title)"
        case .decline: return "入れない: \(title)"
        case .complete: return "完了: \(title)"
        case .start: return "開始: \(title)"
        case .today: return "今日やるに入れる: \(title)"
        case .untoday: return "今日から外す: \(title)"
        case .capture: return title
        }
    }
}
