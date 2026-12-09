import Foundation
import SwiftUI

// Mirrors src/core/mobilesync.ts (Snapshot / PhoneOp). Keep the two in step.

struct SnapshotTask: Codable, Identifiable, Hashable {
    var id: String
    var title: String
    var status: String
    var commitment: String
    var version: Int
    var dueDate: String?
    var dueAt: Double?
    var certainty: String
    var scheduledAt: Double?
    var scheduledEnd: Double?
    var todayOn: String?
    var minutes: Int?
    var project: String?
    var projectColor: String?
    var source: String?
    var provider: String?
    var sourceUrl: String?
    var parentId: String?

    var isActive: Bool { (commitment == "accepted" || commitment == "not_required") && !["completed", "cancelled", "detected", "triaged"].contains(status) }
    var isCandidate: Bool { commitment == "proposed" && status == "detected" }
    var isDone: Bool { status == "completed" }
}

struct PlanItem: Codable, Hashable { var taskId: String; var title: String; var start: String; var end: String; var fixed: Bool? }
struct CalEvent: Codable, Hashable, Identifiable { var id: String; var title: String; var startAt: Double; var endAt: Double }
struct DaySchedule: Codable, Hashable { var dayStart: Int; var dayEnd: Int }

struct Snapshot: Codable {
    var v: Int
    var generatedAt: Double
    var day: String
    var schedule: DaySchedule
    var tasks: [SnapshotTask]
    var plan: [PlanItem]
    var events: [CalEvent]
    var applied: [String]
    /// Phone ops the Mac could not carry out (older Macs send none).
    var rejected: [RejectedOp]? = nil
    /// The Mac rewrites mac.json at least this often while it is awake.
    var heartbeatSec: Double? = nil

    static let empty = Snapshot(v: 1, generatedAt: 0, day: "", schedule: .init(dayStart: 540, dayEnd: 1080), tasks: [], plan: [], events: [], applied: [])

    /// True when the Mac has not written for ~3 heartbeats: asleep, closed, or the link is off. Ops wait until it is back.
    func macAsleep(now: Date = Date()) -> Bool {
        guard generatedAt > 0 else { return false }
        return now.timeIntervalSince1970 * 1000 - generatedAt > (heartbeatSec ?? 120) * 3000 + 60_000
    }
}

struct RejectedOp: Codable, Identifiable, Hashable {
    var id: String
    var kind: String
    var result: String
    var at: Double
    var title: String?

    var what: String {
        switch kind {
        case "accept": return "追加"; case "decline": return "見送り"; case "complete": return "完了"
        case "start": return "開始"; case "today": return "今日やるに追加"; case "untoday": return "今日やるから外す"
        default: return "追加"
        }
    }
    var why: String {
        switch result {
        case "NOOP": return "Mac 側で先に別の操作がされていたため"
        case "NOT_FOUND": return "Mac 側でこのタスクが削除されていたため"
        case "CONFLICT", "VERSION_CONFLICT": return "Mac 側で同時に変更されていたため"
        default: return "Mac 側で処理できなかったため(\(result))"
        }
    }
}

enum OpKind: String, Codable { case capture, accept, decline, complete, start, today, untoday }

struct PhoneOp: Codable, Identifiable, Hashable {
    var id: String
    var at: Double
    var kind: OpKind
    var taskId: String?
    var text: String?
    var title: String?
    var dueDate: String?
    var startAt: Double?
    var endAt: Double?
    var minutes: Int?
    var today: Bool?

    static func make(_ kind: OpKind, taskId: String? = nil) -> PhoneOp {
        PhoneOp(id: "op-" + UUID().uuidString.lowercased(), at: Date().timeIntervalSince1970 * 1000, kind: kind, taskId: taskId)
    }
}

/// A task shown on the phone: Mac's last snapshot with the phone's not-yet-applied ops laid over it.
struct TaskView: Identifiable, Hashable {
    var task: SnapshotTask
    var pending: Bool
    var id: String { task.id }
}

extension Date {
    var ms: Double { timeIntervalSince1970 * 1000 }
    init(ms: Double) { self.init(timeIntervalSince1970: ms / 1000) }
    var localDay: String {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        return f.string(from: self)
    }
}

enum Tone {
    static let ink = Color.primary
    static let sub = Color.secondary
    static let line = Color.primary.opacity(0.12)
    static let surface = Color.primary.opacity(0.05)
    static let success = Color(red: 0x1F / 255, green: 0x7A / 255, blue: 0x4D / 255)
    static let warning = Color(red: 0xB4 / 255, green: 0x53 / 255, blue: 0x09 / 255)
    static let danger = Color(red: 0xC5 / 255, green: 0x3A / 255, blue: 0x2F / 255)

    static func project(_ hex: String?) -> Color {
        guard let hex, hex.hasPrefix("#"), let v = UInt32(hex.dropFirst(), radix: 16) else { return .secondary }
        return Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

func hm(_ ms: Double) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "ja_JP"); f.dateFormat = "H:mm"
    return f.string(from: Date(ms: ms))
}

/// Due label that never invents a time: date-only stays date-only, guesses say so.
func dueLabel(_ t: SnapshotTask, now: Date = Date()) -> String? {
    let cal = Calendar.current
    var day: Date?
    if let a = t.dueAt { day = Date(ms: a) }
    else if let d = t.dueDate { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; day = f.date(from: d) }
    guard let day else { return nil }
    let diff = cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: day)).day ?? 0
    var s: String
    switch diff {
    case ..<0: s = "期限切れ"
    case 0: s = "今日まで"
    case 1: s = "明日まで"
    default:
        let f = DateFormatter(); f.locale = Locale(identifier: "ja_JP"); f.dateFormat = "M/d(E)まで"; s = f.string(from: day)
    }
    if t.dueAt != nil { s = hm(t.dueAt!) + " " + s }
    return t.certainty == "inferred" ? s + "?" : s
}
