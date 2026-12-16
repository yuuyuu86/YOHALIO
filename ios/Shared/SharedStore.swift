import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

/// What the app, its intents and the widgets share through the App Group container.
/// The iCloud folder itself is only touched by the app (see CloudSync.swift).
enum SharedStore {
    static let group = "group.app.yohalio"
    private static var dir: URL {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    }
    private static var snapshotURL: URL { dir.appendingPathComponent("snapshot.json") }
    private static var pendingURL: URL { dir.appendingPathComponent("pending.json") }
    private static let lock = NSLock()

    static func snapshot() -> Snapshot {
        guard let d = try? Data(contentsOf: snapshotURL), let s = try? JSONDecoder().decode(Snapshot.self, from: d) else { return .empty }
        return s
    }
    static func saveSnapshot(_ s: Snapshot) {
        if let d = try? JSONEncoder().encode(s) { try? d.write(to: snapshotURL, options: .atomic) }
    }

    static func pending() -> [PhoneOp] {
        lock.lock(); defer { lock.unlock() }
        return readPending()
    }
    private static func readPending() -> [PhoneOp] {
        guard let d = try? Data(contentsOf: pendingURL), let p = try? JSONDecoder().decode([PhoneOp].self, from: d) else { return [] }
        return p
    }
    private static func writePending(_ p: [PhoneOp]) {
        if let d = try? JSONEncoder().encode(p) { try? d.write(to: pendingURL, options: .atomic) }
    }

    /// Queue a user action. It shows at once (merged over the snapshot) and goes to the Mac on the next sync.
    static func enqueue(_ op: PhoneOp) {
        lock.lock(); var p = readPending(); p.append(op); writePending(p); lock.unlock()
        reloadWidgets()
    }
    /// Remove the last queued op if the Mac has not taken it yet (undo).
    @discardableResult static func undoLast() -> PhoneOp? {
        lock.lock(); defer { lock.unlock() }
        var p = readPending(); guard let last = p.popLast() else { return nil }
        writePending(p); return last
    }
    /// Take back one queued op (from the pending list in Settings).
    static func remove(_ id: String) {
        lock.lock(); writePending(readPending().filter { $0.id != id }); lock.unlock()
        reloadWidgets()
    }
    /// Forget everything this iPhone holds (Mac data and queued ops); the next sync fetches the Mac's data again.
    static func resetAll() {
        lock.lock(); try? FileManager.default.removeItem(at: snapshotURL); try? FileManager.default.removeItem(at: pendingURL); lock.unlock()
        reloadWidgets()
    }
    /// Drop ops the Mac says it has applied.
    static func prune(applied: Set<String>) {
        lock.lock(); let p = readPending(); let keep = p.filter { !applied.contains($0.id) }
        if keep.count != p.count { writePending(keep) }
        lock.unlock()
    }

    static func reloadWidgets() {
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }

    // MARK: - merged view

    static func merged(_ s: Snapshot = snapshot(), _ ops: [PhoneOp] = pending()) -> [TaskView] {
        var byId: [String: TaskView] = [:]
        var order: [String] = []
        for t in s.tasks { byId[t.id] = TaskView(task: t, pending: false); order.append(t.id) }
        let today = Date().localDay
        for op in ops {
            if op.kind == .capture {
                let t = SnapshotTask(id: op.id, title: op.title ?? op.text ?? "", status: "ready", commitment: "not_required", version: 0,
                                     dueDate: op.dueDate, dueAt: nil, certainty: op.dueDate == nil ? "unknown" : "inferred",
                                     scheduledAt: op.startAt, scheduledEnd: op.endAt, todayOn: (op.today ?? false) ? today : nil,
                                     minutes: op.minutes, project: nil, projectColor: nil, source: nil, provider: "iphone", sourceUrl: nil, parentId: nil)
                byId[op.id] = TaskView(task: t, pending: true); order.append(op.id)
                continue
            }
            guard let id = op.taskId, var v = byId[id] else { continue }
            switch op.kind {
            case .accept: v.task.commitment = "accepted"; v.task.status = "ready"
            case .decline: v.task.commitment = "declined"
            case .complete: v.task.status = "completed"
            case .start: v.task.status = "in_progress"
            case .today: v.task.todayOn = today
            case .untoday: v.task.todayOn = nil
            case .capture: break
            }
            v.pending = true; byId[id] = v
        }
        return order.compactMap { byId[$0] }.filter { $0.task.commitment != "declined" }
    }

    /// Today's list, in the Mac's planned order first, then anything else picked for today.
    static func todayList(_ s: Snapshot = snapshot(), _ ops: [PhoneOp] = pending()) -> [TaskView] {
        let all = merged(s, ops)
        let day = Date().localDay
        let planned = s.day == day ? s.plan.map(\.taskId) : []
        let rank = Dictionary(uniqueKeysWithValues: planned.enumerated().map { ($1, $0) })
        return all.filter { v in
            let t = v.task
            if t.isDone { return t.todayOn == day || rank[t.id] != nil }
            return t.isActive && (t.todayOn == day || t.status == "in_progress" || rank[t.id] != nil)
        }.sorted { a, b in
            if a.task.isDone != b.task.isDone { return !a.task.isDone }
            return (rank[a.id] ?? Int.max, a.task.scheduledAt ?? .infinity) < (rank[b.id] ?? Int.max, b.task.scheduledAt ?? .infinity)
        }
    }
    static func inbox(_ s: Snapshot = snapshot(), _ ops: [PhoneOp] = pending()) -> [TaskView] {
        merged(s, ops).filter { $0.task.isCandidate }
    }
    static func planTime(_ s: Snapshot, _ taskId: String) -> String? {
        guard s.day == Date().localDay, let p = s.plan.first(where: { $0.taskId == taskId }) else { return nil }
        return "\(p.start)–\(p.end)"
    }
    /// The next calendar event (or one happening now) for the widgets.
    static func nextEvent(_ s: Snapshot = snapshot(), now: Date = Date()) -> CalEvent? {
        s.events.filter { $0.endAt > now.ms }.sorted { $0.startAt < $1.startAt }.first
    }
}
