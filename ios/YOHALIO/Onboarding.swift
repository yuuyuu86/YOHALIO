import SwiftUI

// First-run tour. Every page shows the real gesture moving on its own, in the app's black-and-white,
// then says in one or two lines what it does. Nothing here is a picture of the UI: it is drawn live.

struct OnboardingView: View {
    @EnvironmentObject var model: AppModel
    let done: () -> Void
    @State private var page = 0
    private let count = 7

    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground).ignoresSafeArea()
            TabView(selection: $page) {
                WelcomePage().tag(0)
                TourPage(kicker: "今日", title: "やることは、\n今日の分だけ。",
                         text: "Mac が空き時間に並べた今日の計画が届きます。丸をタップで完了、右へスワイプで「始める」、左へで「今日から外す」。") { TodayDemo() }.tag(1)
                TourPage(kicker: "Inbox", title: "届いた依頼は、\n1枚ずつ仕分ける。",
                         text: "Slack や Gmail の依頼がカードで届きます。右へで「タスクに追加」、左へで「入れない」、下へで「あとで」。") { InboxDemo() }.tag(2)
                TourPage(kicker: "話して追加", title: "思いついたら、\n話すだけ。",
                         text: "＋ を長押しすると録音。声は iPhone の中で文字になり、端末内の AI がタスク名に整えます。「明日15時」などの日時は推定として付きます。") { VoiceDemo() }.tag(3)
                TourPage(kicker: "開かずに使う", title: "アプリを開かずに、\nすぐメモ。",
                         text: "「Hey Siri、YOHALIOに追加」。アクションボタンやコントロールセンターにも置けます。設定 > アクションボタン > ショートカット から選べます。") { ActionDemo() }.tag(4)
                TourPage(kicker: "ロック画面", title: "今の作業が、\nいつも見える。",
                         text: "「始める」と、ロック画面と Dynamic Island にタスクとタイマーが出ます。そこから完了にもできます。ウィジェットで次の予定も見られます。") { IslandDemo() }.tag(5)
                LinkPage(done: done).tag(6)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .animation(.snappy, value: page)
            .onChange(of: page) { _, _ in UISelectionFeedbackGenerator().selectionChanged() }

            VStack {
                HStack {
                    Spacer()
                    if page < count - 1 { Button("スキップ") { withAnimation { page = count - 1 } }.foregroundStyle(.secondary).padding(.horizontal, 24) }
                }.frame(height: 44)
                Spacer()
                if page < count - 1 {
                    VStack(spacing: 22) {
                        Dots(page: page, count: count)
                        Button { withAnimation { page += 1 } } label: {
                            Text(page == 0 ? "はじめる" : "次へ").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 16)
                                .foregroundStyle(Color(uiColor: .systemBackground)).background(Capsule().fill(Color.primary))
                        }.padding(.horizontal, 24)
                    }.padding(.bottom, 12)
                }
            }
        }
    }
}

private struct Dots: View {
    let page: Int; let count: Int
    var body: some View {
        HStack(spacing: 7) {
            ForEach(0..<count, id: \.self) { i in
                Capsule().fill(i == page ? Color.primary : Color.primary.opacity(0.18))
                    .frame(width: i == page ? 22 : 7, height: 7)
            }
        }.animation(.spring(duration: 0.4), value: page)
    }
}

