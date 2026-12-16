import SwiftUI

// MARK: - Today

struct TodayView: View {
    @EnvironmentObject var model: AppModel
    @State private var liquid = Liquid()
    /// Blank space after the last row, so even a short day can scroll far enough for the panel to melt shut.
    @State private var tail: CGFloat = 90
    var body: some View {
        NavigationStack {
            let open = model.today.filter { !$0.task.isDone }
            let done = model.today.filter { $0.task.isDone }
            ZStack(alignment: .top) {

                // White sheet: the day's list. A plain scroll view (not a List) so a half-way scroll can be pulled
                // open or shut; rows keep their sideways swipes through SwipeRow.
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        Color.clear.frame(height: liquid.headerH + liquid.panelH)
                        SheetLabel(text: open.isEmpty ? "今日やること" : "今日やること \(open.count)件")
                        if !model.rejected.isEmpty {
                            SheetLabel(text: "Mac に反映されなかった操作")
                            ForEach(model.rejected) { r in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("「\(r.title ?? "タスク")」の\(r.what)").lineLimit(1)
                                    Text("反映されませんでした。\(r.why)").font(.footnote).foregroundStyle(.secondary)
                                }.padding(.horizontal, 20).padding(.vertical, 10)
                            }
                            Button("確認しました") { withAnimation { model.dismissRejected() } }
                                .padding(.horizontal, 20).padding(.vertical, 10)
                        }
                        if open.isEmpty {
                            Text(model.inbox.isEmpty ? "今日やることはありません" : "Inbox に \(model.inbox.count)件 届いています")
                                .foregroundStyle(.secondary).padding(.horizontal, 20).padding(.vertical, 10)
                        }
                        ForEach(open) { v in
                            SwipeRow(task: v.task) { TaskRow(v: v, time: SharedStore.planTime(model.snapshot, v.id)) }
                        }
                        if !done.isEmpty {
                            SheetLabel(text: "完了 \(done.count)件")
                            ForEach(done) { v in SwipeRow(task: v.task) { TaskRow(v: v, time: nil) } }
                        }
                        Color.clear.frame(height: tail)
                    }
                }
                .scrollIndicators(.hidden)
                .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { _, y in liquid.scrolled(y) }
                // Let go part way and the panel is pulled the rest of the way, open or shut.
                .scrollTargetBehavior(MeltSnap(rest: 0, limit: liquid.panelH))
                // A screen's worth of space after the last row: however short the day, the list can always be
                // scrolled far enough for the black to close completely.
                .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.height } action: { _, h in
                    if abs(h - tail) > 1 { tail = max(90, h) }
                }
                // Black band: the one thing to do now. Scrolling the list melts it away, as on the calendar.
                focusBand(open).meltingContent(liquid).padding(.top, liquid.headerH)
                // White top: the date and how the Mac link is doing.
                VStack(alignment: .leading, spacing: 10) {
                    Text(todayTitle).font(.largeTitle.weight(.bold))
                    SyncLine()
                }
                .padding(.horizontal, 20).padding(.top, 4).padding(.bottom, 26)
                .frame(maxWidth: .infinity, alignment: .leading)
                .bandMorph("header")
                .liquidTop(liquid)
                // Once the black has closed, the date scrolls away with the list.
                .offset(y: liquid.carry)
            }
            .liquidScreen(liquid)
            .navigationBarTitleDisplayMode(.inline)
            .appBar()
        }
    }

    /// What to do now: the task in progress, else the first planned one, else the next event.
    @ViewBuilder private func focusBand(_ open: [TaskView]) -> some View {
        let doing = open.first { $0.task.status == "in_progress" }
        let first = doing ?? open.first
        VStack(alignment: .leading, spacing: 10) {
            if let v = first {
                Text(doing != nil ? "いま作業中" : "次にやること").font(.subheadline.weight(.semibold)).foregroundStyle(Band.onInk.opacity(0.6))
                Text(v.task.title).font(.title.weight(.bold)).foregroundStyle(Band.onInk).lineLimit(2)
                HStack(spacing: 10) {
                    if let t = SharedStore.planTime(model.snapshot, v.id) { Text(t).font(.headline.monospacedDigit()).foregroundStyle(Band.onInk) }
                    if let m = v.task.minutes { BandPill(text: "\(m)分") }
                    Spacer(minLength: 0)
                    if doing == nil && v.task.isActive {
                        Button { model.act(.start, v.task) } label: { Label("始める", systemImage: "play.fill").font(.subheadline.weight(.semibold)) }
                            .buttonStyle(.plain).foregroundStyle(Band.onInk)
                    } else if doing != nil {
                        Button { model.act(.complete, v.task) } label: { Label("完了", systemImage: "checkmark").font(.subheadline.weight(.semibold)) }
                            .buttonStyle(.plain).foregroundStyle(Band.onInk)
                    }
                }
            } else if let e = SharedStore.nextEvent(model.snapshot) {
                Text("次の予定").font(.subheadline.weight(.semibold)).foregroundStyle(Band.onInk.opacity(0.6))
                Text(e.title).font(.title.weight(.bold)).foregroundStyle(Band.onInk).lineLimit(2)
                Text("\(hm(e.startAt))–\(hm(e.endAt))").font(.headline.monospacedDigit()).foregroundStyle(Band.onInk)
            } else {
                Text("今日").font(.subheadline.weight(.semibold)).foregroundStyle(Band.onInk.opacity(0.6))
                Text("やることはすべて片づいています").font(.title3.weight(.bold)).foregroundStyle(Band.onInk)
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 28)
        .frame(maxWidth: .infinity, alignment: .leading)
        .bandMorph("band")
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
            else if model.snapshot.macAsleep() { Image(systemName: "moon.zzz").foregroundStyle(Tone.warning) }
            else { Image(systemName: model.syncError == nil ? "checkmark.icloud" : "exclamationmark.icloud").foregroundStyle(model.syncError == nil ? Color.secondary : Tone.warning) }
            Text(line).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
        }
    }
    private var line: String {
        if !model.linked { return "iCloud にサインインすると Mac と自動でつながります" }
        if let e = model.syncError { return e }
        let g = model.snapshot.generatedAt
        if model.snapshot.macAsleep() {
            let ago = Date(ms: g).formatted(Date.RelativeFormatStyle(presentation: .named, locale: Locale(identifier: "ja_JP")))
            return "Mac が止まっています(最後の更新 \(ago))。ここでの操作はこの iPhone に保存され、Mac が起きたら反映されます" + (model.pending.isEmpty ? "" : " ・ 待ち \(model.pending.count)件")
        }
        let mac = g > 0 ? "Mac の更新 \(Date(ms: g).formatted(Date.RelativeFormatStyle(presentation: .named, locale: Locale(identifier: "ja_JP"))))" : "Mac からのデータ待ち"
        return model.pending.isEmpty ? mac : "\(mac) ・ 未反映 \(model.pending.count)件"
    }
}

