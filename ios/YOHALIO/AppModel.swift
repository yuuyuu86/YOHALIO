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
    @Published var toast: String?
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
        } catch { syncError = error.localizedDescription; reloadLocal() }
    }

    func act(_ kind: OpKind, _ t: SnapshotTask) {
        SharedStore.enqueue(.make(kind, taskId: t.id))
        reloadLocal()
        let gen = UINotificationFeedbackGenerator()
        switch kind {
        case .complete: gen.notificationOccurred(.success); Task { await endFocus(t.id) }
        case .start: UIImpactFeedbackGenerator(style: .medium).impactOccurred(); Task { await startFocus(t) }
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
        Task { await sync() }
    }

    func capture(_ op: PhoneOp) {
        SharedStore.enqueue(op); reloadLocal()
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        toast = op.today == true ? "今日やるに追加しました" : "追加しました"
        Task { await sync() }
    }

    func undo() {
        if SharedStore.undoLast() != nil { reloadLocal(); toast = "取り消しました"; Task { await sync() } }
        else { toast = "Mac に反映済みのため取り消せません" }
    }


    // MARK: Live Activity — the task being worked on, on the Lock Screen and Dynamic Island.

    func startFocus(_ t: SnapshotTask) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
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
