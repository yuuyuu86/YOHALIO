# YOHALIO for iPhone

SwiftUI app (iOS 26+). Project is generated: `cd ios && xcodegen generate`, then open `YOHALIO.xcodeproj`.

## Mac との連携
iCloud Drive の `YOHALIO/` フォルダ経由(サーバーなし)。
- `mac.json` … Mac だけが書く。タスク・今日の計画・予定・反映済みの操作ID。
- `phone-<端末ID>.jsonl` … その iPhone だけが書く。未反映の操作(capture / accept / decline / complete / start / today / untoday)。
Mac は操作IDで一度だけ反映し(`mobile_ops`)、iPhone は `applied` に載った操作を消す。仕様は `src/core/mobilesync.ts`。

## iPhone だけの機能
- Siri / アクションボタン / ショートカット: 「YOHALIOに追加」(アプリを開かない)、「YOHALIOに話して追加」
- コントロールセンター/ロック画面のボタン: 話して追加
- 音声は端末内で文字化(SFSpeechRecognizer, on-device)、タイトル整理は Apple Intelligence(Foundation Models)。日時はルールで読み、推定として送る
- ウィジェット: ホーム(小/中/大、チェックで完了)、ロック画面(次の予定・今日のタスク)
- Live Activity: 「始める」でロック画面と Dynamic Island に作業中タスクとタイマー、完了ボタン

## シミュレータで試す(DEBUG のみ)
`xcrun simctl launch <device> app.yohalio.ios -linkFolder <フォルダ>` でフォルダ選択を省略できる。