private struct TourPage<Demo: View>: View {
    let kicker: String; let title: String; let text: String
    @ViewBuilder let demo: () -> Demo
    @State private var shown = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer(minLength: 56)
            demo().frame(maxWidth: .infinity).frame(height: 330)
                .scaleEffect(shown ? 1 : 0.92).opacity(shown ? 1 : 0)
            Spacer(minLength: 20)
            VStack(alignment: .leading, spacing: 12) {
                Text(kicker).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                Text(title).font(.system(size: 32, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                Text(text).font(.body).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .offset(y: shown ? 0 : 24).opacity(shown ? 1 : 0)
            .padding(.horizontal, 28)
            Spacer(minLength: 150)
        }
        .onAppear { withAnimation(.spring(duration: 0.7, bounce: 0.25).delay(0.05)) { shown = true } }
        .onDisappear { shown = false }
    }
}

// MARK: - 0 Welcome: the O draws itself, rings breathe out, the name rises.

private struct WelcomePage: View {
    @State private var draw: CGFloat = 0
    @State private var rings = false
    @State private var text = false
    var body: some View {
        VStack(spacing: 28) {
            Spacer()
            ZStack {
                ForEach(0..<3, id: \.self) { i in
                    Circle().stroke(Color.primary.opacity(0.10), lineWidth: 1)
                        .frame(width: 120, height: 120)
                        .scaleEffect(rings ? 1.6 + CGFloat(i) * 0.55 : 0.6)
                        .opacity(rings ? 0 : 0.9)
                        .animation(.easeOut(duration: 2.6).repeatForever(autoreverses: false).delay(Double(i) * 0.6), value: rings)
                }
                Circle().trim(from: 0, to: draw * 0.86)
                    .stroke(Color.primary, style: StrokeStyle(lineWidth: 22, lineCap: .round))
                    .rotationEffect(.degrees(-38)).frame(width: 104, height: 104)
                Image("Symbol").resizable().scaledToFit().frame(width: 128, height: 128)
                    .opacity(draw >= 1 ? 1 : 0).scaleEffect(draw >= 1 ? 1 : 0.9)
            }
            .frame(height: 280)
            VStack(spacing: 10) {
                Text("YOHALIO").font(.system(size: 34, weight: .bold)).tracking(4)
                Text("管理する時間を減らして、\n本当にやりたいことに時間を使う。").multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            .offset(y: text ? 0 : 20).opacity(text ? 1 : 0)
            Spacer(); Spacer()
        }
        .padding(.horizontal, 28)
        .onAppear {
            draw = 0; text = false
            withAnimation(.easeInOut(duration: 1.1)) { draw = 1 }
            withAnimation(.spring(duration: 0.8).delay(0.9)) { text = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                UIImpactFeedbackGenerator(style: .soft).impactOccurred(); rings = true
            }
        }
    }
}

// MARK: - Demos (loop on their own while the page is visible)

private struct Card<C: View>: View {
    @ViewBuilder var content: C
    var body: some View {
        content.padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 18).fill(Color(uiColor: .secondarySystemBackground)))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Tone.line))
    }
}

