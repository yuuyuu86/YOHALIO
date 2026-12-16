import SwiftUI

/// The shared screen shape (same as the calendar): a white top that curves down into a black band,
/// then a white sheet that curves back up. Built from List rows so swipe actions keep working.
enum Band {
    static let radius: CGFloat = 36
    /// White in light mode; in dark mode a dark gray, so the black band still reads as the black band.
    static var paper: Color { Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.12, alpha: 1) : .white }) }
    /// The band is black in both modes.
    static var ink: Color { .black }
    /// Text and marks on the band.
    static var onInk: Color { .white }
}

extension View {
    /// White top (outside a List): curves down into the black band; its height animates on tab switch.
    func bandTop() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .bandMorph("header")
            .background(Band.ink.overlay(UnevenRoundedRectangle(bottomLeadingRadius: Band.radius, bottomTrailingRadius: Band.radius, style: .continuous).fill(Band.paper)))
    }
    /// Black band (outside a List); its height animates on tab switch.
    func bandMiddle() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .bandMorph("band")
            .background(Band.ink)
            .zIndex(1)
    }
    /// The scrolling white sheet: curves up out of the band and fills the rest of the screen.
    func sheetShape() -> some View {
        frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Band.ink.overlay(UnevenRoundedRectangle(topLeadingRadius: Band.radius, topTrailingRadius: Band.radius, style: .continuous).fill(Band.paper)))
            .clipShape(UnevenRoundedRectangle(topLeadingRadius: Band.radius, topTrailingRadius: Band.radius, style: .continuous))
            // Black only behind the two top corners — not under the tab bar.
            .background(alignment: .top) { Band.ink.frame(height: Band.radius) }
    }
    /// White top area whose bottom corners curve into the black band below.
    func bandHeader() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .bandMorph("header")
            .background(Band.ink.overlay(UnevenRoundedRectangle(bottomLeadingRadius: Band.radius, bottomTrailingRadius: Band.radius, style: .continuous).fill(Band.paper)))
            .bandRowChrome()
    }
    /// The black band in the middle.
    func bandBlack() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .bandMorph("band")
            .background(Band.ink)
            .bandRowChrome()
    }
    /// A plain row on the white sheet.
    func sheetRow() -> some View {
        listRowBackground(Color.clear).listRowSeparatorTint(Color.primary.opacity(0.08))
            .listRowInsets(EdgeInsets(top: 10, leading: 20, bottom: 10, trailing: 20))
    }
    fileprivate func bandRowChrome() -> some View {
        listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Band.ink)
    }
    /// List settings every band screen uses.
    func bandList() -> some View {
        listStyle(.plain).scrollContentBackground(.hidden).background(Band.paper).listSectionSpacing(0)
            .environment(\.defaultMinListRowHeight, 0)
    }
}

/// Where the white sheet starts: curves up out of the black band.
struct SheetTop: View {
    var title: String? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title { Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 4) }
            else { Color.clear.frame(height: 22) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Band.ink.overlay(UnevenRoundedRectangle(topLeadingRadius: Band.radius, topTrailingRadius: Band.radius, style: .continuous).fill(Band.paper)))
        .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Band.ink)
    }
}

