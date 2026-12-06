# IMPLEMENTATION_PLAN

基準日 2026-12-06 / docs/14 の Phase 0 → 1 → 2 → 3 に従う。

## 技術選定(2026-12-06 に npm で確認、すべて MIT / Apache-2.0)
Electron 45.6.1(Node 24系、`node:sqlite` 利用)、electron-vite 6.0.0、Vite 8.4.1、React 19.3.1、TypeScript 7.0.2、Vitest 5.1.2、Zod 4.6.7。
逸脱: docs/05 の Drizzle / pnpm monorepo / Tailwind / Zustand は PoC では未採用(依存0円・最小構成を優先)。`schemas/001,002_*.sql` をそのまま適用。

## 完了(P0a 縦切り)
合成依頼 → ルール抽出(MockExtractor) → 出典付きタスク候補 → 受諾(ユーザー操作のみ) → 保護時間を守る計画 → モックExecutor成果物 → 承認ゲート → 監査ログ。

## 次の作業(未着手)
1. Phase 1 Core: Projects/Memory 画面、手動CRUD、依存、バックアップ、マイグレーション管理、右ペインのカレンダー表現を参考画像に近づける。
2. G1/G2: ChatGPT公式認証・Codex app-server(本人操作が必要。実接続は停止中)。
3. G9/G10: GasAPI / Classroom(規約・本人・管理者許可の確認後。それまで fixtures のみ)。
4. G4: Google Calendar / Notion Calendar 共通元。G3: Slack。
5. 署名・公証、アイコン実機検証、ブランド試験B01〜B08。

## 検証条件
`npm run check`(型+単体)、`npm run e2e`(ビルド済みElectronをCDPで操作)。結果は VALIDATION_REPORT.md。