/// Ops the Mac did not carry out — said plainly so a change never just "comes back".
/// A Today row outside a List: drag right to start it, left to take it off today. The action shows underneath
/// as the row slides; past the line it happens on release, otherwise the row slides back.
struct SwipeRow<Content: View>: View {
    @EnvironmentObject var model: AppModel
    let task: SnapshotTask
    @ViewBuilder var content: Content
    @State private var dx: CGFloat = 0
    @State private var lock: Bool? = nil
    private let line: CGFloat = 96

    private var canStart: Bool { !task.isDone && task.status != "in_progress" && task.isActive }
    private var canDrop: Bool { !task.isDone && task.isActive }

    var body: some View {
        content
            .padding(.horizontal, 20).padding(.vertical, 10)
            .background(Band.paper)
            .offset(x: dx)
            .background {
                HStack {
                    if dx > 0 { Label("始める", systemImage: "play.fill").foregroundStyle(Band.onInk).padding(.leading, 20) }
                    Spacer()
                    if dx < 0 { Label("今日から外す", systemImage: "minus.circle").foregroundStyle(.white).padding(.trailing, 20) }
                }
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(dx > 0 ? Band.ink : Color.gray)
                .opacity(dx == 0 ? 0 : 1)
            }
            .overlay(alignment: .bottom) { Divider().padding(.leading, 56) }
            .simultaneousGesture(DragGesture(minimumDistance: 14).onChanged { g in
                if lock == nil { lock = abs(g.translation.width) > abs(g.translation.height) * 1.3 }
                guard lock == true else { return }
                let w = g.translation.width
                let allowed = (w > 0 && canStart) || (w < 0 && canDrop)
                let next = allowed ? w : w * 0.15
                if (abs(dx) < line) != (abs(next) < line) && allowed { Haptics.select() }
                dx = next
            }.onEnded { _ in
                defer { lock = nil }
                guard lock == true else { return }
                if dx > line && canStart { model.act(.start, task) }
                else if dx < -line && canDrop { model.act(.untoday, task) }
                withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { dx = 0 }
            })
    }
}

struct RejectedSection: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        Section {
            ForEach(model.rejected) { r in
                VStack(alignment: .leading, spacing: 2) {
                    Text("「\(r.title ?? "タスク")」の\(r.what)").lineLimit(1)
                    Text("反映されませんでした。\(r.why)").font(.footnote).foregroundStyle(.secondary)
                }.sheetRow()
            }
            Button("確認しました") { withAnimation { model.dismissRejected() } }.sheetRow()
        } header: { SheetLabel(text: "Mac に反映されなかった操作") }
    }
}

// MARK: - Inbox: one request at a time, swipe right to add, left to leave out, down for later.

struct InboxView: View {
    @EnvironmentObject var model: AppModel
    @State private var later: Set<String> = []
    @State private var gone: Set<String> = []        // flown off, waiting for the op to land in the merged list
    @State private var drag: CGSize = .zero
    @State private var armed: Swipe? = nil           // which way a release would go right now (for the haptic tick)
    @State private var front: String? = nil          // a request picked from the list below goes on top
    @State private var last: (id: String, title: String, swipe: Swipe)? = nil
    @State private var liquid = { let l = Liquid(); l.pinchLimit = 0.55; return l }()
    /// The upward pull on the sheet; it returns to 0 by itself when the finger lifts or the gesture is cancelled.
    @GestureState private var pullUp: CGFloat = 0

    enum Swipe { case accept, decline, later }
    private let commitX: CGFloat = 100, commitY: CGFloat = 110

