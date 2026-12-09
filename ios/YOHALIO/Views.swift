import SwiftUI
import UniformTypeIdentifiers

// MARK: - Today

struct TodayView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        NavigationStack {
            List {
                Section { SyncLine() }
                if let e = SharedStore.nextEvent(model.snapshot) {
                    Section("次の予定") {
                        HStack {
                            Text((Calendar.current.isDateInToday(Date(ms: e.startAt)) ? "" : Date(ms: e.startAt).formatted(.dateTime.month().day().locale(Locale(identifier: "ja_JP"))) + " ") + "\(hm(e.startAt))–\(hm(e.endAt))").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                            Text(e.title).lineLimit(1)
                        }
                    }
                }
                let open = model.today.filter { !$0.task.isDone }
                let done = model.today.filter { $0.task.isDone }
                Section(open.isEmpty ? "今日やること" : "今日やること \(open.count)件") {
                    if open.isEmpty {
                        Text(model.inbox.isEmpty ? "今日やることはありません" : "Inbox に \(model.inbox.count)件 届いています").foregroundStyle(.secondary)
                    }
                    ForEach(open) { v in TaskRow(v: v, time: SharedStore.planTime(model.snapshot, v.id)) }
                }
                if !done.isEmpty {
                    Section("完了 \(done.count)件") { ForEach(done) { v in TaskRow(v: v, time: nil) } }
                }
            }
            .navigationTitle(todayTitle)
            .refreshable { await model.sync() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Image("Symbol").resizable().scaledToFit().frame(width: 22, height: 22).accessibilityLabel("YOHALIO")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { model.undo() } label: { Image(systemName: "arrow.uturn.backward") }
                        .disabled(model.pending.isEmpty).accessibilityLabel("取り消す")
                }
            }
        }
    }
    private var todayTitle: String {
        let f = DateFormatter(); f.locale = Locale(identifier: "ja_JP"); f.dateFormat = "M月d日(E)"; return f.string(from: Date())
    }
}

struct TaskRow: View {
    @EnvironmentObject var model: AppModel
    let v: TaskView
    let time: String?
    var body: some View {
        let t = v.task
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Button { if !t.isDone { model.act(.complete, t) } } label: {
                Image(systemName: t.isDone ? "checkmark.circle.fill" : "circle").font(.title3)
                    .foregroundStyle(t.isDone ? Tone.success : .secondary)
            }.buttonStyle(.plain).accessibilityLabel(t.isDone ? "完了済み" : "完了にする")
            VStack(alignment: .leading, spacing: 3) {
                Text(t.title).strikethrough(t.isDone).foregroundStyle(t.isDone ? .secondary : .primary)
                HStack(spacing: 8) {
                    if t.status == "in_progress" { Label("作業中", systemImage: "play.fill").labelStyle(.titleAndIcon) }
                    if let time { Text(time).monospacedDigit() }
                    else if let s = t.scheduledAt { Text(hm(s)).monospacedDigit() }
                    if let m = t.minutes { Text("\(m)分") }
                    if let d = dueLabel(t) { Text(d).foregroundStyle(d.hasPrefix("期限切れ") ? Tone.danger : .secondary) }
                    if let p = t.project { HStack(spacing: 4) { Circle().fill(Tone.project(t.projectColor)).frame(width: 6, height: 6); Text(p) } }
                    if v.pending { Image(systemName: "icloud.and.arrow.up").accessibilityLabel("Mac に未反映") }
                }.font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .swipeActions(edge: .leading) {
            if !t.isDone && t.status != "in_progress" && t.isActive {
                Button { model.act(.start, t) } label: { Label("始める", systemImage: "play.fill") }.tint(.primary)
            }
        }
        .swipeActions(edge: .trailing) {
            if !t.isDone && t.isActive {
                Button { model.act(.untoday, t) } label: { Label("今日から外す", systemImage: "minus.circle") }.tint(.gray)
            }
        }
    }
}

struct SyncLine: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        HStack(spacing: 8) {
            if model.syncing { ProgressView().controlSize(.small) }
            else { Image(systemName: model.syncError == nil ? "checkmark.icloud" : "exclamationmark.icloud").foregroundStyle(model.syncError == nil ? Color.secondary : Tone.warning) }
            Text(line).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        }
    }
    private var line: String {
        if !model.linked { return "Mac と未連携(この iPhone の中だけで保存)" }
        if let e = model.syncError { return e }
        let g = model.snapshot.generatedAt
        let mac = g > 0 ? "Mac の更新 \(Date(ms: g).formatted(Date.RelativeFormatStyle(presentation: .named, locale: Locale(identifier: "ja_JP"))))" : "Mac からのデータ待ち"
        return model.pending.isEmpty ? mac : "\(mac) ・ 未反映 \(model.pending.count)件"
    }
}

