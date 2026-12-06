# 18 — 利用者の操作・判断が必要な項目(2026-12-06)

実装側で進められる範囲(モック・ローカル・単体/e2e・計測)は完了済み。以下はAI側では実行できない/してはいけない項目。完了したらゲート(docs/14)を更新し、該当する実接続の実装に進む。

| # | ゲート | 必要な操作・判断 | 完了後にAIが行うこと |
|---|---|---|---|
| 1 | G1/G2 | OpenAIへ適格性を確認(下の文面案)。回答が「対象」なら、公式のサインインをあなたがブラウザで実行 | Sign in with ChatGPT(PKCE+loopback)と Codex app-server の接続、停止/承認/サンドボックスの検証 |
| 2 | G9/G10 | 学校/組織の管理者ポリシー確認、自分のApps Scriptデプロイ、読み取り専用キー(Settings の「GasAPI の接続情報」から入力。Electron safeStorage で暗号化保存。チャットに貼らない) | GasAPI診断・Classroom/Gmail/Calendarの実同期検証(入力欄は実装済み。保存した情報では、ゲート合格まで通信しない) |
| 3 | G4 | Google Calendar の公式接続の許可。Notion Calendar は同じ共通ソースを読むため追加の同期実装は不要 | 重複・繰返し・削除の実環境確認 |
| 4 | G3 | テスト用Slackワークスペースと取得チャンネルの指定(仕事用は組織承認後) | 選択範囲の取得・抽出・重複防止の検証 |
| 5 | 署名 | 自分名義の Developer ID Application 証明書を用意し `CSC_NAME` を指定、公証用に `APPLE_ID` / app用パスワード / `APPLE_TEAM_ID` を環境変数で設定(チャットに貼らない) | `npm run dist` と Gatekeeper 検証、Dock表示確認 |
| 6 | B08 | 商標検索(J-PlatPat等)、ドメイン取得の要否判断、appIdの確定 | appId・LICENSE注記の更新 |
| 7 | 判断 | クラウド同期(Cloudflare、費用)・意味検索(ローカルモデルのDL)を作るか | 必要性と費用を見積もった上で実装 |
| 8 | G7 | 数時間以上の実機稼働・スリープ復帰・ChatGPT利用枠の観測は実機/実接続が必要 | 観測用のログ/スクリプトを用意し結果を記録 |
| 9 | 履歴 | 公開済みコミットにメールアドレスが含まれる。noreply化する場合は履歴書き換え(force push)の承認 | `git filter-repo` 等で書き換え |

## OpenAIへの問い合わせ文面案(送信はあなたが行う)
件名: Sign in with ChatGPT のOSS/ローカル向け利用の適格性について

I'm building YOHALIO, a local-first macOS desktop task-planning app (Electron), released as open source under the MIT license (https://github.com/yuuyuu86/YOHALIO). It runs entirely on the user's machine and has no hosted backend. I'd like to use "Sign in with ChatGPT" plan usage with the Codex app-server, as described in your open-source/locally-hosted documentation. Could you confirm: (1) whether a personal, locally run MIT-licensed app qualifies; (2) whether the source repository must be public; (3) whether any extra billing applies beyond the user's ChatGPT plan limits; (4) how to stop a running Codex app-server turn and how approval/sandbox events are exposed. Thank you.