private struct TodayDemo: View {
    @State private var done = 0
    @State private var slide: CGFloat = 0
    private let rows = [("週次レポートを書く", "13:00–13:45"), ("企画書の構成を決める", "14:00–15:00"), ("請求書を送る", "15:00–15:30")]
    var body: some View {
        VStack(spacing: 10) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                ZStack(alignment: .leading) {
                    if i == 2 {
                        HStack { Label("始める", systemImage: "play.fill").font(.caption.bold()).foregroundStyle(Color(uiColor: .systemBackground)).padding(.leading, 18); Spacer() }
                            .frame(maxHeight: .infinity).background(RoundedRectangle(cornerRadius: 16).fill(Color.primary))
                    }
                    HStack(spacing: 12) {
                        Image(systemName: i < done ? "checkmark.circle.fill" : "circle").font(.title3)
                            .foregroundStyle(i < done ? Tone.success : .secondary)
                            .symbolEffect(.bounce, value: i < done)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(r.0).strikethrough(i < done).foregroundStyle(i < done ? .secondary : .primary)
                            Text(r.1).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(14).background(RoundedRectangle(cornerRadius: 16).fill(Color(uiColor: .secondarySystemBackground)))
                    .offset(x: i == 2 ? slide : 0)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 28)
        .task {
            while !Task.isCancelled {
                done = 0; slide = 0
                try? await Task.sleep(for: .seconds(0.8))
                for k in 1...2 {
                    withAnimation(.spring(duration: 0.35)) { done = k }
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    try? await Task.sleep(for: .seconds(0.9))
                }
                withAnimation(.spring(duration: 0.5)) { slide = 96 }
                try? await Task.sleep(for: .seconds(1.1))
                withAnimation(.spring(duration: 0.45)) { slide = 0 }
                try? await Task.sleep(for: .seconds(1.4))
            }
        }
    }
}

private struct InboxDemo: View {
    @State private var offset: CGSize = .zero
    @State private var index = 0
    private let cards = [("Slack", "来週の打ち合わせ資料を作る", "金曜までにお願いします"), ("Gmail", "請求書の確認", "今月分をご確認ください"), ("Slack", "全体連絡: 明日は在宅日です", "@channel")]
    private var stamp: (String, Color)? {
        if offset.width > 30 { return ("タスクに追加", Tone.success) }
        if offset.width < -30 { return ("入れない", .secondary) }
        if offset.height > 30 { return ("あとで", .secondary) }
        return nil
    }
    var body: some View {
        ZStack {
            ForEach((0..<3).reversed(), id: \.self) { d in
                let c = cards[(index + d) % cards.count]
                Card {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(c.0).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Text(c.1).font(.title3.weight(.semibold))
                        Text(c.2).font(.callout).foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                    }.frame(height: 150, alignment: .topLeading)
                }
                .scaleEffect(1 - CGFloat(d) * 0.05).offset(y: CGFloat(d) * 14)
                .offset(d == 0 ? offset : .zero)
                .rotationEffect(.degrees(d == 0 ? Double(offset.width / 22) : 0))
                .overlay(alignment: .top) {
                    if d == 0, let s = stamp {
                        Text(s.0).font(.headline).foregroundStyle(s.1).padding(.horizontal, 12).padding(.vertical, 5)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(s.1, lineWidth: 2)).offset(offset).offset(y: -22)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
            }
            Image(systemName: "hand.point.up.left.fill").font(.system(size: 34)).foregroundStyle(.primary.opacity(0.75))
                .offset(x: offset.width * 0.9 + 40, y: offset.height * 0.9 + 70)
        }
        .padding(.horizontal, 40)
        .task {
            let moves: [CGSize] = [CGSize(width: 260, height: 10), CGSize(width: -260, height: 10), CGSize(width: 0, height: 240)]
            var m = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(0.7))
                withAnimation(.easeInOut(duration: 0.55)) { offset = CGSize(width: moves[m].width * 0.4, height: moves[m].height * 0.4) }
                try? await Task.sleep(for: .seconds(0.6))
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                withAnimation(.easeIn(duration: 0.25)) { offset = moves[m] }
                try? await Task.sleep(for: .seconds(0.3))
                offset = .zero; withAnimation(.spring(duration: 0.4)) { index += 1 }
                m = (m + 1) % moves.count
                try? await Task.sleep(for: .seconds(0.6))
            }
        }
    }
}

private struct VoiceDemo: View {
    @State private var typed = ""
    @State private var listening = false
    @State private var chips = false
    private let full = "明日15時に歯医者を予約する、30分"
    var body: some View {
        VStack(spacing: 22) {
            ZStack {
                ForEach(0..<2, id: \.self) { i in
                    Circle().fill(Tone.danger.opacity(0.18)).frame(width: 84, height: 84)
                        .scaleEffect(listening ? 1.9 - CGFloat(i) * 0.4 : 1).opacity(listening ? 0 : 0.8)
                        .animation(listening ? .easeOut(duration: 1.3).repeatForever(autoreverses: false).delay(Double(i) * 0.4) : .default, value: listening)
                }
                Circle().fill(listening ? Tone.danger : Color.primary).frame(width: 84, height: 84)
                Image(systemName: "mic.fill").font(.system(size: 32)).foregroundStyle(Color(uiColor: .systemBackground))
            }.frame(height: 130)
            Waveform(active: listening).frame(height: 28).padding(.horizontal, 60)
            Card {
                VStack(alignment: .leading, spacing: 10) {
                    Text(typed.isEmpty ? " " : typed).font(.body).contentTransition(.interpolate)
                    if chips {
                        HStack(spacing: 8) {
                            Label("歯医者を予約する", systemImage: "sparkles").font(.caption.bold())
                            chip("明日 15:00"); chip("30分")
                        }.transition(.asymmetric(insertion: .push(from: .bottom), removal: .opacity))
                    }
                }
            }.padding(.horizontal, 28)
        }
        .task {
            while !Task.isCancelled {
                typed = ""; chips = false; listening = true
                try? await Task.sleep(for: .seconds(0.5))
                for ch in full { typed.append(ch); try? await Task.sleep(for: .milliseconds(70)) }
                listening = false
                try? await Task.sleep(for: .seconds(0.4))
                withAnimation(.spring(duration: 0.5, bounce: 0.3)) { chips = true }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                try? await Task.sleep(for: .seconds(2.4))
            }
        }
    }
    private func chip(_ s: String) -> some View {
        Text(s).font(.caption).padding(.horizontal, 8).padding(.vertical, 4).background(Capsule().fill(Tone.surface))
    }
}

