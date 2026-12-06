# 05 — Architecture

## 技術候補
Electron / React / TypeScript / Vite / Tailwind / shadcn/ui / Zustand / SQLite / Drizzle / Zod / FTS5 / pnpm / Turborepo / Vitest / Playwright / electron-builder。sqlite-vec・Ollama・FullCalendar・dnd-kitは必要時検討。依存バージョン・ライセンスは実装時に固定。Mac Apple Silicon優先、クロスプラットフォームは後。

```mermaid
flowchart TD
 UI[React renderer] -->|typed preload IPC| CORE[Main / Application core]
 CORE --> DB[(SQLite / single writer)]
 CORE --> BUS[Transactional events / jobs]
 BUS --> MAN[AI Manager]
 MAN --> POLICY[Policy + Validator]
 POLICY --> PLAN[Deterministic scheduler]
 POLICY --> EXEC[Executor / Codex app-server]
 POLICY --> MEM[Memory module]
 EXEC --> GATE[Tool gateway / sandbox]
 GATE --> ADAPTER[Integration adapters]
 ADAPTER --> EXT[External services]
 MAN --> PROVIDER[AI provider interface]
 CORE --> KEY[macOS Keychain]
```

## プロセス境界
renderer: UIのみ、nodeIntegration=false, contextIsolation=true, sandbox=true。preload: 許可された型付きメソッドのみ、汎用invokeを渡さない。main: auth broker、ポリシー、SQLite単一書込み、通知、サービス管理。worker: 永続ジョブ取得・タイムアウト・リース・心拍・キャンセル、main/service側で結果検証。Codexは専用作業ディレクトリと必要最小限の環境。外部送信は専用ゲートを通す。

MVPはElectron main常駐でUI閉鎖時にも処理。独立したbackground-serviceはPoCで必要性検証後に分離。ログイン時起動は明示許可。Macスリープ/電源OFFでは原則停止、復帰時差分同期。クラウド同期はP2、Cloudflare Workers/D1/R2候補（AIの実行基盤にしない）。

## データ・イベント
ローカルDBを内部タスクの正本とし、外部カレンダーは外部の正本を尊重。トランザクション内でデータ更新+outboxイベント記録。at-least-once処理、event id + consumer idで重複防止。ジョブはidempotency key、lease expiry、attempt上限、next_run_at、checkpoint、error code。停止後の外部副作用は実行先で照合し、結果不明時に無条件リトライしない。

## リポジトリ案
```
apps/desktop/{main,preload,renderer}
apps/background-service/  # 必要時のみ
packages/{core,database,event-bus,agent-runtime,ai-providers,agents,integrations,scheduling,memory,security,ui,shared}
packages/agents/{manager,executor}
skills/ mcp/ tests/ docs/ schemas/ fixtures/ references/
```

## Scheduling
入力: 固定予定、保護時間、作業上限、依存、締切、所要時間、優先度、現在時刻。空き区間から開始可能タスクを優先順に配置。分割可否を尊重し、進行中・直近は固定（初期案30分、設定可能）。予備時間20%を初期案とする。確定締切と上限が衝突すれば未配置+理由を返す。空き時間を睡眠・食事・休憩の削減で増やさない。目的関数は締切違反、計画変更、切替を減らす。レビュー時間も人間の容量に加算。適用直前にversionと重複を再検証。変更前スナップショットを保持。

## v1.1 更新
v1.1: Google Workspace Adapterはサービス別providerを注入。GasAPI SDKはmain/background serviceに限定、UIとAIは型付き内部操作のみ。規約・認可チェックを取得/保存/送信それぞれの前に実行。詳細はdocs/16。