    var body: some View {
        NavigationStack {
            let items = ordered(model.inbox.filter { !later.contains($0.id) && !gone.contains($0.id) })
            VStack(spacing: 0) {
                // White top: title and how many are left.
                VStack(alignment: .leading, spacing: 6) {
                    Text("Inbox").font(.largeTitle.weight(.bold))
                    Text(items.isEmpty ? (later.isEmpty ? "仕分けるものはありません" : "あとで \(later.count)件") : "残り \(items.count)件 ・ 右で追加、左で入れない、下であとで")
                        .font(.footnote.monospacedDigit()).foregroundStyle(.secondary).contentTransition(.numericText())
                }
                .padding(.horizontal, 20).padding(.top, 4).padding(.bottom, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
                .bandMorph("header")
                .liquidTop(liquid)

                // Black band: the cards.
                ZStack {
                    if let v = items.first {
                        if items.count > 1 {
                            card(items[1]).allowsHitTesting(false)
                                .scaleEffect(0.94 + 0.06 * progress).offset(y: 14 * (1 - progress))
                                .opacity(0.6 + 0.4 * progress)
                        }
                        card(v)
                            .overlay { tint }
                            .overlay(alignment: .top) { stamp.padding(.top, 18) }
                            .offset(drag)
                            .rotationEffect(.degrees(Double(drag.width / 18)), anchor: .bottom)
                            .highPriorityGesture(dragGesture(v))
                            .id(v.id)
                            .transition(.identity)
                    } else {
                        VStack(spacing: 12) {
                            Image(systemName: "tray").font(.largeTitle).foregroundStyle(Band.onInk.opacity(0.6))
                            Text("Slack や Gmail から届いた依頼がここに並びます").font(.subheadline).foregroundStyle(Band.onInk.opacity(0.8))
                            if !later.isEmpty {
                                Button("あとでにした分をもう一度見る") { later.removeAll() }.buttonStyle(.plain)
                                    .font(.subheadline.weight(.semibold)).foregroundStyle(Band.ink)
                                    .padding(.horizontal, 14).padding(.vertical, 8).background(Capsule().fill(Band.onInk))
                            }
                        }.frame(maxWidth: .infinity, minHeight: 260)
                    }
                }
                .padding(.horizontal, 20).padding(.vertical, 28)
                .frame(maxWidth: .infinity)
                .bandMorph("band")
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { liquid.panelH = max(1, $0) }
                // Pulled from below, the card gives like jelly: it squashes up a little, widens, and wobbles back.
                .scaleEffect(x: 1 + squash * 0.25, y: 1 - squash, anchor: .top)
                .offset(y: -liquid.y * 0.25)
                .zIndex(drag == .zero ? 0 : 3)   // a flying card passes over the white parts

                // White sheet: the three choices, what was just done (undoable), and what comes next.
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let v = items.first {
                            HStack(spacing: 28) {
                                circle("xmark", "入れない") { fly(.decline, v) }
                                circle("clock", "あとで") { fly(.later, v) }
                                circle("plus", "追加", filled: true) { fly(.accept, v) }
                            }
                            .frame(maxWidth: .infinity).padding(.top, 24).padding(.bottom, 8)
                        }
                        if let l = last {
                            HStack(spacing: 10) {
                                Image(systemName: l.swipe == .accept ? "plus.circle.fill" : l.swipe == .decline ? "xmark.circle" : "clock")
                                    .foregroundStyle(l.swipe == .accept ? Tone.success : .secondary)
                                Text("「\(l.title)」を\(l.swipe == .accept ? "追加" : l.swipe == .decline ? "入れないに" : "あとでに")しました")
                                    .font(.subheadline).lineLimit(1)
                                Spacer(minLength: 8)
                                Button("取り消す") { undoLast() }.font(.subheadline.weight(.semibold)).buttonStyle(.plain)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 12)
                            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Tone.surface))
                            .padding(.horizontal, 20).padding(.top, 14)
                            .transition(.move(edge: .top).combined(with: .opacity))
                        }
                        if items.count > 1 {
                            Text("このあと \(items.count - 1)件").font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                                .padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 6)
                            ForEach(items.dropFirst()) { v in
                                Button { withAnimation(.snappy) { front = v.id }; Haptics.select() } label: {
                                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                                        Text(providerName(v.task.provider)).font(.caption.weight(.semibold)).foregroundStyle(.secondary).frame(width: 44, alignment: .leading)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(v.task.title).lineLimit(1)
                                            if let s = v.task.source { Text(s).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                                        }
                                        Spacer(minLength: 8)
                                        if let d = dueLabel(v.task) { Text(d).font(.caption).foregroundStyle(.secondary) }
                                    }
                                    .padding(.horizontal, 20).padding(.vertical, 10).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityHint("この依頼を先に仕分けます")
                                Divider().padding(.leading, 76)
                            }
                        }
                    }
                    .padding(.bottom, 110)
                }
                .scrollIndicators(.hidden)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // The sheet never stays scrolled: a pull stretches it (showing more of the queue while held)
                // and it always springs back to where it was.
                .scrollDisabled(true)
                // Pull the sheet up and the black stretches thin like liquid; let go and it springs back.
                .offset(y: -liquid.y)
                .simultaneousGesture(DragGesture(minimumDistance: 6).updating($pullUp) { g, st, _ in st = max(0, -g.translation.height) })
                .onChange(of: pullUp) { _, up in
                    if up == 0 { liquid.release() } else { liquid.pull(36 * (1 - exp(-up / 90))) }
                }
            }
            .liquidScreen(liquid)
            .navigationBarTitleDisplayMode(.inline)
            .appBar()
            .onChange(of: model.inbox.map(\.id)) { _, ids in gone.formIntersection(ids) }
        }
    }

    /// How much the card squashes so its bottom keeps pace with the rising sheet.
    private var squash: CGFloat { min(0.22, liquid.y * 0.75 / max(120, liquid.panelH - 56)) }

    private func ordered(_ list: [TaskView]) -> [TaskView] {
        guard let f = front, let i = list.firstIndex(where: { $0.id == f }) else { return list }
        var l = list; let v = l.remove(at: i); l.insert(v, at: 0); return l
    }

    /// Put the last request back on top: "later" is local; add / leave out are undone before they reach the Mac.
    private func undoLast() {
        guard let l = last else { return }
        withAnimation(.snappy) {
            switch l.swipe {
            case .later: later.remove(l.id)
            case .accept, .decline: model.undo(); gone.remove(l.id)
            }
            front = l.id; last = nil
        }
    }

    /// 0…1: how far the top card is toward a decision.
    private var progress: CGFloat { min(1, max(abs(drag.width) / commitX, max(0, drag.height) / commitY)) }

    private func direction(_ t: CGSize) -> Swipe? {
        if abs(t.width) >= abs(t.height) { return t.width > commitX ? .accept : t.width < -commitX ? .decline : nil }
        return t.height > commitY ? .later : nil
    }

    private func dragGesture(_ v: TaskView) -> some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { g in
                drag = g.translation
                let d = direction(g.translation)
                if d != armed {
                    // A crisp tick when crossing the line, a softer one when backing out.
                    if d != nil { Haptics.impact(.rigid) }
                    else { Haptics.impact(.soft, intensity: 0.5) }
                    armed = d
                }
            }
            .onEnded { g in
                // A quick flick counts even if the finger did not travel far.
                let d = direction(g.translation) ?? direction(g.predictedEndTranslation)
                armed = nil
                if let d { fly(d, v, from: g.predictedEndTranslation) }
                else { withAnimation(.spring(response: 0.35, dampingFraction: 0.62)) { drag = .zero } }
            }
    }

    /// The card leaves the screen in the direction it was thrown, then the decision is recorded.
    private func fly(_ d: Swipe, _ v: TaskView, from predicted: CGSize? = nil) {
        let w = UIScreen.main.bounds.width * 1.5
        let target: CGSize
        switch d {
        case .accept: target = CGSize(width: w, height: (predicted?.height ?? drag.height) * 0.6)
        case .decline: target = CGSize(width: -w, height: (predicted?.height ?? drag.height) * 0.6)
        case .later: target = CGSize(width: drag.width * 0.5, height: UIScreen.main.bounds.height)
        }
        if d == .accept { Haptics.success() }
        else { Haptics.impact(.medium) }
        withAnimation(.easeIn(duration: 0.22)) { drag = target }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) {
            var t = Transaction(); t.disablesAnimations = true
            withTransaction(t) {
                switch d {
                case .accept: gone.insert(v.id); model.actSilent(.accept, v.task)
                case .decline: gone.insert(v.id); model.actSilent(.decline, v.task)
                case .later: later.insert(v.id)
                }
                if front == v.id { front = nil }
                drag = .zero
            }
            withAnimation(.snappy) { last = (v.id, v.task.title, d) }
        }
    }

    @ViewBuilder private var tint: some View {
        let c: Color = drag.width > 0 && abs(drag.width) >= abs(drag.height) ? Tone.success : .primary
        RoundedRectangle(cornerRadius: 20).fill(c.opacity(0.10 * Double(progress)))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(c.opacity(0.6 * Double(progress)), lineWidth: 2))
            .allowsHitTesting(false)
    }

    @ViewBuilder private var stamp: some View {
        let horiz = abs(drag.width) >= abs(drag.height)
        Group {
            if horiz && drag.width > 20 { Text("タスクに追加").stampStyle(Tone.success).rotationEffect(.degrees(-8)) }
            else if horiz && drag.width < -20 { Text("入れない").stampStyle(.primary).rotationEffect(.degrees(8)) }
            else if !horiz && drag.height > 20 { Text("あとで").stampStyle(.primary) }
        }
        .opacity(Double(progress)).scaleEffect(0.8 + 0.25 * progress)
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
            .background(RoundedRectangle(cornerRadius: 8).fill(Color(uiColor: .systemBackground)))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(c, lineWidth: 2.5))
    }
}

