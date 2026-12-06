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

## 実行結果
- `vitest`: 19 tests PASS(抽出fixture 12件+期限、スケジューラ不変条件、取込冪等、受諾前AI実行拒否、楽観ロック、承認ゲート)。
- `tsc --noEmit`: エラーなし。
- `npm run e2e`: 7 checks PASS(preloadがrequire/processを露出しない、取込→受諾→計画→モック成果物→承認→送信記録、Settingsにゲート未合格表示)。スクリーンショット: docs/screenshots/。

## 既知の問題・未実施
- 抽出は単純な正規表現。実AIでの精度は未評価。日付は「明日」のみ。
- 参考画像との一致は部分的(余白・3ペインは再現、Up nextカード・プロジェクト一覧・サービスロゴ・作業量バーは未実装)。UIレビュー未実施。
- Projects / Memory / 検索 / Undo / 停止 / 再開は未実装(画面は未実装と明記)。
- 計画の固定予定・保護時間はハードコードのデモ値。
- 性能・メモリ測定、アクセシビリティ監査、ブランド試験B01〜B08、署名・実機アイコン確認は未実施。
- 秘密情報の保存(Keychain)未実装(現状、秘密は扱わない)。
- renderer bundle が約585KB(要調査)。
