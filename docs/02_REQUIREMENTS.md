# 02 — Requirements

優先度: P0=MVP、P1=完成版への拡張、P2=将来。PoCはP0全機能ではなく縦切り最小実証。

| ID | 機能 | 優先度 | 受け入れ条件 |
|---|---|---|---|
| CAP-01 | 手動・自然言語登録 | P0 | AIなしでもCRUD、期限なし可 |
| CAP-02 | Slack差分取得・抽出 | P0 | 許可対象・出典・同期状態 |
| CAP-03 | 重複検出 | P0 | 同じ外部IDで重複なし、曖昧な統合は確認 |
| CAP-04 | 変更/取消検出 | P0 | ユーザー修正を上書きしない |
| CAP-05 | 音声・画像・PDF・共有メニュー | P1 | 明示入力、抽出根拠 |
| TASK-01 | CRUD・状態・依存・担当・完了条件 | P0 | 状態と担当を分離、循環拒否 |
| TASK-02 | 引き受け状態 | P0 | 候補と既承諾を区別 |
| TASK-03 | 繰返し・待機・テンプレート | P1 | 完了/次回を区別 |
| DEC-01 | 優先度・Next Action | P0 | 根拠と手動固定、条件不足は明示 |
| DEC-02 | 容量・延期・縮小・委任 | P0 | レビュー時間を含めて負荷計算 |
| PLAN-01 | 日/週/月・固定/柔軟/保護/期限 | P0 | 重複・保護違反0 |
| PLAN-02 | 再計画・変更差分・Undo | P0 | 直近/進行中は固定、競合再計算 |
| PLAN-03 | ドラッグ/リサイズ | P1 | 検証後に確定 |
| PROJ-01 | プロジェクト・目標・マイルストーン | P0 | タスク件数と成果物の完成度を区別 |
| PROJ-02 | 資料関連・ブロック検出 | P1 | 出典リンク・依存表示 |
| AG-01 | Manager・Executor・AI認証 | P0 | 公式利用条件の確認、モック代替 |
| AG-02 | リサーチ・資料作成 | P0 | 許可範囲・成果物・検証・停止 |
| AG-03 | 承認・履歴・復旧 | P0 | 未承認実行なし、曖昧な外部結果は再照合 |
| AG-04 | MCP/Skills拡張・コード編集 | P1 | 審査・隔離・最小権限 |
| MEM-01 | 方針と記憶のCRUD | P0 | 根拠・スコープ・削除 |
| MEM-02 | 自動記憶、意味検索、統計 | P1 | 許可と保持期限、誤推定修正 |
| INT-01 | Slack/Google Calendar | P0 | 実機認証・データポリシーがゲート |
| INT-02 | Notion Calendar共通ソース | P0 | 重複なし・対応範囲明示（Notion DB経由を含む） |
| INT-03 | Notion/GitHub/Drive/Apple/Outlook/Discord/Figma | P1 | 各サービス別ゲート、順次実装 |
| INT-04 | Google Workspace provider選択・診断 | P0 | 公式MCP/CLIと条件付きGasAPI、権限拒否時に迂回しない |
| INT-05 | Gmail読み取り・課題候補 | P0候補 | 同意・データポリシー・実接続合格後。未合格ならP1 |
| INT-06 | Classroom課題・本人提出状態 | P0候補 | 同上、期限変換・重複排除・unknown表示 |
| INT-07 | GasAPI差分同期 | P0候補 | Gmail history、Calendar syncの対応版のみ。旧版は許可済み範囲の再取得 |
| AMB-01 | メニューバー、Cmd+K、必要な通知 | P0 | 自動化停止と未同期表示 |
| AMB-02 | スマホ・ウィジェット・同期 | P2 | 最小モバイル機能 |
| SEC-01 | Keychain、権限、承認、サンドボックス、監査 | P0 | fail-closed、重要副作用禁止 |
| SEC-02 | エクスポート・削除・バックアップ/復元 | P0 | 派生データ・復元後のポリシー確認 |

## 状態
Task.status: detected, triaged, ready, in_progress, blocked, waiting, paused, review, completed, cancelled, archived, failed。commitment: proposed, accepted(=タスクに追加済み), declined, not_required。today_on: ユーザーが「今日やる」を選んだ日付(YYYY-MM-DD、ローカル)。今日の計画には today_on=今日 か作業中のタスクだけを入れる。execution_type: human, agent, hybrid。未承諾の依頼を実行/外部約束しない。TaskとAgentRunの状態は独立。

## 非機能（目標）
起動2秒、画面遷移100ms、ローカル検索100ms、DB更新50ms程度をApple Silicon実機で計測。ネット/AI時間は別計測。JA/EN、明暗テーマ、キーボード操作、読み上げ・フォーカス、減速アニメーション。オフラインでCRUD・検索・ローカル計画、同期状態の明示。実測前は達成済み表示禁止。

## 実装しないもの
決済・契約・無許可の外部操作・無制限バックグラウンドAI・全画面監視・キーログ。24h常時稼働を保証しない。
