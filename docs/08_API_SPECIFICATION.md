# 08 — Internal API / typed IPC

MVPは公開HTTPサーバーを持たず、preloadの明示メソッドからmainのApplication Serviceへ。以下は論理操作名。`../schemas/ipc-contract.ts` は主要型の叩き台。RESTにする場合も同等の権限を適用する。

| 操作 | 入力 | 結果・制約 |
|---|---|---|
| tasks.list | cursor/filter/workspace | paged items, nextCursor |
| tasks.create | title, project?, due?, executionType, today? | task、重複操作キー。today=trueで今日やる |
| tasks.setToday | id/version, on | today_on を今日/null に。候補(detected)・完了済みは不可。Undo可。計画を再計算 |
| tasks.update | id, expectedVersion, patch | task/version、競合409相当 |
| tasks.complete | id/version | 完了条件検証、event |
| tasks.delete | id/version | tombstone、関連の確認 |
| tasks.delegate | id/version, instruction | runId、権限・タスクに追加済みか・予算 |
| today.get | date/tz | nextAction、今日やる(today_on=今日 または作業中)、あとでやる、exceptions、capacity。計画は今日やるだけを配置 |
| inbox.list / resolve | filter / id, decision | タスクに追加(今日の予定には入れない)・保留・見送り、複数件まとめて可、外部送信と別 |
| projects.list/get/create/update | filter/id/patch | 目的・マイルストーン・件数 |
| calendar.list | from/to/tz | fixed events + blocks |
| calendar.propose | range, expectedRevision | planId、差分、未配置、理由 |
| calendar.apply | planId, expectedRevision | 再検証、undoId、外部変更は別承認 |
| agents.list/get/start/cancel/resume | id/filters/input | run、ステップ・イベント |
| memories.list/update/delete | id/version | 根拠・失効・索引削除 |
| approvals.list/decide | id, exact payload digest, decision | expiring single-use grant |
| integrations.list/connect/disconnect/sync | id/provider | capability/status、秘密なし |
| activity.list | cursor | 許可範囲の監査ログ |
| changes.undo | changeId/version | 安全な内部操作のみ |
| settings.get/update | allowed key, value | 設定値・version |

## エラー契約
`{ok:true,data}` または `{ok:false,error:{code,message,retryable,details?}}`。code: VALIDATION, NOT_FOUND, CONFLICT, PERMISSION_DENIED, APPROVAL_REQUIRED, OFFLINE, AUTH_REQUIRED, RATE_LIMITED, BUDGET_EXCEEDED, UNSUPPORTED, SYNC_STALE, EXTERNAL_RESULT_UNKNOWN, INTERNAL。ログとUIエラーには秘密や本文を含めない。429はRetry-After、再試行に上限。

## イベント
source.received/updated, task.created/updated/completed/blocked/delegated, calendar.event_changed/plan_applied, agent.started/step_completed/completed/failed, approval.requested/granted/rejected, memory.updated, integration.sync_completed。イベントはid、type、workspaceId、entityId、revision、timestamp、correlationId、最小payload。永続化後に配信。rendererはread-only購読、購読解除と再接続時の再取得を実装。

## 重要操作
IPC呼び出し元・workspace・対象ID・入力スキーマ・許可・expectedVersionをmainで確認。承認のdigestは正規化された完全payloadから生成。承認後の変更は再承認。重複操作キーを利用、結果不明の外部操作を自動で繰返さない。全操作の履歴を秘密なしで保存。

## v1.1 更新
v1.1: schemas/google-workspace-contract.tsを追加契約として使用。設定変更、診断、同期、Classroom一覧を型付きIPCで公開。APIキーの取得APIや任意action呼び出しは公開しない。秘密の設定は専用入力→main→Keychain、保存後には返さない。