// MARK: - Inbox: one request at a time, swipe right to add, left to leave out, down for later.

struct InboxView: View {
    @EnvironmentObject var model: AppModel
    @State private var later: Set<String> = []
    @State private var drag: CGSize = .zero

    var body: some View {
        NavigationStack {
            let items = model.inbox.filter { !later.contains($0.id) }
            VStack(spacing: 20) {
                if let v = items.first {
                    Text("残り \(items.count)件").font(.footnote).foregroundStyle(.secondary)
                    card(v).offset(drag).rotationEffect(.degrees(Double(drag.width / 25)))
                        .gesture(DragGesture()
                            .onChanged { drag = $0.translation }
                            .onEnded { g in
                                if g.translation.width > 110 { decide(.accept, v) }
                                else if g.translation.width < -110 { decide(.decline, v) }
                                else if g.translation.height > 120 { withAnimation { _ = later.insert(v.id) } }
                                withAnimation(.spring(duration: 0.3)) { drag = .zero }
                            })
                        .overlay(alignment: .top) { stamp }
                    HStack(spacing: 28) {
                        circle("xmark", "入れない") { decide(.decline, v) }
                        circle("clock", "あとで") { withAnimation { _ = later.insert(v.id) } }
                        circle("plus", "追加", filled: true) { decide(.accept, v) }
                    }
                } else {
                    ContentUnavailableView(later.isEmpty ? "仕分けるものはありません" : "あとで \(later.count)件",
                                           systemImage: "tray", description: Text("Slack や Gmail から届いた依頼がここに並びます"))
                    if !later.isEmpty { Button("あとでにした分をもう一度見る") { later.removeAll() } }
                }
                Spacer()
            }
            .padding()
            .navigationTitle("Inbox")
            .refreshable { await model.sync() }
        }
    }

    private func decide(_ k: OpKind, _ v: TaskView) {
        withAnimation(.easeOut(duration: 0.2)) { drag = CGSize(width: k == .accept ? 500 : -500, height: 0) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { model.act(k, v.task); drag = .zero }
    }

    @ViewBuilder private var stamp: some View {
        if drag.width > 40 { Text("タスクに追加").stampStyle(Tone.success).opacity(min(1, drag.width / 110)) }
        else if drag.width < -40 { Text("入れない").stampStyle(.secondary).opacity(min(1, -drag.width / 110)) }
        else if drag.height > 40 { Text("あとで").stampStyle(.secondary).opacity(min(1, drag.height / 120)) }
    }

    private func card(_ v: TaskView) -> some View {
        let t = v.task
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(providerName(t.provider)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                if let d = dueLabel(t) { Text(d).font(.caption).foregroundStyle(.secondary) }
            }
            Text(t.title).font(.title3.weight(.semibold))
            if let s = t.source {
                Text(s).font(.callout).foregroundStyle(.secondary).lineLimit(8)
            }
            if let u = t.sourceUrl, let url = URL(string: u), url.scheme == "https" {
                Link(destination: url) { Label("元のメッセージを開く", systemImage: "arrow.up.right.square") }.font(.footnote)
            }
        }
        .padding(20).frame(maxWidth: .infinity, minHeight: 260, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 20).fill(Color(uiColor: .secondarySystemGroupedBackground)))
        .overlay(RoundedRectangle(cornerRadius: 20).stroke(Tone.line))
    }
    private func providerName(_ p: String?) -> String {
        switch p { case "slack": return "Slack"; case "gmail": return "Gmail"; case "iphone": return "iPhone"; default: return "依頼" }
    }
    private func circle(_ icon: String, _ label: String, filled: Bool = false, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon).font(.title3.weight(.semibold)).frame(width: 60, height: 60)
                    .foregroundStyle(filled ? Color(uiColor: .systemBackground) : .primary)
                    .background(Circle().fill(filled ? Color.primary : Tone.surface))
                Text(label).font(.caption)
            }
        }.buttonStyle(.plain)
    }
}

private extension Text {
    func stampStyle(_ c: Color) -> some View {
        font(.headline).foregroundStyle(c).padding(.horizontal, 14).padding(.vertical, 6)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(c, lineWidth: 2)).offset(y: -18)
    }
}

// MARK: - Calendar (view only: Google Calendar events + tasks with a set time, from the Mac)

struct CalendarView: View {
    @EnvironmentObject var model: AppModel
    @State private var day = Calendar.current.startOfDay(for: Date())