/// A small section label on the sheet.
struct SheetLabel: View {
    let text: String
    var body: some View {
        Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
            .padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
}

/// White pill on black (for the one key fact in a band).
struct BandPill: View {
    let text: String
    var body: some View {
        Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(Band.ink)
            .padding(.horizontal, 10).padding(.vertical, 4).background(Capsule().fill(Band.onInk))
    }
}

/// Heights of the white top and the black band on the tab shown last.
enum BandMetrics { static var last: [String: CGFloat] = [:] }

/// When a tab comes up, its white top and black band start at the heights they had on the previous tab
/// and ease to their own. Both set their start height in the same frame and animate on the same tick
/// with the same spring, so the white sheet below moves in one direction only.
struct BandMorph: ViewModifier {
    let key: String
    @State private var height: CGFloat? = nil
    @State private var natural: CGFloat = 0
    @State private var top: CGFloat = 0
    @State private var visible = false
    /// The white top starts at different heights on different tabs (some have a toolbar), so it matches
    /// the previous tab by its bottom edge on screen; the band below then matches by height.
    private var byEdge: Bool { false }   // every band screen shares the same top bar, so heights line up
    func body(content: Content) -> some View {
        content
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { h in
                natural = h
                if visible && height == nil { BandMetrics.last[key] = byEdge ? top + h : h }
            }
            .frame(height: height, alignment: .top)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { y in
                top = y
                if visible && height == nil && byEdge { BandMetrics.last[key] = y + natural }
            }
            .clipShape(Rectangle().inset(by: height == nil ? -2000 : 0))   // clip only while morphing (a thrown card may leave the band)
            .onAppear {
                visible = true
                let mine = byEdge ? top + natural : natural
                guard let saved = BandMetrics.last[key], abs(saved - mine) > 1 else {
                    if natural > 0 { BandMetrics.last[key] = mine }; return
                }
                let prev = max(0, byEdge ? saved - top : saved)
                var t = Transaction(); t.disablesAnimations = true
                withTransaction(t) { height = prev }
                DispatchQueue.main.async {
                    guard natural > 0 else { height = nil; return }
                    withAnimation(.spring(response: 0.42, dampingFraction: 0.9)) { height = natural } completion: {
                        height = nil; BandMetrics.last[key] = byEdge ? top + natural : natural
                    }
                }
            }
            .onDisappear { visible = false }
    }
}

extension View {
    func bandMorph(_ key: String) -> some View { modifier(BandMorph(key: key)) }
}


/// The same top bar on every band screen (the O on the left, sync on the right), so the white tops all start
/// at the same place and the tab-switch animation can match them by height.
struct AppBar: ViewModifier {
    @EnvironmentObject var model: AppModel
    @State private var showAbout = false
    var extra: AnyView? = nil
    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showAbout = true } label: {
                        Image("Symbol").resizable().scaledToFit().frame(width: 22, height: 22)
                    }.accessibilityLabel("YOHALIO について")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if let extra { extra }
                    Button { Task { await model.sync() } } label: {
                        Image(systemName: "arrow.clockwise").fontWeight(.semibold)
                            .symbolEffect(.rotate, isActive: model.syncing)
                    }.disabled(model.syncing).accessibilityLabel("Mac と同期")
                }
            }
            .sheet(isPresented: $showAbout) { AboutSheet().presentationDetents([.medium]).presentationDragIndicator(.visible) }
    }
}

extension View {
    func appBar(extra: AnyView? = nil) -> some View { modifier(AppBar(extra: extra)) }
}

// MARK: - Liquid header

/// A rectangle whose top (or bottom) edge is liquid: rounded corners, and a middle that swells toward the
/// other surface. Two of these facing each other pinch the black between them like a drop of ink.
struct LiquidCap: Shape {
    var radius: CGFloat
    var bulge: CGFloat
    var top: Bool
    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(radius, bulge) }
        set { radius = newValue.first; bulge = newValue.second }
    }
    func path(in r: CGRect) -> Path {
        var p = Path()
        let rad = max(0, min(radius, r.width / 2))
        let span = r.width - 2 * rad
        if top {
            let y = r.minY, b = -bulge
            p.move(to: CGPoint(x: r.minX, y: r.maxY))
            p.addLine(to: CGPoint(x: r.minX, y: y + rad))
            p.addQuadCurve(to: CGPoint(x: r.minX + rad, y: y), control: CGPoint(x: r.minX, y: y))
            p.addCurve(to: CGPoint(x: r.maxX - rad, y: y),
                       control1: CGPoint(x: r.minX + rad + span * 0.28, y: y + b * 1.33),
                       control2: CGPoint(x: r.maxX - rad - span * 0.28, y: y + b * 1.33))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: y + rad), control: CGPoint(x: r.maxX, y: y))
            p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        } else {
            let y = r.maxY, b = bulge
            p.move(to: CGPoint(x: r.minX, y: r.minY))
            p.addLine(to: CGPoint(x: r.minX, y: y - rad))
            p.addQuadCurve(to: CGPoint(x: r.minX + rad, y: y), control: CGPoint(x: r.minX, y: y))
            p.addCurve(to: CGPoint(x: r.maxX - rad, y: y),
                       control1: CGPoint(x: r.minX + rad + span * 0.28, y: y + b * 1.33),
                       control2: CGPoint(x: r.maxX - rad - span * 0.28, y: y + b * 1.33))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: y - rad), control: CGPoint(x: r.maxX, y: y))
            p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        }
        p.closeSubpath()
        return p
    }
}

/// State of a melting black panel. `melt` follows the list's scroll one to one; `stretch` follows the scroll's
/// speed and springs back with a wobble, so the white edges swell and settle like liquid.
@Observable final class Liquid {
    var melt: CGFloat = 0
    var stretch: CGFloat = 0
    var y: CGFloat = 0
    var panelH: CGFloat = 180
    /// Where the white top ends and where the goo layer starts, both in screen points.
    var headerBottom: CGFloat = 0
    /// Height of the white top, so the list can start under it.
    var headerH: CGFloat = 0
    /// How far the middle may pinch (1 = until it breaks). The Inbox keeps it below breaking.
    var pinchLimit: CGFloat = 1
    /// How far the white top has been carried up: nothing while the black melts, then one to one with the list.
    var carry: CGFloat { -max(0, y - panelH) }
    var gooTop: CGFloat = 0
    private var settle: DispatchWorkItem?

