import Foundation
import SwiftUI
import ActivityKit
import BackgroundTasks
import UIKit

@MainActor
final class AppModel: ObservableObject {
    @Published var snapshot = SharedStore.snapshot()
    @Published var pending = SharedStore.pending()
    @Published var linked = CloudSync.isLinked
    @Published var syncing = false
    @Published var lastSync: Date?
    @Published var syncError: String?
    @Published var showCapture = false
    @Published var captureVoice = false
    @Published var toast: String? { didSet { if toast == nil { toastUndo = false } } }
    @Published var toastUndo = false
    @Published var seenRejected: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "yohalio.seenRejected") ?? [])
    private var watcher: NSMetadataQuery?
    private var ticker: Timer?

    var rejected: [RejectedOp] { (snapshot.rejected ?? []).filter { !seenRejected.contains($0.id) } }
    func dismissRejected() {
        seenRejected.formUnion((snapshot.rejected ?? []).map(\.id))
        UserDefaults.standard.set(Array(seenRejected.suffix(300)), forKey: "yohalio.seenRejected")
    }

    /// While the app is open: sync as soon as iCloud brings a new mac.json, plus a light 30 s tick.
    func startWatching() {
        stopWatching()
        if CloudSync.iCloudAvailable {
            let q = NSMetadataQuery()
            q.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
            q.predicate = NSPredicate(format: "%K == %@", NSMetadataItemFSNameKey, "mac.json")
            let onChange: (Notification) -> Void = { [weak self] _ in Task { @MainActor in await self?.sync() } }
            NotificationCenter.default.addObserver(forName: .NSMetadataQueryDidUpdate, object: q, queue: .main, using: onChange)
            q.start(); watcher = q
        }
        ticker = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in Task { @MainActor in await self?.sync() } }
    }
    func stopWatching() {
        if let q = watcher { q.stop(); NotificationCenter.default.removeObserver(self, name: .NSMetadataQueryDidUpdate, object: q) }
        watcher = nil; ticker?.invalidate(); ticker = nil
    }

    var today: [TaskView] { SharedStore.todayList(snapshot, pending) }
    var inbox: [TaskView] { SharedStore.inbox(snapshot, pending) }
    var all: [TaskView] { SharedStore.merged(snapshot, pending) }

    func reloadLocal() { snapshot = SharedStore.snapshot(); pending = SharedStore.pending() }

    func sync() async {
        if syncing { return }
        reloadLocal()
        guard CloudSync.isLinked else { linked = false; return }
        syncing = true; defer { syncing = false }
        do {
            let s = try await Task.detached { try CloudSync.sync() }.value
            snapshot = s; pending = SharedStore.pending(); lastSync = Date(); syncError = nil
            await refreshFocus()
            Notifier.refresh(s, today: today)
        } catch { syncError = error.localizedDescription; reloadLocal() }
    }

    func act(_ kind: OpKind, _ t: SnapshotTask) {
        SharedStore.enqueue(.make(kind, taskId: t.id))
        reloadLocal(); say(kind)
        switch kind {
        case .complete: Haptics.success(); Task { await endFocus(t.id) }
        case .start: Haptics.impact(.medium); Task { await startFocus(t) }
        default: Haptics.impact(.light)
        }
        Task { await sync() }
    }

    /// Same as act, without its own haptic (the caller already gave one at the moment of the swipe).
    func actQuiet(_ kind: OpKind, _ t: SnapshotTask) {
        SharedStore.enqueue(.make(kind, taskId: t.id)); reloadLocal(); say(kind)
        Task { await sync() }
    }
    /// Take back one op that has not reached the Mac yet.
    func discard(_ op: PhoneOp) {
        SharedStore.remove(op.id); reloadLocal(); Haptics.impact(.light)
        Task { await sync() }
    }
    /// Forget this iPhone's copy and fetch the Mac's data again.
    func resetLocal() async {
        for a in Activity<FocusAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        SharedStore.resetAll(); Notifier.clearAll()
        UserDefaults.standard.removeObject(forKey: "yohalio.seenRejected"); seenRejected = []
        reloadLocal(); toast = "この iPhone のデータを消しました"
        await sync()
    }

    /// For screens that show their own confirmation (Inbox): no toast.
    func actSilent(_ kind: OpKind, _ t: SnapshotTask) {
        SharedStore.enqueue(.make(kind, taskId: t.id)); reloadLocal()
        Task { await sync() }
    }

    private func say(_ kind: OpKind) {
        let m: String
        switch kind {
        case .accept: m = "タスクに追加しました"; case .decline: m = "入れないにしました"; case .complete: m = "完了にしました"
        case .start: m = "開始しました"; case .today: m = "今日やるに入れました"; case .untoday: m = "今日やるから外しました"
        default: m = "記録しました"
        }
        withAnimation { toast = m; toastUndo = true }
    }

    func capture(_ op: PhoneOp) {
        SharedStore.enqueue(op); reloadLocal()
        Haptics.success()
        toast = op.today == true ? "今日やるに追加しました" : "追加しました"; toastUndo = true
        Task { await sync() }
    }

    func undo() {
        if SharedStore.undoLast() != nil { reloadLocal(); toast = "取り消しました"; Task { await sync() } }
        else { toast = "Mac に反映済みのため取り消せません" }
    }


    // MARK: Live Activity — the task being worked on, on the Lock Screen and Dynamic Island.

    func startFocus(_ t: SnapshotTask) async {
        guard Prefs.bool(Prefs.liveActivity, default: true), ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        for a in Activity<FocusAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        let ends = t.minutes.map { Date().addingTimeInterval(Double($0) * 60) }
        let next = today.first { !$0.task.isDone && $0.id != t.id }?.task.title
        let state = FocusAttributes.ContentState(startedAt: Date(), endsAt: ends, next: next)
        _ = try? Activity.request(attributes: FocusAttributes(taskId: t.id, title: t.title, project: t.project),
                                  content: .init(state: state, staleDate: ends?.addingTimeInterval(3600)))
    }
    func endFocus(_ taskId: String) async {
        for a in Activity<FocusAttributes>.activities where a.attributes.taskId == taskId { await a.end(nil, dismissalPolicy: .immediate) }
    }
    /// Keep the Live Activity honest: end it when the task was finished elsewhere (on the Mac or a widget).
    func refreshFocus() async {
        let done = Set(all.filter { $0.task.isDone }.map(\.id))
        for a in Activity<FocusAttributes>.activities where done.contains(a.attributes.taskId) { await a.end(nil, dismissalPolicy: .immediate) }
    }

    // MARK: Background refresh (iOS decides when; nothing runs on a fixed clock)

    static let refreshId = "app.yohalio.ios.refresh"
    static func registerBackground() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshId, using: nil) { task in
            scheduleBackground()
            let work = Task.detached { _ = try? CloudSync.sync() }
            task.expirationHandler = { work.cancel() }
            Task { _ = await work.value; task.setTaskCompleted(success: true) }
        }
    }
    static func scheduleBackground() {
        let r = BGAppRefreshTaskRequest(identifier: refreshId)
        r.earliestBeginDate = Date().addingTimeInterval(15 * 60)
        try? BGTaskScheduler.shared.submit(r)
    }
}