// MARK: - Calendar (view only: Google Calendar events + tasks with a set time, from the Mac)

struct CalendarView: View {
    @EnvironmentObject var model: AppModel
    @State private var day = Calendar.current.startOfDay(for: Date())
    @State private var listDrag: CGFloat = 0
    @State private var pageLock: Bool? = nil   // decided on the first move: sideways = turn page, else scroll
    /// Scrolling the list up "melts" the black panel away so the list gets the screen; back at the top it returns.
    /// 0 = the black panel is open, 1 = it has melted away. Follows the list's scroll position one to one.
    @State private var liquid = Liquid()

    private struct Item: Identifiable { let id: String; let title: String; let start: Double; let end: Double; let isTask: Bool }

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { ctx in
                let now = ctx.date.ms
                let isToday = Calendar.current.isDateInToday(day)
                let items = itemsFor(day)
                let nowIndex = isToday ? (items.firstIndex { $0.start > now } ?? items.count) : -1
                ZStack(alignment: .top) {
                    // The day's list is a page between yesterday's and tomorrow's: drag it sideways and the
                    // neighbour slides in with the finger; let go past halfway (or flick) to turn the page.
                    GeometryReader { geo in
                        let w = geo.size.width
                        HStack(spacing: 0) {
                            ForEach([-1, 0, 1], id: \.self) { k in
                                dayList(Calendar.current.date(byAdding: .day, value: k, to: day)!, now: now, scrollToNow: k == 0)
                                    .frame(width: w)
                            }
                        }
                        .offset(x: -w + listDrag)
                        .simultaneousGesture(DragGesture(minimumDistance: 12).onChanged { g in
                            if pageLock == nil { pageLock = abs(g.translation.width) > abs(g.translation.height) }
                            if pageLock == true { listDrag = g.translation.width }
                        }.onEnded { g in
                            defer { pageLock = nil }
                            guard pageLock == true else { return }
                            let go = (g.translation.width < -w / 2 || g.predictedEndTranslation.width < -w * 0.6) ? 1
                                : (g.translation.width > w / 2 || g.predictedEndTranslation.width > w * 0.6) ? -1 : 0
                            withAnimation(.spring(response: 0.32, dampingFraction: 0.9)) { listDrag = CGFloat(-go) * w } completion: {
                                var t = Transaction(); t.disablesAnimations = true
                                withTransaction(t) {
                                    if go != 0 { day = Calendar.current.date(byAdding: .day, value: go, to: day)! }
                                    listDrag = 0
                                }
                            }
                            if go != 0 { Haptics.select(); liquid.reset() }
                        })
                    }
                    .clipped()
                    // The black panel: scrolling the list up melts it away.
                    nextPanel(items, now: now, isToday: isToday).meltingContent(liquid).padding(.top, liquid.headerH)
                    // Once the black has closed, the dates scroll away with the list.
                    weekPanel.offset(y: liquid.carry)
                }
                .liquidScreen(liquid)
            }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            // 今日 shows whenever today is out of view: another day picked, or the strip scrolled away from today.
            .appBar(extra: (Calendar.current.isDateInToday(day) && abs(stripCenter) <= 3) ? nil : AnyView(
                Button("今日") {
                    withAnimation(.snappy) { day = Calendar.current.startOfDay(for: Date()) }
                    jumpToday += 1
                }))
        }
    }

    private func dayList(_ d: Date, now: Double, scrollToNow: Bool) -> some View {
        let isToday = Calendar.current.isDateInToday(d)
        let items = itemsFor(d)
        let nowIndex = isToday ? (items.firstIndex { $0.start > now } ?? items.count) : -1
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                Color.clear.frame(height: liquid.headerH + liquid.panelH)
                LazyVStack(alignment: .leading, spacing: 0) {
                    Text(d.formatted(.dateTime.month().day().weekday(.wide).locale(Locale(identifier: "ja_JP"))))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).padding(.bottom, 6)
                    if items.isEmpty { Text("予定はありません").foregroundStyle(.secondary).padding(.vertical, 18) }
                    ForEach(Array(items.enumerated()), id: \.element.id) { idx, i in
                        if idx == nowIndex { nowLine(now).id("now") }
                        row(i, now: now).padding(.vertical, 10)
                        Divider().opacity(idx == items.count - 1 ? 0 : 1)
                    }
                    if !items.isEmpty && nowIndex == items.count { nowLine(now).id("now") }
                }
                .padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 120)
                .frame(maxWidth: .infinity, minHeight: 900, alignment: .top)
                }
            }
            .scrollIndicators(.hidden)
            .scrollDisabled(pageLock == true)
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y + $0.contentInsets.top } action: { _, y in
                if scrollToNow { liquid.scrolled(y) }
            }
            .scrollTargetBehavior(MeltSnap(rest: 0, limit: liquid.panelH))
        }
    }

    // MARK: day strip — scrolls freely; the chosen day is a little calendar page.

    @Namespace private var pageNS
    @State private var centerOff: Int? = nil   // the day at the middle of the strip, for the month label
    /// The day at the middle of the strip, worked out from its scroll position (always up to date).
    @State private var stripCenter = 0
    /// Bumped by the 今日 button: the strip scrolls back to today.
    @State private var jumpToday = 0
    private func offset(_ d: Date) -> Int { Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: Date()), to: d).day ?? 0 }
    private let span = 90  // days before and after today
    @State private var stripX = StripOffset()
    /// Content x of each 1st-of-month cell's left edge in the strip.
    private var monthStarts: [CGFloat] {
        let cal = Calendar.current, today = cal.startOfDay(for: Date())
        return (-span...span).compactMap { off in
            let d = cal.date(byAdding: .day, value: off, to: today)!
            return cal.component(.day, from: d) == 1 ? 8 + CGFloat(off + span) * 58 : nil
        }
    }

    private var weekPanel: some View {
        let cal = Calendar.current
        let today = cal.startOfDay(for: Date())
        let shownMonth = cal.date(byAdding: .day, value: stripCenter, to: today)!
        return VStack(alignment: .leading, spacing: 0) {
          // The month of the days in view (follows the strip as it scrolls).
          Text(shownMonth.formatted(.dateTime.year().month(.wide).locale(Locale(identifier: "ja_JP"))))
            .font(.title2.weight(.bold)).padding(.horizontal, 20).padding(.top, 2)
            .contentTransition(.numericText()).animation(.easeInOut(duration: 0.2), value: cal.component(.month, from: shownMonth))
          ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                LazyHStack(spacing: 0) {
                    ForEach(-span...span, id: \.self) { off in
                        let d = cal.date(byAdding: .day, value: off, to: today)!
                        dayCell(d, selected: cal.isDate(d, inSameDayAs: day), today: off == 0)
                            .frame(width: 58)
                            .contentShape(Rectangle())
                            .onTapGesture {
                                withAnimation(.easeInOut(duration: 0.18)) { day = d }
                                withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(off, anchor: .center) }
                            }
                            .id(off)
                    }
                }
                .padding(.horizontal, 8).padding(.vertical, 12)   // room for the page's shadow
                .scrollTargetLayout()
            }
            .scrollPosition(id: $centerOff, anchor: .center)
            .scrollTargetBehavior(MonthDetent(starts: monthStarts, cell: 58, inset: 8, current: stripX))
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x } action: { _, x in stripX.x = x }
            .onScrollGeometryChange(for: Int.self) { g in Int(((g.contentOffset.x + g.containerSize.width / 2 - 8) / 58).rounded(.down)) - span } action: { _, c in stripCenter = c }
            .onChange(of: jumpToday) { _, _ in withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(0, anchor: .center) } }
            .onChange(of: cal.component(.month, from: shownMonth)) { _, _ in Haptics.select() }
            .scrollIndicators(.hidden)
            .onAppear { proxy.scrollTo(cal.dateComponents([.day], from: today, to: day).day ?? 0, anchor: .center) }
            .onChange(of: day) { _, d in
                let off = cal.dateComponents([.day], from: today, to: d).day ?? 0
                centerOff = off   // a jump made in code does not move the month label by itself
                withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(off, anchor: .center) }
            }
          }
        }
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity)
        .bandMorph("header")
        .liquidTop(liquid)
    }

    private func dayCell(_ d: Date, selected: Bool, today: Bool) -> some View {
        let wd = d.formatted(.dateTime.weekday(.abbreviated).locale(Locale(identifier: "ja_JP")))
        let num = "\(Calendar.current.component(.day, from: d))"
        let first = Calendar.current.component(.day, from: d) == 1
        return ZStack {
            // A thin line where a new month begins.
            if first {
                Rectangle().fill(Color.primary.opacity(0.18)).frame(width: 1).padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            // The page slides quietly from the old day to the new one.
            if selected {
                RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color(uiColor: .tertiarySystemBackground))
                    .overlay(alignment: .top) {
                        UnevenRoundedRectangle(topLeadingRadius: 14, topTrailingRadius: 14, style: .continuous).fill(Band.ink).frame(height: 30)
                    }
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Band.ink.opacity(0.06)))
                    .shadow(color: .black.opacity(0.12), radius: 8, y: 4)
                    .padding(.horizontal, 4)
                    .matchedGeometryEffect(id: "page", in: pageNS)
            }
            VStack(spacing: 0) {
                Text(first ? "\(Calendar.current.component(.month, from: d))月" : wd)
                    .font(.caption.weight(selected ? .bold : .semibold))
                    .foregroundStyle(selected ? Band.onInk : Color.secondary).frame(height: 30)
                Text(num).font(.title2.weight(selected ? .semibold : .regular).monospacedDigit())
                    .foregroundStyle(Color.primary).padding(.vertical, 8)
                Circle().fill(today && !selected ? Color.primary : !selected && !itemsFor(d).isEmpty ? Color.secondary.opacity(0.5) : .clear)
                    .frame(width: 5, height: 5).padding(.bottom, 4)
            }
        }
        .frame(height: 82)
    }

    // MARK: dark band — what is next, as chips.

    private func nextPanel(_ items: [Item], now: Double, isToday: Bool) -> some View {
        let next = isToday ? items.first { $0.end > now } : items.first
        let live = next.map { $0.start <= now } ?? false
        return VStack(alignment: .leading, spacing: 10) {
            Text(isToday ? (live ? "いまの予定" : "次の予定") : "この日の最初の予定")
                .font(.subheadline.weight(.semibold)).foregroundStyle(Band.onInk.opacity(0.6))
            if let n = next {
                Text(n.title).font(.title.weight(.bold)).foregroundStyle(Band.onInk).lineLimit(2)
                HStack(spacing: 10) {
                    Text("\(hm(n.start))–\(hm(n.end))").font(.headline.monospacedDigit()).foregroundStyle(Band.onInk)
                    if isToday {
                        Text(live ? "残り\(minutesText(n.end - now))" : n.start - now < 60_000 ? "まもなく開始" : "\(minutesText(n.start - now))後に開始")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Band.ink)
                            .padding(.horizontal, 10).padding(.vertical, 4).background(Capsule().fill(Band.onInk))
                    }
                    Spacer(minLength: 0)
                    Text(n.isTask ? "タスク" : "予定").font(.footnote).foregroundStyle(Band.onInk.opacity(0.6))
                }
            } else {
                Text(isToday ? "このあと予定はありません" : "予定はありません").font(.title3.weight(.semibold)).foregroundStyle(Band.onInk)
            }
        }
        .padding(.horizontal, 24).padding(.top, 26).padding(.bottom, 30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .bandMorph("band")
    }

    private func minutesText(_ ms: Double) -> String {
        let m = max(0, Int(ms / 60_000))
        return m >= 60 ? "\(m / 60)時間\(m % 60 == 0 ? "" : "\(m % 60)分")" : "\(m)分"
    }

    /// A thick line with the current time, so it is obvious where "now" is in the day.
    private func nowLine(_ now: Double) -> some View {
        HStack(spacing: 8) {
            Text("今 " + hm(now)).font(.caption.weight(.bold).monospacedDigit())
                .foregroundStyle(Color(uiColor: .systemBackground))
                .padding(.horizontal, 8).padding(.vertical, 3).background(Capsule().fill(Color.primary))
            Rectangle().fill(Color.primary).frame(height: 2)
        }
        .padding(.vertical, 6)
        .accessibilityLabel("現在 \(hm(now))")
    }

    private func row(_ i: Item, now: Double) -> some View {
        let live = i.start <= now && now < i.end, past = i.end <= now
        return HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .trailing) {
                Text(hm(i.start)).font(.subheadline.monospacedDigit())
                Text(hm(i.end)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }.frame(width: 48, alignment: .trailing)
            Rectangle().fill(i.isTask ? Color.primary : Color.secondary.opacity(0.5)).frame(width: live ? 5 : 3)
            VStack(alignment: .leading, spacing: 2) {
                Text(i.title).fontWeight(live ? .semibold : .regular)
                Text(live ? "進行中 ・ あと\(Int((i.end - now) / 60_000))分" : (i.isTask ? "タスク" : "予定")).font(.caption)
                    .foregroundStyle(live ? Color.primary : Color.secondary)
            }
        }
        .padding(.vertical, 2).opacity(past ? 0.4 : 1)
    }

    private var title: String { let f = DateFormatter(); f.locale = Locale(identifier: "ja_JP"); f.dateFormat = "M月d日(E)"; return f.string(from: day) }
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
    @State private var showAbout = false
    @State private var confirmReset = false
    @AppStorage(Prefs.notifyMorning) private var notifyMorning = false
    @AppStorage(Prefs.notifyStart) private var notifyStart = false
    @AppStorage(Prefs.liveActivity) private var liveActivity = true
    @AppStorage(Prefs.haptics) private var haptics = true
    @AppStorage(Prefs.appearance) private var appearance = "system"
    @State private var notifyDenied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    Text("設定").font(.largeTitle.weight(.bold)).padding(.horizontal, 4)

                    linkCard

                    group("通知") {
                        ToggleRow(icon: "sun.horizon", title: "今日の計画が届いたら", detail: "その日の最初の同期で一度だけ", isOn: notifyBinding($notifyMorning))
                        divider
                        ToggleRow(icon: "bell", title: "始まる5分前", detail: "予定と、計画に入ったタスク", isOn: notifyBinding($notifyStart))
                        if notifyDenied {
                            divider
                            Button { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } } label: {
                                SettingRow(icon: "exclamationmark.triangle", title: "通知が許可されていません", detail: "iPhone の設定で YOHALIO の通知をオンにしてください")
                            }
                        }
                    }

                    group("表示と操作") {
                        HStack(spacing: 14) {
                            Image(systemName: "circle.lefthalf.filled").font(.body.weight(.medium)).frame(width: 30, height: 30)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Band.paper))
                            Text("外観")
                            Spacer(minLength: 8)
                            Picker("外観", selection: $appearance) {
                                Text("自動").tag("system"); Text("ライト").tag("light"); Text("ダーク").tag("dark")
                            }.pickerStyle(.segmented).frame(maxWidth: 190)
                        }.padding(.horizontal, 14).padding(.vertical, 10)
                        divider
                        ToggleRow(icon: "iphone.radiowaves.left.and.right", title: "振動", detail: "スワイプや完了のときの手ごたえ", isOn: $haptics)
                        divider
                        ToggleRow(icon: "capsule.portrait", title: "作業中をダイナミックアイランドに", detail: "「始める」を押したとき、ロック画面と画面上部に表示", isOn: $liveActivity)
                    }

                    group("その他") {
                        NavigationLink { GuideView() } label: { SettingRow(icon: "book", title: "使い方") }
                        divider
                        Button { showAbout = true } label: { SettingRow(icon: "info.circle", title: "YOHALIO について", detail: version) }
                    }

                    // Only for when something looks wrong: nothing here is lost on the Mac.
                    Button(role: .destructive) { confirmReset = true } label: {
                        Text("この iPhone のデータを消す").font(.body.weight(.medium)).foregroundStyle(Tone.danger)
                            .frame(maxWidth: .infinity).padding(.vertical, 14)
                            .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Tone.surface))
                    }
                    .buttonStyle(.plain)
                    .confirmationDialog("この iPhone のデータを消しますか?", isPresented: $confirmReset, titleVisibility: .visible) {
                        Button("消して Mac から取り直す", role: .destructive) { Task { await model.resetLocal() } }
                    } message: {
                        Text(model.pending.isEmpty ? "Mac から届いたデータを消し、もう一度受け取ります。Mac 側のデータは消えません。"
                             : "まだ Mac に届いていない操作 \(model.pending.count)件も消えます。Mac 側のデータは消えません。")
                    }
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 120)
            }
            .background(Band.paper)
            .refreshable { await model.sync() }
            .toolbar(.hidden, for: .navigationBar)
            .sheet(isPresented: $showAbout) { AboutSheet().presentationDetents([.medium]).presentationDragIndicator(.visible) }
        }
    }

    /// The Mac link at a glance, in black like the bands elsewhere, with the one action it needs.
    private var linkCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: "laptopcomputer").font(.title3)
                Rectangle().fill(Band.onInk.opacity(0.35)).frame(width: 22, height: 1.5)
                Circle().fill(dotColor).frame(width: 8, height: 8)
                Rectangle().fill(Band.onInk.opacity(0.35)).frame(width: 22, height: 1.5)
                Image(systemName: "iphone").font(.title3)
                Spacer()
            }.foregroundStyle(Band.onInk)
            VStack(alignment: .leading, spacing: 4) {
                Text(linkTitle).font(.title2.weight(.bold)).foregroundStyle(Band.onInk)
                Text(linkDetail).font(.subheadline).foregroundStyle(Band.onInk.opacity(0.7)).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 10) {
                Button { Task { await model.sync() } } label: {
                    Label(model.syncing ? "同期中…" : "今すぐ同期", systemImage: "arrow.clockwise")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Band.ink)
                        .padding(.horizontal, 14).padding(.vertical, 8).background(Capsule().fill(Band.onInk))
                }
                .buttonStyle(.plain).disabled(!CloudSync.isLinked || model.syncing)
                if !model.pending.isEmpty {
                    NavigationLink { PendingListView() } label: {
                        HStack(spacing: 4) { Text("未反映 \(model.pending.count)件"); Image(systemName: "chevron.right").font(.caption2.weight(.bold)) }
                            .font(.footnote.weight(.semibold)).foregroundStyle(Band.onInk)
                            .padding(.horizontal, 10).padding(.vertical, 6).background(Capsule().stroke(Band.onInk.opacity(0.5)))
                    }.buttonStyle(.plain)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 28, style: .continuous).fill(Band.ink))
    }

    private func group<C: View>(_ title: String, @ViewBuilder _ rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 4)
            VStack(spacing: 0) { rows() }
                .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Tone.surface))
        }
    }
    private var divider: some View { Divider().padding(.leading, 58) }

    /// Turning a notification on asks for permission first; if refused, the switch stays off and says why.
    private func notifyBinding(_ b: Binding<Bool>) -> Binding<Bool> {
        Binding(get: { b.wrappedValue }, set: { v in
            guard v else { b.wrappedValue = false; Notifier.refresh(model.snapshot, today: model.today); return }
            Task {
                let ok = await Notifier.requestPermission()
                b.wrappedValue = ok; notifyDenied = !ok
                if ok { Notifier.refresh(model.snapshot, today: model.today) }
            }
        })
    }

    private var version: String {
        let i = Bundle.main.infoDictionary
        return "バージョン \(i?["CFBundleShortVersionString"] as? String ?? "-")"
    }
    private var dotColor: Color {
        if !CloudSync.isLinked || model.snapshot.generatedAt == 0 { return Band.onInk.opacity(0.35) }
        return model.snapshot.macAsleep() ? Tone.warning : Tone.success
    }
    private var linkTitle: String {
        if !CloudSync.isLinked { return "iCloud にサインインしてください" }
        if model.snapshot.generatedAt == 0 { return "Mac を待っています" }
        return model.snapshot.macAsleep() ? "Mac は止まっています" : "Mac とつながっています"
    }
    private var linkDetail: String {
        if !CloudSync.isLinked { return "iPhone の 設定 > Apple アカウント > iCloud で iCloud Drive をオンにすると、自動でつながります。" }
        if model.snapshot.generatedAt == 0 { return "Mac の YOHALIO で 設定 > iPhone >「iPhoneと連携」をオンにしてください。" }
        let ago = Date(ms: model.snapshot.generatedAt).formatted(Date.RelativeFormatStyle(presentation: .named, locale: Locale(identifier: "ja_JP")))
        return model.snapshot.macAsleep() ? "最後の更新 \(ago)。ここでの操作は Mac が起きたら反映されます。" : "最終更新 \(ago)"
    }
}

