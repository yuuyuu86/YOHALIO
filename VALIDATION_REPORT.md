# VALIDATION_REPORT (2026-12-06)

| Gate | 判定 | mock/real | 観測 / 残課題 |
|---|---|---|---|
| G1 ChatGPT認証 | NOT_RUN | - | 本人の公式ログインと利用条件確認が必要。未実装 |
| G2 app-server | NOT_RUN | - | 未実施 |
| G3 Slack | NOT_RUN | - | 未接続 |
| G4 Calendar/Notion Calendar | NOT_RUN | - | 未接続 |
| G5 未承認副作用の拒否 | PASS(mock) | mock | 単体: 承認なし/改変/再利用/保留中を拒否。e2e: 未承認送信を拒否。外部不正指示はfixture c12で無視。許可外パス・隔離は未実施 |
| G6 AIなし基本機能 | PARTIAL | - | 取込・受諾・完了・計画はAI/ネット不要で動作。CRUD全般・検索は未実装 |
| G7 利用枠・費用・性能 | NOT_RUN | - | 未測定。追加費用は発生していない(外部呼び出しなし) |
| G8 縦切り体験 | PASS(mock) | mock | e2e 7/7。実接続なし |
| G9/G10 GasAPI/Classroom | NOT_RUN | - | 未接続。fixtures未テスト(google_workspace_cases.json) |

## 更新 (Phase 1〜3 のモック/ローカル範囲)
| 項目 | 判定 | 備考 |
|---|---|---|
| G5 | PASS(mock) | 承認ゲートに加え、Manager出力の厳格検証(余分なフィールド/未許可ツール/根拠なしの受諾・確定を拒否または降格)を単体テスト |
| G6 | PASS(local) | プロジェクト/タスクCRUD、依存(循環拒否)、検索、Undo、バックアップはAI/ネットなしで動作 |
| G9 / G10 | NOT_RUN(real) | GasAPIへの実接続なし。fixtures GW01〜GW10 のロジックは mock で単体テスト PASS(実アクセスは未検証) |
| G4 | NOT_RUN(real) | カレンダー同期のロジック(重複なし・繰返し・終日・削除)は mock で単体テスト PASS。実Google/Notion Calendarは未接続 |
| Runner | PASS(unit) | 冪等enqueue、lease回復、再試行、unknown_external_result、停止/再開、日次予算。UIからの停止/再開は未実装 |
| Memory | PASS(unit+e2e) | 手入力のみ。推定は根拠必須・確認待ち。自動記憶・意味検索は未実装 |

## 追記 2026-12-06 (配布・G1調査)
- 未署名 `npm run pack`: 成功、起動確認(8秒、クラッシュなし)。署名・公証は NOT_RUN(署名IDの確認待ち)。アイコンは `assets/brand/YOHALIO.icns` 指定。Dockでの表示は実機未確認。
- G1: 公式ページ(4件)を読んだ結果、対象は「OSS・ローカル」。MITに変更したが、非公開の間の適格性と個人利用の可否は不明なためBLOCKED(実接続なし)。詳細は docs/15。
- UI: サイドバーのプロジェクト一覧と作業量バーを追加(e2e 14/14 PASS)。

## 追記 Phase 4(2026-12-06)
- Gmail mock同期: 単体テスト5件PASS(mock)。実Gmail/GasAPIは NOT_RUN。
- リポジトリは公開済み(利用者の承認あり)。公開前に秘密情報パターンを検索し、該当なしを確認(網羅的な監査ではない)。

## 実行結果
- `vitest`: 57 tests PASS(6ファイル)。`tsc --noEmit`: エラーなし。
- `npm run e2e`: 14 checks PASS(Phase1 CRUD/Undo、Classroomデモ、Memory含む)。
- 注意: 上記のPASSはすべてモック/合成データ。実サービスでは何も確認していない。

## 既知の問題・未実施
- 抽出は単純な正規表現。実AIでの精度は未評価。日付は「明日」のみ。
- 参考画像との一致は部分的(余白・3ペインは再現、Up nextカード・プロジェクト一覧・サービスロゴ・作業量バーは未実装)。UIレビュー未実施。
- Undoは再起動で消えるメモリ上の履歴。Runner の停止/再開UI、Manager/Executorの実プロバイダー(Codex app-server)、実Classroom/Calendar接続は未実装。タスク編集UI(更新APIは実装済み)は未実装。
- 計画の固定予定・保護時間はハードコードのデモ値。
- 性能・メモリ測定、アクセシビリティ監査、ブランド試験B01〜B08、署名・実機アイコン確認は未実施。
- 秘密情報の保存(Keychain)未実装(現状、秘密は扱わない)。
- renderer bundle が約585KB(要調査)。