    private struct Item: Identifiable { let id: String; let title: String; let start: Double; let end: Double; let isTask: Bool }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                week.padding(.horizontal).padding(.bottom, 8)
                List {
                    let items = itemsFor(day)
                    if items.isEmpty { Text("予定はありません").foregroundStyle(.secondary) }
                    ForEach(items) { i in
                        HStack(alignment: .top, spacing: 12) {
                            VStack(alignment: .trailing) {
                                Text(hm(i.start)).font(.subheadline.monospacedDigit())
                                Text(hm(i.end)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            }.frame(width: 48, alignment: .trailing)
                            Rectangle().fill(i.isTask ? Color.primary : Color.secondary.opacity(0.5)).frame(width: 3)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(i.title)
                                Text(i.isTask ? "タスク" : "予定").font(.caption).foregroundStyle(.secondary)
                            }
                        }.padding(.vertical, 2)
                    }
                }.listStyle(.plain)
            }
            .navigationTitle(title)
            .refreshable { await model.sync() }
        }
    }
    private var title: String { let f = DateFormatter(); f.locale = Locale(identifier: "ja_JP"); f.dateFormat = "M月d日(E)"; return f.string(from: day) }
    private var week: some View {
        let cal = Calendar.current
        let start = cal.date(byAdding: .day, value: -((cal.component(.weekday, from: day) + 5) % 7), to: day)!
        return HStack {
            Button { day = cal.date(byAdding: .day, value: -7, to: day)! } label: { Image(systemName: "chevron.left") }
            ForEach(0..<7, id: \.self) { i in
                let d = cal.date(byAdding: .day, value: i, to: start)!
                let sel = cal.isDate(d, inSameDayAs: day)
                Button { day = d } label: {
                    VStack(spacing: 2) {
                        Text(d.formatted(.dateTime.weekday(.narrow).locale(Locale(identifier: "ja_JP")))).font(.caption2).foregroundStyle(.secondary)
                        Text("\(cal.component(.day, from: d))").font(.callout.weight(sel ? .bold : .regular))
                            .foregroundStyle(sel ? Color(uiColor: .systemBackground) : .primary)
                            .frame(width: 32, height: 32).background(Circle().fill(sel ? Color.primary : .clear))
                        Circle().fill(itemsFor(d).isEmpty ? .clear : Color.secondary).frame(width: 4, height: 4)
                    }
                }.buttonStyle(.plain).frame(maxWidth: .infinity)
            }
            Button { day = cal.date(byAdding: .day, value: 7, to: day)! } label: { Image(systemName: "chevron.right") }
        }
    }
    private func itemsFor(_ d: Date) -> [Item] {
        let a = Calendar.current.startOfDay(for: d).ms, b = a + 86_400_000
        var out = model.snapshot.events.filter { $0.endAt > a && $0.startAt < b }.map { Item(id: $0.id, title: $0.title, start: $0.startAt, end: $0.endAt, isTask: false) }
        for v in model.all where !v.task.isDone {
            if let s = v.task.scheduledAt, s >= a, s < b { out.append(Item(id: v.id, title: v.task.title, start: s, end: v.task.scheduledEnd ?? s + Double(v.task.minutes ?? 30) * 60_000, isTask: true)) }
        }
        // Today's free-time plan from the Mac.
        if Calendar.current.isDateInToday(d), model.snapshot.day == Date().localDay {
            for p in model.snapshot.plan where !out.contains(where: { $0.id == p.taskId }) {
                if let s = clock(p.start, a), let e = clock(p.end, a) { out.append(Item(id: p.taskId, title: p.title, start: s, end: e, isTask: true)) }
            }
        }
        return out.sorted { $0.start < $1.start }
    }
    private func clock(_ s: String, _ base: Double) -> Double? {
        let p = s.split(separator: ":").compactMap { Double($0) }; guard p.count == 2 else { return nil }
        return base + (p[0] * 60 + p[1]) * 60_000
    }
}

// MARK: - Capture

