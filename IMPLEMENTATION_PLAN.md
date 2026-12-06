# IMPLEMENTATION_PLAN

基準日 2026-12-06 / docs/14 の Phase 0 → 1 → 2 → 3 に従う。

## 技術選定(2026-12-06 に npm で確認、すべて MIT / Apache-2.0)
Electron 45.6.1(Node 24系、`node:sqlite` 利用)、electron-vite 6.0.0、Vite 8.4.1、React 19.3.1、TypeScript 7.0.2、Vitest 5.1.2、Zod 4.6.7。
逸脱: docs/05 の Drizzle / pnpm monorepo / Tailwind / Zustand は PoC では未採用(依存0円・最小構成を優先)。`schemas/001,002_*.sql` をそのまま適用。

## 完了(P0a 縦切り)
合成依頼 → ルール抽出(MockExtractor) → 出典付きタスク候補 → 受諾(ユーザー操作のみ) → 保護時間を守る計画 → モックExecutor成果物 → 承認ゲート → 監査ログ。

## 完了(モック/ローカル範囲)
Phase 1: Projects、手動CRUD、依存、検索、Undo、バックアップ。Phase 2: Classroom/Calendarのモック同期ロジックとfixtures試験、GasAPI接続ゲート(未確認は停止)。Phase 3: Manager出力検証、Runner(lease/再試行/予算/停止)、Memory。

## Phase 4 の判断(2026-12-06)
- 実施: Gmail 読み取りのモック同期(権限・保持・AI転送の分離、cursor、削除伝播)を単体テスト。実接続は G9/G10 待ち。
- 見送り(理由つき): 意味検索(現状はLIKEで足りる。SQLite FTS5 trigramは2文字の日本語語を検索できないことを確認。件数が増えた時に再検討)、MCP/Skills自由追加(既定拒否のレジストリは実装済み。実ツール接続は未実装)、コード編集・カスタムAgent、モバイル、Cloudflare同期、共同管理(必要性と費用を先に検証する方針)、GitHub/Notion拡張(Notion DB日付はG4後)。

## 次の作業(未着手)
1. UI: 参考画像への寄せ込み(Up nextカード、作業量バー、サービスロゴ)、タスク編集UI、Runner停止/再開UI、マイグレーション管理、Phase 4(Gmail、GitHub/Notion、意味検索、同期)は設計のみで未着手。
2. G1/G2: ChatGPT公式認証・Codex app-server(本人操作が必要。実接続は停止中)。
3. G9/G10: GasAPI / Classroom(規約・本人・管理者許可の確認後。それまで fixtures のみ)。
4. G4: Google Calendar / Notion Calendar 共通元。G3: Slack。
5. 署名・公証、アイコン実機検証、ブランド試験B01〜B08。

## 検証条件
`npm run check`(型+単体)、`npm run e2e`(ビルド済みElectronをCDPで操作)。結果は VALIDATION_REPORT.md。