    var radius: CGFloat { Band.radius * (1 - melt) }
    /// The black between the white top and the white sheet.
    var gap: CGFloat { max(0, panelH - y) }
    /// How far each white edge swells toward the other. Clamped so the two just meet and pinch, never cross.
    var bulge: CGFloat {
        let raw = (sin(.pi * min(1, melt)) * 10 + stretch * 0.6) * min(1, (1 - melt) * 5)
        return max(-16, min(raw, gap / 2 - 0.5))
    }

    /// The offset the list reports when it is at rest at the top (a List adds its own top inset).
    private var base: CGFloat?
    /// The list's raw content offset at rest, for snapping.
    var restOffset: CGFloat?
    /// Where to send the list when it comes to rest part way: fully shut past half, else fully open.
    /// In the same units as the offset `scrolled` receives (before the resting offset is taken off).
    func snapTarget() -> CGFloat? {
        guard y > 0.5, y < panelH - 0.5 else { return nil }
        return lastRaw - y + (y > panelH * 0.5 ? panelH : 0)
    }
    private var lastRaw: CGFloat = 0
    func scrolled(_ rawY: CGFloat) {
        lastRaw = rawY
        let newY = rawY - (base ?? 0)
        let v = newY - y
        y = newY
        melt = min(1, max(0, newY / max(1, panelH)))
        _ = v
    }
    /// Inbox: the sheet is pulled up against a rubber band (it never stays there).
    func pull(_ p: CGFloat) {
        let v = p - y
        y = p
        melt = min(1, p / 320)
        stretch = max(-18, min(18, v * 1.6))
    }
    /// Let go: the sheet springs back to where it was, wobbling on the way.
    func release() {
        withAnimation(.spring(response: 0.6, dampingFraction: 0.32)) { y = 0; melt = 0; stretch = 0 }
    }
    func reset() { y = 0; melt = 0; withAnimation(.spring(response: 0.5, dampingFraction: 0.5)) { stretch = 0 } }
}

extension View {
    /// The words on the melting panel blur, shrink a little and fade as the sheet rises over them.
    func meltingContent(_ l: Liquid) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.size.height } action: { l.panelH = max(1, $0) }
            .blur(radius: l.melt * 10)
            .scaleEffect(1 - 0.06 * l.melt, anchor: .top)
            .opacity(Double(max(0, 1 - l.melt * 1.4)))
            .frame(height: l.gap, alignment: .top)
            .frame(maxWidth: .infinity)
            .clipped()
    }
    /// The white top: its paper is drawn by the goo layer, which needs to know where it ends.
    func liquidTop(_ l: Liquid) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { l.headerBottom = $0 }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { l.headerH = $0 }
            .zIndex(2)
    }
    /// Black behind everything and the liquid paper on top of it; the screen's own content goes above.
    func liquidScreen(_ l: Liquid) -> some View {
        background { GooLayer(l: l) }
            .background(Band.paper.ignoresSafeArea())
    }
}

/// The black band drawn as a liquid on the paper: the band's outline is blurred and put through a threshold, so
/// where it gets thin it breaks with round ends, and the pieces pull back to the sides as round drops.
struct GooLayer: View {
    var l: Liquid
    private let pad: CGFloat = 40

    var body: some View {
        GeometryReader { g in
            InkBand(top: l.headerBottom - l.gooTop, gap: l.gap, melt: l.melt, radius: Band.radius, pinchLimit: l.pinchLimit,
                    left: pad, width: g.size.width - 2 * pad)
                .fill(.black)
        }
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { l.gooTop = $0 }
        .blur(radius: 7)
        .layerEffect(ShaderLibrary.gooThreshold(.color(Band.ink)), maxSampleOffset: .zero)
        .padding(-pad)
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}

/// The black between the white top (bottom corners rounded) and the white sheet (top corners rounded).
/// As `melt` goes 0 → 1 the band pinches in the middle (a little tilted and wavy, like a real liquid), breaks
/// there, and the two halves shrink back into the sides until nothing is left.
struct InkBand: Shape {
    var top: CGFloat
    var gap: CGFloat
    var melt: CGFloat
    var radius: CGFloat
    var pinchLimit: CGFloat = 1
    var left: CGFloat
    var width: CGFloat
    var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, CGFloat> {
        get { AnimatablePair(AnimatablePair(top, gap), melt) }
        set { top = newValue.first.first; gap = newValue.first.second; melt = newValue.second }
    }