private struct Waveform: View {
    let active: Bool
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !active)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(spacing: 4) {
                ForEach(0..<24, id: \.self) { i in
                    let h = active ? 0.25 + 0.75 * abs(sin(t * 5 + Double(i) * 0.55) * cos(t * 2.3 + Double(i) * 0.2)) : 0.12
                    Capsule().fill(Color.primary.opacity(0.7)).frame(maxWidth: .infinity).frame(height: 28 * h)
                }
            }.frame(maxHeight: .infinity)
        }
    }
}

private struct ActionDemo: View {
    @State private var press = false
    @State private var bubble = false
    @State private var sent = false
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 44).stroke(Color.primary, lineWidth: 6).frame(width: 190, height: 320)
            Capsule().fill(Color.primary).frame(width: 70, height: 22).offset(y: -136)
            // Action button on the left edge
            Capsule().fill(Color.primary).frame(width: 7, height: 34).offset(x: press ? -96 : -101, y: -80)
            Circle().stroke(Color.primary.opacity(press ? 0.4 : 0), lineWidth: 2).frame(width: 46, height: 46)
                .scaleEffect(press ? 1.4 : 0.6).offset(x: -118, y: -80)
            VStack(spacing: 12) {
                if bubble {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("何を追加しますか?").font(.caption).foregroundStyle(.secondary)
                        Text("牛乳を買う").font(.subheadline.bold())
                    }
                    .padding(12).frame(width: 150, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 14).fill(.ultraThinMaterial))
                    .transition(.scale(scale: 0.6, anchor: .top).combined(with: .opacity))
                }
                if sent {
                    Label("追加しました", systemImage: "checkmark.circle.fill").font(.caption.bold()).foregroundStyle(Tone.success)
                        .transition(.push(from: .bottom))
                }
            }.offset(y: -20)
        }
        .task {
            while !Task.isCancelled {
                bubble = false; sent = false
                try? await Task.sleep(for: .seconds(0.8))
                withAnimation(.easeOut(duration: 0.15)) { press = true }
                UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
                try? await Task.sleep(for: .seconds(0.25))
                withAnimation(.spring(duration: 0.3)) { press = false }
                withAnimation(.spring(duration: 0.5, bounce: 0.35)) { bubble = true }
                try? await Task.sleep(for: .seconds(1.3))
                withAnimation(.spring(duration: 0.4)) { sent = true }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                try? await Task.sleep(for: .seconds(1.8))
                withAnimation(.easeOut(duration: 0.3)) { bubble = false; sent = false }
                try? await Task.sleep(for: .seconds(0.5))
            }
        }
    }
}

private struct IslandDemo: View {
    @State private var expanded = false
    @State private var start = Date()
    var body: some View {
        VStack(spacing: 26) {
            ZStack {
                RoundedRectangle(cornerRadius: expanded ? 34 : 22).fill(Color.black)
                    .frame(width: expanded ? 320 : 150, height: expanded ? 120 : 40)
                if expanded {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Image(systemName: "circle.dashed")
                            Text("企画書の構成を決める").bold().lineLimit(1)
                            Spacer()
                            Text(start, style: .timer).monospacedDigit()
                        }
                        HStack {
                            Text("次: 請求書を送る").font(.caption).opacity(0.6)
                            Spacer()
                            Label("完了", systemImage: "checkmark").font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
                                .background(Capsule().fill(.white)).foregroundStyle(.black)
                        }
                    }.foregroundStyle(.white).padding(.horizontal, 22).frame(width: 320).transition(.opacity.combined(with: .scale(scale: 0.8)))
                } else {
                    HStack { Image(systemName: "circle.dashed"); Spacer(); Text(start, style: .timer).monospacedDigit().font(.caption) }
                        .foregroundStyle(.white).padding(.horizontal, 14).frame(width: 150).transition(.opacity)
                }
            }
            HStack(spacing: 12) {
                WidgetTile(title: "今日", lines: ["週次レポートを書く", "請求書を送る"])
                WidgetTile(title: "次の予定", lines: ["16:00 定例", "残り 3件"])
            }.padding(.horizontal, 28)
        }
        .task {
            start = Date()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1.2))
                withAnimation(.spring(duration: 0.6, bounce: 0.3)) { expanded = true }
                UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                try? await Task.sleep(for: .seconds(2.6))
                withAnimation(.spring(duration: 0.5)) { expanded = false }
            }
        }
    }
}

