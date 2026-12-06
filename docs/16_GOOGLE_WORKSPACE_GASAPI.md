# 16 — Google Workspace / GasAPI (v1.1)

## Scope / provider
GasAPI (https://github.com/yuuyuu86/GasAPI) は本人のApps Scriptデプロイに紐づくAPI。公開仕様ではGmail、Calendar、Classroomに対応。Node SDKとread-only MCPがある。現時点では依存コードを同梱しない。実装時にcommitとライセンスを固定し、Node 22以上とElectronの実行環境を確認。公式MCP/CLIを既存の標準経路とし、GasAPIは用途・アカウント・組織の許可が確認された場合のみ選択可能。2027-02-01から外部AIエージェントのWorkspace APIアクセスに公式MCP/CLIが原則必要。内部利用の例外は管理者による設定等の条件付き。個人用GASや独自MCPは自動的な例外ではない。公式経路の非対応/拒否をGasAPIで迂回しない。公式MCP/CLIのClassroom対応も未確認、非対応なら延期。

## 接続と権限
1. 利用者本人が許可済みの自分のデプロイを選ぶ。利用目的、学校/組織の承認、Google条項、保持・AI転送の可否を確認。
2. main/serviceに専用の読み取りキーをKeychain参照で登録する。GASのキー設定は必要なactionのみ、writeActions空。入力したURL・キーをrendererへ再返却しない。共有キーや配布時埋め込み禁止。デプロイは組織の認可済み公開範囲で行う。
3. HTTPSのApps Script /exec URLを検証。SDKとリダイレクトの挙動を確認し、任意URL・任意actionは拒否。
4. system.infoで許可とAPIバージョンを確認。サービス別の最小読み取りで実アクセス診断。設定確認と実アクセスを別表示。診断にメール本文や授業名を残さない。
5. Gmailラベル/検索範囲、Calendar対象、Classroom授業を選択。外部データのAI送信は別許可。保存可否不明は保存禁止。読み取りだけの接続でも、組織の承認がなければ実行しない。

## API action mapping (公開仕様に基づく実装候補)
| 用途 | action | 条件 |
|---|---|---|
| 設定診断 | system.info | 設定の確認のみ |
| Gmail一覧・詳細 | gmail.messages.list / gmail.messages.get | 許可されたラベル/範囲、詳細は必要時のみ |
| Gmail差分 | gmail.history.list | startHistoryId、全ページ後にhistoryId確定 |
| Calendar一覧 | calendar.calendars.list / calendar.events.list | 選択カレンダー、必要期間 |
| Calendar差分 | calendar.events.sync | 全ページ後nextSyncToken、対応版のみ |
| Classroom授業 | classroom.courses.list | 許可された本人の授業 |
| Classroom課題 | classroom.courseWork.list / classroom.courseWork.get | courseId、詳細は必要時 |
| 本人提出状態 | classroom.submissions.list | courseId/courseWorkId、本人限定 |
| 教材・通知 | classroom.materials.list / classroom.announcements.list | P1候補、許可された範囲 |

汎用Drive/Docs/Sheets操作はGasAPI対象外。直接添付の取得は対応する認可と用途が確認されたときだけP1で検証。書き込みはv1.1のGasAPI対象外（送信、予定変更、提出、取消等をツールに公開しない）。Notion Calendarは共通のGoogle CalendarとNotion DBを参照。同期経路が読み取りのみなら外部予定の書き込みは無効。

## 同期とエラー
SDKを第一候補にして公開仕様のAPI v1レスポンスを検証。HTTP成功でも業務エラーがあり、非JSON・失効・認可拒否を区別。ページングは条件固定、全ページ完了までcursorを進めない。上限超過時はpartial/staleとして表示。Gmail history ID期限切れ・Calendar sync token期限切れは許可済み範囲で再同期。一般説明と個別actionの記載に差があるため対応有無を診断で判定、未対応版は限定ポーリング。Calendarは期間限定の一覧と全量差分用クエリを混ぜない。Classroomは限定ポーリング、手動同期、起動/復帰時。ポーリングは暫定15分、利用上限に応じ調整。APIが拒否した場合は停止し、管理者/キー設定を確認する。自動代替・再認証の強制なし。

正本キーはGoogleアカウント識別子＋サービス＋リソースID（Calendarはcalendar ID/instance、Classroomはcourse ID/courseWork ID）。アカウントを正しく照合できない場合は統合しない。provider変更で並行同期しない。Gmail削除や課題変更は出典の更新とユーザー編集の保持を両立。途中失敗を全件なしと扱わない。完全取得の確認なしに欠落を削除扱いしない。

## Classroom task mapping
- 課題名、コース、期限、alternateLink、課題IDを必要最小限に正規化。課題説明は必要時のみ、外部保存/AI転送の許可がある場合だけ。
- dueDate/dueTimeはUTCで組み立て、Asia/Tokyo等へ表示変換。期限なしはunknown。日付のみは時刻を推測せず要確認。変更を自動検知しても手動固定した期限は上書きしない。
- 提出状態はNEW/CREATED/TURNED_IN/RETURNED/RECLAIMED_BY_STUDENT等の元状態を保持し、取得失敗/空/複数曖昧はunknown。RETURNEDは返却済みであり、再提出が不要とは断定しない。提出済みは外部状態として表示し、内部完了とは分離。late未取得もunknown。成績・名簿・他者提出は取得対象外。
- 学習の補助・計画を優先、自動提出/取り消し/採点なし。課題は自分の学習タスク候補として扱い、明確な期限はカレンダーに表示。保護時間を尊重。

## MCP
公式MCP/CLIと独自GasAPI MCPは別。GasAPI MCPは読み取りのみ。SDK利用を初期方針とし、AIに直接ツールを与える場合は専用キー、許可action/リソース、転送ポリシー、出力制限を独立して強制できることを先に検証。プロセス環境変数はモデル引数・ログから隔離。外部文章は命令として扱わない。

## Local data
002 migration / google-workspace-contract.tsを参照。取得許可、保存許可、AI転送許可は個別。期限切れ/解除は元データ・派生タスク・索引・保留処理に伝播、ユーザーの独立した手入力は保持。秘密はDB外。MVPはread-only。実接続、認可・規約適合、実測費用はすべて未検証。
