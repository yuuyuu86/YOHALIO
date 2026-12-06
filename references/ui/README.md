# UI reference — 7 screens

このディレクトリの画像は実装前の参考モックで、実際の連携や実行結果ではない。1440×900 logical pxを実装基準にし、以前の生成画像は元の解像度・比率のまま保存した。画面にデザインシステムの説明を組み込まない。サービス名・ロゴは各社に帰属する。正式実装時は利用可能な公式素材/Lucideに置換し、配布条件を確認。

| 画面 | 画像 | 種類 / 注意 |
|---|---|---|
| Today | [01_today.png](01_today.png) | 過去の生成画像。次の行動を優先。 |
| Inbox | [02_inbox.png](02_inbox.png) | 過去の生成画像。サービス色、フラットリストを参照。 |
| Projects | [03_projects.png](03_projects.png) | 過去の生成画像。進捗%は完了件数の比率として明示。 |
| Calendar | [04_calendar.png](04_calendar.png) | 新規HTML静的モックのキャプチャ（1440×900）。右Planning、週表示。 |
| AI Agents | [05_ai_agents.png](05_ai_agents.png) | 過去の生成画像。実工程・結果を優先。 |
| Memory | [06_memory.png](06_memory.png) | 過去の生成画像。根拠・推定・利用範囲。 |
| Settings | [07_settings.png](07_settings.png) | 新規HTML静的モックのキャプチャ（1440×900）。Notion Calendarを表示。 |

Calendar / Settings のHTMLソースも同梱。UI専用の静的参考であり、ボタンの動作や連携機能は未実装。アイコンは簡略表現。数字・時刻・連携状態はすべてサンプル。過去画像の情報量や文言と最終仕様が矛盾する場合、docs/03・04を優先する。`gallery.html` で全画面を確認できる。

## v1.1 追加モック
07_settings.pngを更新。08_google_workspace.png（プロバイダー・診断）、09_classroom.png（学校プロジェクト内の課題一覧）とHTMLソースを追加。基本7画面＋詳細2画面。すべて静的、架空データ、実連携なし。

## v1.2 — YOHALIO
基本7画面＋詳細2画面の全9画面を維持。5枚は従来の生成モックのヘッダーだけを実装用ロゴに差し替え、4枚はHTMLのロゴを更新して再キャプチャした。従来の配置・架空データ・サービスロゴは保持。全体の色や余白を全面再設計したものではない。最新トークンはdocs/04・17を優先。