private struct WidgetTile: View {
    let title: String; let lines: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption.bold())
            ForEach(lines, id: \.self) { l in HStack(spacing: 6) { Image(systemName: "circle").font(.caption2); Text(l).font(.caption2).lineLimit(1) } }
            Spacer(minLength: 0)
        }
        .padding(12).frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 20).fill(Color(uiColor: .secondarySystemBackground)))
    }
}

// MARK: - 6 Link: connects by itself; shows the flow between the Mac and the iPhone.

private struct LinkPage: View {
    @EnvironmentObject var model: AppModel
    let done: () -> Void
    @State private var phase: CGFloat = 0
    @State private var shown = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer(minLength: 56)
            ZStack {
                HStack {
                    device("laptopcomputer", "Mac")
                    Spacer()
                    device("iphone", "iPhone")
                }.padding(.horizontal, 40)
                Image(systemName: "icloud").font(.system(size: 40, weight: .light)).offset(y: -70)
                TimelineView(.animation) { tl in
                    let t = tl.date.timeIntervalSinceReferenceDate
                    Canvas { ctx, size in
                        let a = CGPoint(x: 72, y: size.height / 2), b = CGPoint(x: size.width - 72, y: size.height / 2)
                        let c = CGPoint(x: size.width / 2, y: size.height / 2 - 90)
                        var path = Path(); path.move(to: a); path.addQuadCurve(to: b, control: c)
                        ctx.stroke(path, with: .color(.primary.opacity(0.15)), style: StrokeStyle(lineWidth: 1.5, dash: [4, 5]))
                        for k in 0..<4 {
                            for dir in [0.0, 1.0] {
                                var f = (t * 0.35 + Double(k) * 0.25 + dir * 0.125).truncatingRemainder(dividingBy: 1)
                                if dir == 1 { f = 1 - f }
                                let x = pow(1 - f, 2) * a.x + 2 * (1 - f) * f * c.x + f * f * b.x
                                let y = pow(1 - f, 2) * a.y + 2 * (1 - f) * f * c.y + f * f * b.y
                                ctx.fill(Path(ellipseIn: CGRect(x: x - 3.5, y: y - 3.5, width: 7, height: 7)), with: .color(.primary.opacity(dir == 0 ? 0.85 : 0.35)))
                            }
                        }
                    }
                }
            }.frame(height: 330).opacity(shown ? 1 : 0)
            Spacer(minLength: 20)
            VStack(alignment: .leading, spacing: 14) {
                Text("Mac とつなぐ").font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                Text("同じ Apple アカウントなら、\n自動でつながります。").font(.system(size: 30, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                status
                Text("Mac の YOHALIO で 設定 > iPhone >「iPhoneと連携」をオンにしてください。データはあなたの iCloud Drive だけを通ります。")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }.padding(.horizontal, 28)
            Spacer(minLength: 24)
            Button { UINotificationFeedbackGenerator().notificationOccurred(.success); done() } label: {
                Text("YOHALIO をはじめる").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 16)
                    .foregroundStyle(Color(uiColor: .systemBackground)).background(Capsule().fill(Color.primary))
            }.padding(.horizontal, 24).padding(.bottom, 24)
        }
        .onAppear { withAnimation(.easeOut(duration: 0.6)) { shown = true }; Task { await model.sync() } }
    }
    private var status: some View {
        HStack(spacing: 8) {
            if !CloudSync.iCloudAvailable {
                Image(systemName: "exclamationmark.icloud").foregroundStyle(Tone.warning)
                Text("iCloud にサインインすると自動でつながります。今はこの iPhone の中だけで使えます。")
            } else if model.snapshot.generatedAt > 0 {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Tone.success)
                Text("Mac とつながりました")
            } else {
                ProgressView().controlSize(.small)
                Text("Mac からのデータを待っています")
            }
        }.font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
    }
    private func device(_ icon: String, _ name: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon).font(.system(size: 44, weight: .light)).frame(height: 56)
            Text(name).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        }
    }
}