struct CaptureSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    @StateObject private var speech = SpeechCapture()
    @State private var text = ""
    @State private var parsed: ParsedCapture?
    @State private var thinking = false
    @FocusState private var focused: Bool
    let startVoice: Bool

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                TextField("思いついたことを書く・話す", text: $text, axis: .vertical)
                    .font(.title3).lineLimit(3...8).focused($focused)
                    .onChange(of: speech.text) { _, s in if !s.isEmpty { text = s } }
                    .onChange(of: text) { _, _ in parsed = nil }
                if let p = parsed {
                    VStack(alignment: .leading, spacing: 6) {
                        Label(p.title, systemImage: p.byAI ? "sparkles" : "text.cursor").font(.headline)
                        HStack(spacing: 10) {
                            if let s = p.startAt { Text(s.formatted(.dateTime.month().day().hour().minute().locale(Locale(identifier: "ja_JP")))) }
                            else if let d = p.dueDate { Text("\(d) まで?") }
                            if p.today { Text("今日やる") }
                            if let m = p.minutes { Text("\(m)分") }
                        }.font(.caption).foregroundStyle(.secondary)
                        Text(p.byAI ? "端末内のAIで整えました。日時は話した言葉から読み取った推定です" : "日時は言葉から読み取った推定です")
                            .font(.caption2).foregroundStyle(.secondary)
                    }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(RoundedRectangle(cornerRadius: 12).fill(Tone.surface))
                }
                if let p = speech.problem { Text(p).font(.footnote).foregroundStyle(Tone.warning) }
                Spacer()
                HStack {
                    Button {
                        if speech.listening { speech.stop(); Task { await tidy() } } else { focused = false; Task { await speech.start() } }
                    } label: {
                        Image(systemName: speech.listening ? "stop.fill" : "mic.fill").font(.title2)
                            .foregroundStyle(speech.listening ? Color(uiColor: .systemBackground) : .primary)
                            .frame(width: 64, height: 64)
                            .background(Circle().fill(speech.listening ? Tone.danger : Tone.surface))
                    }.accessibilityLabel(speech.listening ? "録音を止める" : "話して入力")
                    Spacer()
                    if parsed == nil {
                        Button { Task { await tidy() } } label: { if thinking { ProgressView() } else { Text("整える") } }
                            .buttonStyle(.bordered).disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || thinking)
                    }
                    Button("追加") { Task { await add() } }.buttonStyle(.borderedProminent)
                        .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || thinking)
                }
            }
            .padding(20)
            .navigationTitle("追加").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { speech.stop(); dismiss() } } }
            .task { if startVoice { await speech.start() } else { focused = true } }
            .onChange(of: speech.listening) { was, now in if was && !now && !text.isEmpty { Task { await tidy() } } }
        }
    }
    private func tidy() async {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !s.isEmpty else { return }
        thinking = true; parsed = await CaptureParser.parse(s); thinking = false
    }
    private func add() async {
        speech.stop()
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !s.isEmpty else { return }
        let p: ParsedCapture
        if let parsed { p = parsed } else { p = CaptureParser.rules(s) }
        model.capture(p.op(text: s)); dismiss()
    }
}

// MARK: - Settings & linking

struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var picking = false
    var body: some View {
        NavigationStack {
            Form {
                Section("Mac との連携") {
                    SyncLine()
                    Button(model.linked ? "フォルダを選び直す" : "iCloud Drive の YOHALIO フォルダを選ぶ") { picking = true }
                    Button("今すぐ同期") { Task { await model.sync() } }.disabled(!model.linked)
                    if model.linked { Button("連携を解除", role: .destructive) { model.unlink() } }
                }
                Section {
                    Text("「Hey Siri、YOHALIO に追加」で、アプリを開かずにタスクを送れます。")
                    Text("アクションボタン: 設定 > アクションボタン > ショートカット で「YOHALIOに追加」または「YOHALIOに話して追加」を選びます。")
                    Text("ロック画面・ホーム画面・コントロールセンターに YOHALIO のウィジェットを置けます。")
                } header: { Text("アプリを開かずに使う") }
                Section {
                    Text("音声は端末の中で文字にし、整理も端末内のAI(Apple Intelligence)で行います。Mac とのやりとりはあなたの iCloud Drive だけを通ります。")
                        .font(.footnote).foregroundStyle(.secondary)
                } header: { Text("データ") }
            }
            .navigationTitle("設定")
            .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { r in if case .success(let url) = r { model.link(url) } }
        }
    }
}

struct LinkView: View {
    @EnvironmentObject var model: AppModel
    @State private var picking = false
    let done: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Spacer()
            Image("Symbol").resizable().scaledToFit().frame(width: 56, height: 56)
            Text("Mac の YOHALIO とつなぐ").font(.largeTitle.bold())
            VStack(alignment: .leading, spacing: 12) {
                step(1, "Mac の YOHALIO で 設定 > iPhone > 「iPhoneと連携」をオンにする")
                step(2, "下のボタンから iCloud Drive の「YOHALIO」フォルダを選ぶ")
            }
            if let e = model.syncError { Text(e).font(.footnote).foregroundStyle(Tone.warning) }
            Spacer()
            Button { picking = true } label: { Text("フォルダを選ぶ").frame(maxWidth: .infinity).padding(.vertical, 6) }
                .buttonStyle(.borderedProminent)
            Button("あとで(この iPhone だけで使う)") { done() }.frame(maxWidth: .infinity).foregroundStyle(.secondary)
        }
        .padding(24)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { r in
            if case .success(let url) = r { model.link(url); done() }
        }
    }
    private func step(_ n: Int, _ s: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(n)").font(.callout.bold()).frame(width: 26, height: 26).background(Circle().stroke(Color.primary))
            Text(s)
        }
    }
}
