import SwiftUI

@main
struct YOHALIOApp: App {
    @StateObject private var model = AppModel()
    @StateObject private var router = LaunchRouter.shared
    @Environment(\.scenePhase) private var phase

    init() {
        AppModel.registerBackground()
        #if DEBUG
        // Simulator testing only: link a local folder without the picker (`-linkFolder /path`).
        if let i = CommandLine.arguments.firstIndex(of: "-linkFolder"), i + 1 < CommandLine.arguments.count {
            try? CloudSync.link(folder: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .tint(.primary)
                .onOpenURL { url in
                    switch url.host {
                    case "capture": router.route = .capture
                    case "voice": router.route = .voice
                    case "inbox": router.route = .inbox
                    default: router.route = .today
                    }
                }
                .onChange(of: router.route) { _, r in
                    if r == .voice || r == .capture { model.captureVoice = r == .voice; model.showCapture = true }
                }
                .onAppear {
                    let r = router.route
                    if r == .voice || r == .capture { model.captureVoice = r == .voice; model.showCapture = true }
                }
        }
        .onChange(of: phase) { _, p in
            if p == .active { model.startWatching(); Task { await model.sync() } }
            if p == .background { model.stopWatching(); AppModel.scheduleBackground() }
        }
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @ObservedObject var router = LaunchRouter.shared
    @State private var tab = 0
    @AppStorage("yohalio.onboarded") private var onboarded = false
    @AppStorage(Prefs.appearance) private var appearance = "system"

    var body: some View {
        TabView(selection: $tab) {
            Tab("今日", systemImage: "sun.max", value: 0) { TodayView() }
            Tab("Inbox", systemImage: "tray", value: 1) { InboxView() }.badge(model.inbox.count)
            Tab("カレンダー", systemImage: "calendar", value: 2) { CalendarView() }
            Tab("設定", systemImage: "gearshape", value: 3) { SettingsView() }
        }
        .overlay(alignment: .bottomTrailing) {
            if tab < 3 { CaptureButton().padding(.trailing, 20).padding(.bottom, 64) }
        }
        .overlay(alignment: .top) { ToastView() }
        .sheet(isPresented: $model.showCapture, onDismiss: { router.route = .none }) {
            CaptureSheet(startVoice: model.captureVoice).presentationDetents([.medium, .large])
        }
        .onChange(of: router.route) { _, r in
            if r == .inbox { tab = 1 } else if r == .today { tab = 0 }
        }
        .fullScreenCover(isPresented: Binding(get: { !onboarded }, set: { onboarded = !$0 })) { OnboardingView(done: { onboarded = true }) }
        .preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
    }
}

struct CaptureButton: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        Button {
            model.captureVoice = false; model.showCapture = true
        } label: {
            Image(systemName: "plus").font(.title2.weight(.semibold)).foregroundStyle(Color(uiColor: .systemBackground))
                .frame(width: 56, height: 56).background(Circle().fill(Color.primary))
        }
        .simultaneousGesture(LongPressGesture(minimumDuration: 0.35).onEnded { _ in
            Haptics.impact(.medium)
            model.captureVoice = true; model.showCapture = true
        })
        .accessibilityLabel("追加。長押しで話して追加")
        .shadow(color: .black.opacity(0.15), radius: 8, y: 3)
    }
}

struct ToastView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if let t = model.toast {
            // Undo lives here now: right after an action, while it has not reached the Mac yet.
            HStack(spacing: 14) {
                Text(t).font(.subheadline.weight(.medium))
                if model.toastUndo && !model.pending.isEmpty {
                    Button("取り消す") { withAnimation { model.toast = nil }; model.undo() }
                        .font(.subheadline.weight(.bold))
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(Capsule().fill(.regularMaterial)).padding(.top, 8)
            .transition(.move(edge: .top).combined(with: .opacity))
            .task(id: t) { try? await Task.sleep(for: .seconds(model.toastUndo ? 4 : 2)); withAnimation { model.toast = nil } }
        }
    }
}