    func path(in r: CGRect) -> Path {
        let m = min(1, max(0, melt))
        let R = min(radius * (1 - m), width / 2)
        let sheetTop = top + gap
        let pinch = min(smooth(0, 0.5, m) * 1.08, pinchLimit)
        let sigma = 0.32 + 1.5 * smooth(0.45, 1, m)
        // Irregular from the first pixel of scroll (a tilt and two waves), calming again as it closes.
        let life = smooth(0, 0.12, m) * (1 - smooth(0.8, 1, m))
        // Corner arcs: how far the white corner cuts into the black at screen x.
        func corner(_ sx: CGFloat) -> CGFloat {
            let d = min(sx, width - sx)
            if R <= 0 { return 0 }
            if d <= 0 { return R }
            if d >= R { return 0 }
            return R - sqrt(R * R - (R - d) * (R - d))
        }
        let n = 120
        var upper: [CGPoint] = [], lower: [CGPoint] = []
        for i in 0...n {
            let x = r.minX + r.width * CGFloat(i) / CGFloat(n)
            let sx = x - left
            let u = (sx / max(1, width) - 0.52) * 2
            let bell = exp(-pow(u / sigma, 2))
            let d = gap / 2 * pinch * bell
            let t = sx / max(1, width) * 2 * .pi
            let tilt = -10 * life * u
            let waveLow = life * (7 * sin(t * 1.3 + 0.8) + 3 * sin(t * 3.1 + 2.1))
            let waveHigh = life * (4 * sin(t * 2.2 + 2.0) + 2 * sin(t * 4.3 + 0.4))
            var y1 = top - corner(sx) + d + tilt + waveHigh
            var y2 = sheetTop + corner(sx) - d + tilt + waveLow
            if y2 < y1 { let mid = (y1 + y2) / 2; y1 = mid; y2 = mid }
            upper.append(CGPoint(x: x, y: y1))
            lower.append(CGPoint(x: x, y: y2))
        }
        var p = Path()
        p.move(to: upper[0])
        for q in upper.dropFirst() { p.addLine(to: q) }
        for q in lower.reversed() { p.addLine(to: q) }
        p.closeSubpath()
        return p
    }
}

/// Let go part way and the panel is pulled the rest of the way: shut if past half, else back open.
struct MeltSnap: ScrollTargetBehavior {
    var rest: CGFloat
    var limit: CGFloat
    func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
        let y = target.rect.minY - rest
        guard y > 0.5, y < limit - 0.5 else { return }
        target.rect.origin.y = rest + (y > limit * 0.5 ? limit : 0)
    }
}

private func smooth(_ a: CGFloat, _ b: CGFloat, _ x: CGFloat) -> CGFloat {
    let t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
}

/// A white piece whose one edge reaches toward the other piece by half of what the black between them gives up:
/// the black is as thick as `gap` at rest, thins in the middle as the whites approach, and once they touch it is
/// two wedges that taper to nothing toward the centre and shrink back to the sides as `contact` goes to 1.
struct MeltEdge: Shape {
    var radius: CGFloat
    var gap: CGFloat
    var approach: CGFloat
    var contact: CGFloat
    var half: CGFloat
    var top: Bool
    var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, AnimatablePair<CGFloat, CGFloat>> {
        get { AnimatablePair(AnimatablePair(radius, gap), AnimatablePair(approach, contact)) }
        set { radius = newValue.first.first; gap = newValue.first.second; approach = newValue.second.first; contact = newValue.second.second }
    }

    /// How far this edge moves toward the other at x.
    private func reach(_ x: CGFloat, _ cx: CGFloat) -> CGFloat {
        let u = min(1, abs(x - cx) / max(1, half))
        let c = min(0.999, contact)
        let taper = pow(min(1, max(0, (u - c) / (1 - c))), 1.7)
        let black = gap * ((1 - approach) + approach * taper)
        // Where the whites meet they overlap a little, so the join has no seam.
        return (gap - black) / 2 + 5 * approach * (1 - min(1, black / 8))
    }

    func path(in r: CGRect) -> Path {
        var p = Path()
        let rad = max(0, min(radius, r.width / 2))
        let cx = r.midX
        let n = 96
        let sign: CGFloat = top ? -1 : 1
        let y = top ? r.minY : r.maxY
        let back = top ? r.maxY : r.minY
        func pt(_ x: CGFloat) -> CGPoint { CGPoint(x: x, y: y + sign * reach(x, cx)) }
        p.move(to: CGPoint(x: r.minX, y: back))
        p.addLine(to: CGPoint(x: r.minX, y: y - sign * rad))
        p.addQuadCurve(to: pt(r.minX + rad), control: CGPoint(x: r.minX, y: y + sign * reach(r.minX, cx)))
        for i in 1...n {
            p.addLine(to: pt(r.minX + rad + (r.width - 2 * rad) * CGFloat(i) / CGFloat(n)))
        }
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: y - sign * rad), control: CGPoint(x: r.maxX, y: y + sign * reach(r.maxX, cx)))
        p.addLine(to: CGPoint(x: r.maxX, y: back))
        p.closeSubpath()
        return p
    }
}
