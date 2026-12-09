import Foundation
import UIKit

/// Reads mac.json and writes phone-<device>.jsonl in the iCloud Drive "YOHALIO" folder the user picked.
/// The phone writes only its own file; the Mac writes only mac.json. No server of ours in between.
enum CloudSync {
    private static let bookmarkKey = "yohalio.folderBookmark"
    private static let deviceKey = "yohalio.deviceId"
    private static let defaults = UserDefaults(suiteName: SharedStore.group) ?? .standard

    static var deviceId: String {
        if let d = defaults.string(forKey: deviceKey) { return d }
        let d = UUID().uuidString.lowercased(); defaults.set(d, forKey: deviceKey); return d
    }
    static var isLinked: Bool { defaults.data(forKey: bookmarkKey) != nil }

    static func link(folder url: URL) throws {
        let ok = url.startAccessingSecurityScopedResource(); defer { if ok { url.stopAccessingSecurityScopedResource() } }
        let data = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
        defaults.set(data, forKey: bookmarkKey)
    }
    static func unlink() { defaults.removeObject(forKey: bookmarkKey) }

    enum SyncError: LocalizedError {
        case notLinked, folderGone, noMacFile
        var errorDescription: String? {
            switch self {
            case .notLinked: return "iCloud Drive の YOHALIO フォルダがまだ選ばれていません"
            case .folderGone: return "フォルダにアクセスできません。もう一度選んでください"
            case .noMacFile: return "Mac からのデータがまだありません。Mac の設定で「iPhoneと連携」をオンにしてください"
            }
        }
    }

    private static func folder() throws -> URL {
        guard let data = defaults.data(forKey: bookmarkKey) else { throw SyncError.notLinked }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else { throw SyncError.folderGone }
        if stale { try? link(folder: url) }
        return url
    }

    /// One round: send pending ops, read the Mac's snapshot, drop ops the Mac has applied.
    @discardableResult
    static func sync() throws -> Snapshot {
        let dir = try folder()
        guard dir.startAccessingSecurityScopedResource() else { throw SyncError.folderGone }
        defer { dir.stopAccessingSecurityScopedResource() }

        let coordinator = NSFileCoordinator()
        // 1) Our log = every op the Mac has not confirmed yet. Rewritten whole; only this phone writes it.
        let log = dir.appendingPathComponent("phone-\(deviceId).jsonl")
        let enc = JSONEncoder()
        let lines = SharedStore.pending().compactMap { try? enc.encode($0) }.compactMap { String(data: $0, encoding: .utf8) }
        let body = Data((lines.joined(separator: "\n") + (lines.isEmpty ? "" : "\n")).utf8)
        var writeErr: Error?
        var coordErr: NSError?
        coordinator.coordinate(writingItemAt: log, options: .forReplacing, error: &coordErr) { url in
            do { try body.write(to: url, options: .atomic) } catch { writeErr = error }
        }
        if let e = coordErr ?? writeErr { throw e }

        // 2) The Mac's snapshot.
        let mac = dir.appendingPathComponent("mac.json")
        try? FileManager.default.startDownloadingUbiquitousItem(at: mac)
        var data: Data?
        coordinator.coordinate(readingItemAt: mac, options: [], error: &coordErr) { url in data = try? Data(contentsOf: url) }
        guard let data else { throw SyncError.noMacFile }
        let snap = try JSONDecoder().decode(Snapshot.self, from: data)
        let old = SharedStore.snapshot()
        if snap.generatedAt >= old.generatedAt { SharedStore.saveSnapshot(snap) }
        SharedStore.prune(applied: Set(snap.applied))
        SharedStore.reloadWidgets()
        return snap
    }
}