// MARK: - Guide: every operation, in one place (Settings > 使い方).

struct GuideView: View {
    @AppStorage("yohalio.onboarded") private var onboarded = true
    private struct Item: Identifiable { let id = UUID(); let icon: String; let title: String; let how: String }
    private let sections: [(String, [Item])] = [
        ("今日", [
            Item(icon: "circle", title: "完了にする", how: "丸をタップ。Mac にも完了として届きます。"),
            Item(icon: "play.fill", title: "始める", how: "タスクを右へスワイプ。ロック画面と Dynamic Island にタイマーが出ます。"),
            Item(icon: "minus.circle", title: "今日から外す", how: "タスクを左へスワイプ。タスク自体は消えません。"),
            Item(icon: "arrow.uturn.backward", title: "取り消す", how: "右上の矢印。Mac に届く前の操作だけ取り消せます。"),
            Item(icon: "arrow.down", title: "最新にする", how: "画面を下に引っ張ると Mac と同期します。"),
        ]),
        ("Inbox", [
            Item(icon: "arrow.right", title: "タスクに追加", how: "カードを右へ。または ＋ ボタン。"),
            Item(icon: "arrow.left", title: "入れない", how: "カードを左へ。または ✕ ボタン。"),
            Item(icon: "arrow.down", title: "あとで", how: "カードを下へ。今は飛ばして、あとでもう一度見られます。"),
        ]),
        ("追加", [
            Item(icon: "plus", title: "書いて追加", how: "右下の ＋ をタップ。"),
            Item(icon: "mic.fill", title: "話して追加", how: "＋ を長押し。声は iPhone の中で文字になります。"),
            Item(icon: "sparkles", title: "整える", how: "端末内の AI がタスク名を短く整えます。日時は話した言葉から読み取った推定です。"),
        ]),
        ("アプリを開かずに", [
            Item(icon: "waveform", title: "Siri", how: "「Hey Siri、YOHALIO に追加」と言って、内容を話します。"),
            Item(icon: "button.horizontal.top.press", title: "アクションボタン", how: "設定 > アクションボタン > ショートカット で「YOHALIOに追加」を選びます。"),
            Item(icon: "switch.2", title: "コントロールセンター", how: "コントロールを追加 から「YOHALIOに話して追加」を置けます。"),
            Item(icon: "rectangle.3.group", title: "ウィジェット", how: "ホーム画面・ロック画面を長押しして YOHALIO を追加。ホームのウィジェットは丸で完了にできます。"),
        ]),
        ("Mac との連携", [
            Item(icon: "icloud", title: "自動でつながる", how: "同じ Apple アカウントで iCloud Drive がオンなら、設定は Mac 側のスイッチだけです。"),
            Item(icon: "laptopcomputer", title: "Mac 側", how: "YOHALIO の 設定 > iPhone >「iPhoneと連携」をオン。"),
            Item(icon: "icloud.and.arrow.up", title: "未反映のしるし", how: "雲の矢印が付いた操作は、まだ Mac に届いていません。次の同期で届きます。"),
            Item(icon: "moon.zzz", title: "Mac が止まっているとき", how: "Mac がスリープ中や閉じているときも操作はできます。この iPhone に保存され、Mac が起きたら反映されます。Mac の設定で「Macをスリープさせない」をオンにすると届きやすくなります。"),
            Item(icon: "exclamationmark.arrow.triangle.2.circlepath", title: "反映されなかった操作", how: "Mac で先に別の操作がされていた場合などは、今日の画面の上に理由と一緒に出ます。黙って元に戻ることはありません。"),
        ]),
    ]
    var body: some View {
        List {
            Section {
                Button { onboarded = false } label: { Label("紹介をもう一度見る", systemImage: "play.rectangle") }
            }
            ForEach(sections, id: \.0) { s in
                Section(s.0) {
                    ForEach(s.1) { i in
                        HStack(alignment: .top, spacing: 14) {
                            Image(systemName: i.icon).font(.body.weight(.semibold)).frame(width: 28)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(i.title).font(.body.weight(.semibold))
                                Text(i.how).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }.padding(.vertical, 2)
                    }
                }
            }
        }
        .navigationTitle("使い方")
    }
}
