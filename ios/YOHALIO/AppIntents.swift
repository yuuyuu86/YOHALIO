import Foundation
import AppIntents

/// 「YOHALIO に追加」: Siri, Shortcuts and the Action button. Runs without opening the app.
struct AddTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "YOHALIOに追加"
    static var description = IntentDescription("話した内容をタスクにして Mac の YOHALIO に送ります。")
    static var openAppWhenRun = false

    @Parameter(title: "内容", requestValueDialog: "何を追加しますか?")
    var text: String

    static var parameterSummary: some ParameterSummary { Summary("\(\.$text) を YOHALIO に追加") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return .result(dialog: "内容が空でした") }
        let p = await CaptureParser.parse(s)
        SharedStore.enqueue(p.op(text: s))
        _ = try? CloudSync.sync()   // best effort; otherwise it goes on the next sync
        var when = ""
        if let d = p.startAt { when = "(\(hm(d.ms)))" } else if p.today { when = "(今日)" } else if p.dueDate != nil { when = "(\(p.dueDate!))" }
        return .result(dialog: "「\(p.title)」\(when)を追加しました")
    }
}

/// Opens straight into voice capture (for the Action button / Control Center when you'd rather talk to the app).
struct VoiceCaptureIntent: AppIntent {
    static var title: LocalizedStringResource = "YOHALIOに話して追加"
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        LaunchRouter.shared.route = .voice
        return .result()
    }
}

struct YohalioShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AddTaskIntent(), phrases: ["\(.applicationName)に追加", "\(.applicationName)にメモ", "Add to \(.applicationName)"],
                    shortTitle: "タスクを追加", systemImageName: "plus.circle")
        AppShortcut(intent: VoiceCaptureIntent(), phrases: ["\(.applicationName)に話す"],
                    shortTitle: "話して追加", systemImageName: "mic")
    }
}

@MainActor
final class LaunchRouter: ObservableObject {
    static let shared = LaunchRouter()
    enum Route: Equatable { case none, voice, capture, inbox, today }
    @Published var route: Route = .none
}
