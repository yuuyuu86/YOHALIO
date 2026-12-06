# 07 — Database

SQLiteを正本にする。`../schemas/001_initial.sql` はMVPの実行可能な初期DDL案。Drizzle schemaへ移植してマイグレーションの往復テストを行う。初期DDLをSQLiteで実行できることはパッケージ検証済みだが、Electron/Drizzleとの統合は未検証。

| テーブル | 用途 |
|---|---|
| workspaces, projects, goals, project_goals, milestones | 目的・活動 |
| tasks, task_dependencies, task_sessions | タスクと依存、実績 |
| integrations, source_items, task_sources, task_field_evidence | 外部情報・根拠 |
| calendar_events, time_blocks, external_mappings, sync_cursors | 予定・同期 |
| agent_runs, agent_run_steps, artifacts | AI実行・成果物 |
| memories, memory_evidence | 記憶・根拠 |
| permissions, approvals | 権限・承認 |
| events, event_receipts, jobs, audit_logs, settings | イベント・復旧・運用 |

関係: workspace 1:N projects/tasks/integrations/memories; project 1:N tasks/milestones; task N:M source_items; task N:M task（依存）; task 1:N agent_runs/time_blocks/sessions; run 1:N steps/artifacts; event N:M consumer receipts。

## DB規約
- IDはUUID等の不透明な一意ID。時刻はUTC Unix ms、終日予定はISO日付とtzを分離。NULLは不明。期限に確定/推定を持つ。
- foreign_keys ONを各接続で保証、WALを検討、busy timeout設定。単一書込主体とトランザクション。workspace境界はAPIでも検証（DDLだけで全てのクロス参照を防ぐものではない）。
- versionを使った楽観ロック、ユーザー確定情報優先、外部予定は外部正本。外部IDと連携IDを複合一意にする。削除はtombstone（保持期間管理）。
- FTS/意味検索の索引にも元データの期限・権限を適用。日本語検索のトークナイズ/部分一致は実測。sqlite-vecはP1。
- `source_items.content` は規約確認までNULL、保持許可に応じて期限設定。要約・派生タスクもポリシー対象。認証秘密をDBへ入れない。
- 復元用バックアップは暗号化またはOS保護、整合性チェック、鍵と分離。復元時に失効データ/権限を再評価。
- 依存循環、時刻区間の重複、承認のpayload一致、ステート遷移、workspace整合性はサービス層で強制。DDL内のCHECKだけで安全を保証しない。
- APIレスポンスは必要な関係をjoinし、重複した巨大JSONを保存しない。P1でpeople/task_people、リソース関連、記憶バージョン、FTS等を追加。

## v1.1 更新
v1.1: 001の後に002_google_workspace.sqlを適用。google_workspace_connectionsはintegration単位の接続方式・ポリシー状態・診断。classroom_courses / classroom_courseworkは許可された最小メタデータのみ、課題とタスクの一意対応はtask_id。既存sync_cursorsを再利用。期限・削除・派生データへの伝播はサービス層のトランザクションで検証。