/// A settings row with a switch.
struct ToggleRow: View {
    let icon: String; let title: String; var detail: String? = nil
    @Binding var isOn: Bool
    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.body.weight(.medium)).frame(width: 30, height: 30)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Band.paper))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                    if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
                }
            }
        }
        .tint(Tone.success)   // the system "on" color reads in both light and dark; white-on-white did not
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}

/// One row in a settings group: icon tile, title, a line of explanation.
struct SettingRow: View {
    let icon: String; let title: String; var detail: String? = nil; var chevron = true
    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Image(systemName: icon).font(.body.weight(.medium)).frame(width: 30, height: 30)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Band.paper))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(.primary)
                if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 8)
            if chevron { Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary) }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .contentShape(Rectangle())
        .multilineTextAlignment(.leading)
    }
}

/// App name, version and link state — opened from the O in the top-left.
struct AboutSheet: View {
    @EnvironmentObject var model: AppModel
    @State private var appear = false
    private var version: String {
        let i = Bundle.main.infoDictionary
        return "バージョン \(i?["CFBundleShortVersionString"] as? String ?? "-")(\(i?["CFBundleVersion"] as? String ?? "-"))"
    }
    var body: some View {
        VStack(spacing: 14) {
            RoundedRectangle(cornerRadius: 26, style: .continuous).fill(Band.ink)
                .frame(width: 112, height: 112)
                .overlay(Image("Symbol").resizable().renderingMode(.template).scaledToFit().foregroundStyle(Band.onInk).padding(26))
                .shadow(color: .black.opacity(0.18), radius: 16, y: 8)
                .scaleEffect(appear ? 1 : 0.6).rotationEffect(.degrees(appear ? 0 : -20))
            Text("YOHALIO").font(.title2.weight(.bold)).tracking(1)
            Text(version).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
            Text("拾う・仕分ける・置く").font(.callout)
            HStack(spacing: 6) {
                Image(systemName: model.snapshot.generatedAt == 0 ? "icloud.slash" : model.snapshot.macAsleep() ? "moon.zzz" : "checkmark.icloud")
                Text(model.snapshot.generatedAt == 0 ? "Mac とまだつながっていません" : model.snapshot.macAsleep() ? "Mac は止まっています" : "Mac とつながっています")
            }.font(.footnote).foregroundStyle(.secondary).padding(.top, 4)
            Text("© 2026 YOHALIO").font(.caption2).foregroundStyle(.tertiary).padding(.top, 8)
        }
        .padding(.top, 28).frame(maxWidth: .infinity)
        .onAppear { withAnimation(.spring(response: 0.5, dampingFraction: 0.6)) { appear = true } }
    }
}


/// Where the day strip is scrolled right now (read by MonthDetent; a class so it does not redraw the view).
final class StripOffset { var x: CGFloat = 0 }

/// The day strip scrolls freely, but a fling that would carry it past the start of a month stops there first
/// (the 1st lines up at the left edge), so months feel like a small catch.
struct MonthDetent: ScrollTargetBehavior {
    let starts: [CGFloat]; let cell: CGFloat; let inset: CGFloat; let current: StripOffset
    func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
        let from = current.x, to = target.rect.minX
        let crossed = starts.map { $0 - inset }.filter { to > from ? ($0 > from + 1 && $0 < to) : ($0 < from - 1 && $0 > to) }
        if let stop = (to > from ? crossed.min() : crossed.max()) { target.rect.origin.x = stop }
    }
}
