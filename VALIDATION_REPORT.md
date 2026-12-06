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

## 追記 ブランド試験・品質(2026-12-06)
| ID | 判定 | 根拠 |
|---|---|---|
| B01 | PARTIAL | アプリ内ロゴが公式SVGとバイト一致(単体)。全7画面にロゴとh1があること(e2e)。参考画像の9画面中、Google Workspace詳細画面(08)は未実装のため全画面ではない |
| B02 | PASS(自動) | トークンの文字/背景コントラスト4.5:1以上(ライト/ダーク)。ダークでロゴ反転をスクリーンショットで目視確認。ライトの目視は未実施 |
| B03 | PARTIAL | PNGの透過(RGBA)確認済み。16px等の縮小可読性は未確認 |
| B04 | NOT_RUN | Dockの実機表示は未確認(署名なしビルドは作成済み) |
| B05 | PASS | iOSアイコンはRGB 1024(将来のiOS実装用) |
| B06 | PARTIAL | スプラッシュは初期化中のみ表示、待ち時間を入れず、Reduced Motion時はアニメなし、失敗時はエラー表示(コードで実装)。表示の自動試験・異常系の実行は未実施 |
| B07 | PASS(自動) | 全ソース/CSS/ブランドSVGにgradientなし、トークンと CSS に紫系の色なし。サービス公式色は未実装 |
| B08 | NOT_RUN | 商標未確認、ドメイン未取得。依存ライセンスは主要依存のみ確認(全間接依存の一覧は未生成) |

- アクセシビリティ: 全7画面で名前のないボタン/入力なし、h1あり(DOM監査)。スクリーンリーダー/キーボード操作/コントラストの網羅的監査は未実施。
- 性能(G7の一部): ローカル1回計測でrenderer読込 104ms、JSヒープ約10MB(`docs/measurements.json`、ベンチマークではない)。CPU・メモリ長時間・スリープ復帰・利用枠は未測定。
- UI: Up nextカード(作業を開始)、タスク編集(期限は指定すると確定)を追加。e2e 17項目PASS、単体63件PASS。
- Runner停止/再開UI: 実行に時間のかかる実Executorがまだないため、UIは作らない(空のUIになる)。Runnerロジックは単体テスト済み。

## 実行結果
- `vitest`: 63 tests PASS(7ファイル)。`tsc --noEmit`: エラーなし。
- `npm run e2e`: 17 checks PASS(Phase1 CRUD/Undo、Classroomデモ、Memory含む)。
- 注意: 上記のPASSはすべてモック/合成データ。実サービスでは何も確認していない。

## 既知の問題・未実施
- 抽出は単純な正規表現。実AIでの精度は未評価。日付は「明日」のみ。
- 参考画像との一致は部分的(余白・3ペインは再現、Up nextカード・プロジェクト一覧・サービスロゴ・作業量バーは未実装)。UIレビュー未実施。
- Undoは再起動で消えるメモリ上の履歴。Runner の停止/再開UI、Manager/Executorの実プロバイダー(Codex app-server)、実Classroom/Calendar接続は未実装。タスク編集UI(更新APIは実装済み)は未実装。
- 計画の固定予定・保護時間はハードコードのデモ値。
- 性能・メモリ測定、アクセシビリティ監査、ブランド試験B01〜B08、署名・実機アイコン確認は未実施。
- 秘密情報の保存(Keychain)未実装(現状、秘密は扱わない)。
- renderer bundle が約585KB(要調査)。
