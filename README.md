# YOHALIO — 開発パッケージ v1.2

**Less management. More life.** 管理する時間を減らし、本当にやりたいことに時間を使う。

設計基準日：2026-12-06。対象：macOS（Apple Silicon優先）。無料・ローカル実行・OSSを第一候補とする。これは実装前の仕様パッケージであり、完成アプリではない。

## 最初にすること
1. このディレクトリを展開し、Gitリポジトリのルートとして開く。
2. Codex / Claude Codeに `prompts/DEVELOPMENT.md` の全文を渡す。`AGENTS.md` / `CLAUDE.md` が作業ルール。
3. 最初に `prompts/TECHNICAL_VALIDATION.md` と `docs/14_DEVELOPMENT_PLAN.md` に従い、PoCを行う。認証や外部サービスへの接続は利用者本人の許可が必要。
4. モック・単体試験を進め、実接続が必要な部分は `VALIDATION_REPORT.md` に記録する。合格していない機能を実装済み・連携済みと表示しない。
5. PoCのGo/No-Goを人間が確認後、MVPを実装する。全機能の一括着手は禁止ではないが、外部接続のゲートは省略しない。

## 資料の読み方
| ファイル | 役割 |
|---|---|
| docs/01_PRODUCT_CONCEPT.md | PRD・課題・成功指標 |
| docs/02_REQUIREMENTS.md | 機能・非機能・優先度 |
| docs/03_UI_UX_DESIGN.md | 7画面・操作・例外状態 |
| docs/04_DESIGN_SYSTEM.md | デザイン規則・トークン |
| docs/05_ARCHITECTURE.md | Local First・常駐・IPC |
| docs/06_AI_AGENTS.md | Manager / Executor・判断と実行 |
| docs/07_DATABASE_SCHEMA.md | DB定義と整合性 |
| docs/08_API_SPECIFICATION.md | 型付きIPC / API契約 |
| docs/09_INTEGRATIONS.md | 外部サービス・同期 |
| docs/10_SECURITY.md | 権限・承認・隔離 |
| docs/11_DATA_POLICY.md | 外部データの扱い |
| docs/12_TEST_PLAN.md | テストと受け入れ基準 |
| docs/13_RISK_REGISTER.md | 38項目のリスク台帳 |
| docs/14_DEVELOPMENT_PLAN.md | PoC、MVP、完成版の工程 |
| docs/15_SOURCES_AND_DECISIONS.md | 公式出典・決定・未検証事項 |
| docs/16_GOOGLE_WORKSPACE_GASAPI.md | GasAPI・Classroom・同期・接続条件 |
| docs/17_BRAND_GUIDELINES.md | 採用ブランド・実装用素材・起動画面 |
| assets/brand/ | SVG・PNG・ICNS・起動画面素材 |
| references/brand/ | 採用元のブランドボード |
| schemas/ | SQLite初期DDL・AIの出力JSON Schema・IPC型・デザイントークン |
| fixtures/ | 合成テストデータ（実アカウント情報なし） |
| references/ui/ | 基本7画面＋詳細2画面の参考画像、HTMLモック、参照マップ |
| prompts/ | 開発、検証、品質レビュー用プロンプト |
| tools/check_package.py | 仕様パッケージの簡易検証 |

## 優先順位と仕様の扱い
STEP 12.6の修正版を基準とし、以前のUI画像に含まれる進捗率・日時・機能数はサンプルである。仕様書と画像が矛盾したら仕様書優先。認証、データ利用条件、バージョン、性能、費用、商用配布はPoCで再確認する。外部連携を模倣するだけの疑似実装はデモと明示する。

## 現在の状態
- 設計・参考画像・初期SQL・契約の叩き台を同梱。
- 実際のElectronアプリ、OAuth登録、実連携、署名、公証、ユーザーテストは未実施。
- 製品名はYOHALIO（ヨハリオ）を採用。商標・ドメインは未確認。MITは採用候補であり、権利者の決定と依存ライセンス確認前に正式付与しない。

## v1.1 — Google Workspace / GasAPI
GasAPIを条件付きのGoogle Workspaceプロバイダーとして追加。Gmail、Google Calendar、Google Classroomの読み取りを対象にする。既存の公式MCP/CLI経路を維持し、規約・組織管理設定・同意を満たす場合のみGasAPIを有効にする。ClassroomはMVPの候補（実接続ゲート合格が条件）。詳細は `docs/16_GOOGLE_WORKSPACE_GASAPI.md`、`schemas/002_google_workspace.sql`、`schemas/google-workspace-contract.ts`、`fixtures/google_workspace_cases.json`、`prompts/GASAPI_VALIDATION.md`。UIは `references/ui/07_settings.png` 更新と `08_google_workspace.png` / `09_classroom.png` 追加。旧7画面の基本構造は維持。

## v1.2 — YOHALIO ブランド確定
v2(2026-12-08)で、ワードマークのOを正式シンボルとするブランドに更新(正本 `references/brand/YOHALIO-brand-reference-v2.png`、旧Y型は廃止)。既存のGasAPI・Classroom・Notion Calendar・全機能仕様は維持。`docs/17_BRAND_GUIDELINES.md` と `assets/brand/README.md` を参照。全9画面のヘッダーを変更。`references/ui/gallery.html` で参照可能。ブランド素材は採用画像を元に再作図した実装用初版で、生成画像の光沢は取り除いた。


## v1.3 — タスクに追加 → 今日やる
Inboxの依頼は「タスクに追加」(複数選択でまとめて可)してもカレンダーには入らない。Todayの「あとでやる」で「今日やる」を押したタスクだけが今日の空き時間に配置され、Googleカレンダーへの書き込みがオンならそこにも入る。カレンダーはGoogleカレンダーと同じくドラッグで追加・移動・長さ変更ができる。詳細は `docs/03_UI_UX_DESIGN.md`。

## ビルドと署名(実装メモ)
- 未署名ビルド: `npm run pack`(`release/mac-arm64/YOHALIO.app`)。起動確認済み。署名・公証は未実施。
- 署名・公証: 利用者のApple Developer IDで行う。認証情報はリポジトリに置かず環境変数で渡す。
  `CSC_NAME="Developer ID Application: <自分の名前> (<TeamID>)"`、公証は `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` を設定し、`electron-builder.yml` の `notarize` を有効化して `npm run dist`。
- ライセンス: コードはMIT(`LICENSE`)。名前・ロゴ等のブランド素材は対象外(`assets/brand/NOTICE.md`)。Gmail・Googleカレンダー・Google ClassroomのアイコンはGoogle LLCの商標で、MITの対象外(`assets/providers/SOURCES.md`)。依存は `THIRD_PARTY_LICENSES.md`。リポジトリは公開(GitHub)。


## 自分のMacで使う
```bash
npm run install:local
```
ビルドして、このMac専用に署名(アドホック)し、`/Applications/YOHALIO.app` に入れて起動します。更新するときも同じコマンドです。データは `~/Library/Application Support/YOHALIO` に残ります。勤務時間・休憩・作業の上限、ログイン時の起動、ノッチの設定は Settings › 一般 にあります。
