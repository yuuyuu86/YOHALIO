# 14 — Development plan

## Phase 0 — PoC
- P0a: mockで縦切り（合成Slack依頼→構造化→SQLite→計画→Executor成果物→確認）。最小UI/CLIで可。
- P0b: 公式ChatGPT認証・Responses・app-server、実Slack、Google Calendar/Notion Calendar共通元、権限隔離を個別に検証。ユーザーの明示許可がないものはBLOCKED。
- P0c: 実データ利用条件を確定、利用枠・費用・スリープ復帰・停止・失敗復旧を確認。Go/No-Goを記録。

## Phase 1 — Core
Electron、preload IPC、SQLite migrations、Today/Inbox/Projects/Calendar、手動CRUD、依存、状態、保護時間、バックアップ。全画面ナビと必要な空/エラー状態を実装。外部サービスなしでも利用可能。

## Phase 2 — Automation
Slack・Google Calendar、Notion Calendarの共通元（Notion DB日付を含む）。差分・出典・データポリシー・タスクに追加したかどうか・Next Action・計画変更とUndo。利用枠制御、メニューバー/通知。実環境は許可済みのものだけ。

## Phase 3 — Agent / MVP完成
Manager/Executor、調査/資料、実行履歴、停止、確認、記憶の基本、Settings。安全なツールゲート・成果物レビュー・エラー復旧。P0受け入れテストを完了。

## Phase 4 — Expansion
未合格のGmail/Classroom・GitHub/Notion拡張、その他サービス、意味検索、MCP/Skills自由追加、コード編集、カスタムAgent、モバイル、Cloudflare同期、共同管理。必要性と費用を先に検証。

## Go/No-Go gate
| Gate | 合格条件 | 現状 |
|---|---|---|
| G1 | 公式ChatGPT利用条件・実応答 | NOT_RUN |
| G2 | app-server 実行/停止/成果物 | NOT_RUN |
| G3 | Slack選択範囲・抽出 | NOT_RUN |
| G4 | Calendar/Notion Calendar共通元 | NOT_RUN |
| G5 | 未承認副作用拒否・隔離 | NOT_RUN |
| G6 | AIなし基本機能 | NOT_RUN |
| G7 | 実際の利用枠・追加費用 | NOT_RUN |
| G8 | 縦切り体験 | NOT_RUN |

本格的な外部連携/自律実行は該当ゲートがPASSになってから。モックと基本機能は並行可能。利用者の明示承認が要る箇所をまとめる。No-Go時は利用条件に沿って代替、または機能延期。

## Done
コード・テスト・README・画面画像・実行ログ・未解決事項・ライセンス一覧。MVPは機能が繋がり、失敗が見える状態。リリース前に署名/公証・公開形態・依存ライセンス・OAuth審査を確認。追加費用0円は個人利用の目標、一般配布は保証しない。

## v1.1 PoC追加ゲート
G9: GasAPIの規約・本人・管理者許可と専用read-only接続診断。G10: Gmail/Calendar差分、Classroom課題と本人提出状態、UTC期限、再同期・重複防止・解除。すべてNOT_RUN。Coreは並行可。AutomationにGmail/Classroomを追加するのは当該ゲート合格後。未合格は機能延期、許可された公式経路を個別に検証。

## v1.2
Coreの実装時にブランド素材を適用。ブランドの更新でPoCの認証/規約/権限ゲートを省略しない。macOS署名・公証・アイコン表示、iOS実装は未完了。
