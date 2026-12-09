import Foundation
import Speech
import AVFoundation

/// Speech to text on the device only (requiresOnDeviceRecognition). Audio never leaves the phone.
@MainActor
final class SpeechCapture: ObservableObject {
    @Published var text = ""
    @Published var listening = false
    @Published var problem: String?

    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ja-JP"))
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?

    func start() async {
        problem = nil
        let auth = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
        guard auth == .authorized else { problem = "音声認識が許可されていません(設定 > YOHALIO)"; return }
        guard await AVAudioApplication.requestRecordPermission() else { problem = "マイクが許可されていません(設定 > YOHALIO)"; return }
        guard let recognizer, recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else { problem = "この端末では端末内の音声認識が使えません。文字で入力してください"; return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.requiresOnDeviceRecognition = true
            req.shouldReportPartialResults = true
            req.addsPunctuation = true
            request = req
            let input = engine.inputNode
            input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buf, _ in req.append(buf) }
            engine.prepare(); try engine.start()
            listening = true
            task = recognizer.recognitionTask(with: req) { [weak self] result, error in
                Task { @MainActor in
                    guard let self else { return }
                    if let result { self.text = result.bestTranscription.formattedString; if result.isFinal { self.stop() } }
                    if error != nil { self.stop() }
                }
            }
        } catch { problem = "録音を始められませんでした"; stop() }
    }

    func stop() {
        guard listening || task != nil else { return }
        engine.stop(); engine.inputNode.removeTap(onBus: 0)
        request?.endAudio(); task?.cancel()
        request = nil; task = nil; listening = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
