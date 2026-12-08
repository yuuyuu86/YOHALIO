# 09 — Integrations

| サービス | 優先度 | 方式候補 | 制約/ゲート |
|---|---|---|---|
| Slack | P0 | API + Events / Socket Mode検証 | 組織承認、許可チャンネル、配布形態・履歴制限 |
| Google Calendar | P0 | 公式Workspace MCP/CLI、条件付きGasAPI | agentic OAuth、利用条件、保持/書込み制限 |
| Notion Calendar | P0 | 共通ソース + 予定を開くローカルAPI | 汎用同期APIとみなさない |
| Notion DB | P0限定（Calendar用途）/P1拡張 | Notion API | ページ共有・権限・日付プロパティ |
| Gmail / Classroom | P0候補 | 公式対応経路、条件付きGasAPI | 個別の利用条件、本人・管理者の許可、実接続ゲート |
| Drive | P1 | 公式Workspace MCP/CLI | GasAPIは許可された添付のみ、汎用Drive操作と区別 |
| GitHub | P1 | GitHub App/API | リポジトリ単位・PR公開承認 |
| Apple Calendar | P1 | EventKit候補 | OS権限・ネイティブブリッジ検証 |
| Outlook | P1 | Microsoft Graph | OAuth/組織権限 |
| Discord | P1 | 公式Bot API | 許可サーバー・チャンネル、self-bot禁止 |
| Figma | P1 | 公式API/MCP | 対応機能・権限を確認 |
| VS Code/Codex/Claude Code | P1 | ローカル連携 | 許可ワークスペース、認証は公式 |

## Adapter interface
connect/disconnect/status/capabilities/listChanges(cursor)/fetchItem(id)/proposeWrite(payload)/applyAuthorizedWrite(grant)/reconcile(operationId)。providerごとのDataPolicyに違反する呼び出しを拒否。sync state: disconnected/connecting/active/stale/error/rate_limited/revoked。最終成功時刻と未処理件数を表示。スリープ復帰は差分取得。cursor期限切れは許可範囲内で再同期。指数バックオフ＋ジッター、Retry-After尊重。

## Notion Calendar具体方針
Google Calendarの予定・Notion DBの日付を各正本から取得。共通イベントを外部アカウント＋calendar/event id（必要に応じiCalUIDと開始時刻）で識別し、繰り返しインスタンスを誤統合しない。Notion DB日付はDB/page/property IDをキーにする。同じイベントの書込先は一箇所。外部予定を無断移動しない。Notion CalendarのローカルAPIはイベントを開くために使い、予定一覧取得・CRUDの代替にしない。接続先・対応フィールドの実機確認を行う。

## Google条件
2027-02-01から外部agentic accessに公式MCP/CLIを求める方針。内部利用の例外は条件付き。2027-04-01の新quota/billingも確認。Standard Tierを優先し、無断で有料Tierにしない。Google Workspaceの派生情報保存は最新条項を確認するまでfail-closed。詳細はdocs/15。MCPが対象操作を提供しない場合は対応不可と表示、規約回避はしない。

## 同期競合
ユーザー確定編集優先、外部予定は正本尊重。未確定の複数期限は確認。外部の削除・変更を検知して出典を無効化、タスクへの影響は別判断。外部データの保持が不可ならキャッシュを消す。外部操作結果が不明の場合は照合し、再送を止める。

## v1.1 追加仕様
`docs/16_GOOGLE_WORKSPACE_GASAPI.md` をGoogle連携の詳細仕様とする。GasAPIを既存の公式経路に追加するが、選択はアカウント・サービス単位で排他的。認証拒否や規約制限を別経路で回避しない。CalendarはNotion Calendarと共通の正本で重複を防ぐ。

## Slack(v1.5 実装)
ユーザーが自分で作ったSlackアプリの User OAuth Token(xoxp-)を Settings › 連携 › Slack に貼る。保存前に `auth.test` で確認し、safeStorage で暗号化して `userData/slack.cred` に保存(画面・ログに出さない)。
- チャンネル一覧は全ページ取得(groups:read が無いときは公開チャンネルのみ、ただし全ページ)。
- 呼べるのは読み取りだけ: auth.test / conversations.list / conversations.history / conversations.replies / users.info。投稿・リアクション・既読化はクライアント側で拒否。
- 必要な User Token Scopes: channels:history, channels:read, users:read(非公開チャンネルは groups:history, groups:read)。
- 選んだチャンネル(最大30)の直近3日、15分ごと。自分の投稿・参加通知・botは除外。
- **見るのは自分宛てだけ**: 自分へのメンション、または @channel/@here/@everyone/ユーザーグループ宛て。それ以外の発言は読み飛ばす(保存しない)。
- **タスク判定**: Codexがオンなら一覧をまとめて渡し、「本人がやるべき作業か」を厳しめに判定(お知らせ・宣伝・雑談・他人宛ては除外、迷ったら除外)、件名と期限も付ける。出力はJSONを検証してから使う。Codexがオフ・失敗時はルール(自分へのメンション かつ 依頼の文面)のみ。
- 判定済みのメッセージは `slack_seen` に14日間記録し、再判定・再保存しない。タスクでないものは保存しない。重複は `slack:<channel>:<ts>` で防止。
- Slackの表記(ユーザーグループ、絵文字コード、*太字*、リンク)は読みやすい文字に変換する。
- 「タスクに追加」後の下調べではスレッド全体(conversations.replies)を読む。
