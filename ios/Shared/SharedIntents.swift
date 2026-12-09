import Foundation
import AppIntents
import ActivityKit

/// The task being worked on, shown on the Lock Screen and in the Dynamic Island.
struct FocusAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var startedAt: Date
        var endsAt: Date?
        var next: String?
    }
    var taskId: String
    var title: String
    var project: String?
}

/// Tick a task done from a widget or the Live Activity. Queued in the App Group; the app passes it to the Mac.
struct CompleteTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "タスクを完了"
    static var isDiscoverable = false
    @Parameter(title: "タスクID") var taskId: String
    init() {}
    init(taskId: String) { self.taskId = taskId }
    func perform() async throws -> some IntentResult {
        SharedStore.enqueue(.make(.complete, taskId: taskId))
        for a in Activity<FocusAttributes>.activities where a.attributes.taskId == taskId {
            await a.end(nil, dismissalPolicy: .immediate)
        }
        return .result()
    }
}
