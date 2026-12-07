# 15 — Sources & decisions

基準日 2026-12-06。以下の公式情報をパッケージ作成時に再確認。仕様書の解釈や採用案はYOHALIOの設計判断であり、各社による動作保証ではない。

| 公式資料 | 設計への反映 |
|---|---|
| [Sign in with ChatGPT overview](https://developers.openai.com/siwc/token-sharing-open-source) | OSS/localの適格な利用者のプラン利用、一般の会話/記憶アクセスは不可。商用・遠隔ホストは別途問い合わせ。 |
| [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) | API backgroundやhosted tools等の制限。履歴はローカル管理。 |
| [Codex app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) | 公式のOAuthプラン利用連携候補。実行・停止・再開を検証。 |
| [Profiles and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) | 利用枠共有、更新・失効処理。 |
| [Google Workspace quotas and policy](https://developers.google.com/workspace/guides/quota-usage-tiers) | 2027-02-01から外部AIエージェントにMCP/CLI要件、内部利用例外、2027-04-01からquota/billing変更。データ保持条件を確認。 |
| [Google MCP configuration](https://developers.google.com/workspace/guides/configure-mcp-servers) | 公式MCP・agentic OAuthを第一候補に。 |
| [Notion Calendar connections](https://www.notion.com/ja/help/notion-calendar-connections) | 共通データソース同期、ローカルAPIはイベントを開く用途。 |

追加検証先（実装着手時に最新版を確認）: [Slack API rate limits](https://api.slack.com/apis/rate-limits)、[Notion API](https://developers.notion.com/)、[GitHub Apps](https://docs.github.com/en/apps)、[Electron security](https://www.electronjs.org/docs/latest/tutorial/security)、[Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/)、[Apple Developer](https://developer.apple.com/programs/)。

## 決定と未確定
- 合意済み方向: AI Manager中心、Notion Calendar対応、白黒UI・サービス公式色、Mac向け、AI委任・人間の制御。
- 修正版採用案: Manager/Executorの2役、通常処理優先、SQLite、Electron、OSS・local、初期Level 2、MVP範囲。ユーザーの「開発パッケージ作成」依頼に基づいて統合したが、法的/運用上の決定は別途確認。
- 未確定: 正式名・ライセンス（MIT候補）、商用配布、実API対応範囲、常駐AIの利用条件、依存バージョン、予算、実測性能。
- UI: 既存5画面を採用、Calendar/Settingsは仕様に基づく新規HTML静的モックを追加。実アプリではない。旧画像は表示数値/ボタン/進捗の誤差があり得る。
- SQLと型は実装の初期契約。DBのworkspace境界・権限・外部副作用は実装で強制する必要がある。パッケージ検証は実接続/アプリ実行を意味しない。

## v1.1 更新
## v1.1 追加出典（2026-12-06確認）
- https://github.com/yuuyuu86/GasAPI — 公開README、MIT表記、デプロイ者権限。
- https://github.com/yuuyuu86/GasAPI/blob/main/docs/API.md — API v1、読み取りaction、Gmail履歴/Calendar同期、Classroom。
- https://github.com/yuuyuu86/GasAPI/blob/main/docs/INTEGRATION.md — SDK、キー管理、エラー。
- https://github.com/yuuyuu86/GasAPI/blob/main/docs/MCP.md — ローカルstdio、読み取り、診断。
- https://developers.google.com/workspace/guides/quota-usage-tiers — AIアクセス要件・内部利用例外。
- https://developers.google.com/workspace/guides/configure-mcp-servers — agentic OAuthと管理設定。
設計判断: GasAPIを条件付き候補、ClassroomとGmailをMVP候補へ。API本文の一般的な同期非対応記述と個別の同期action記述に差があるため、デプロイ版で確認する。実接続・SDKコード取り込み・規約適合性は未検証。

## v1.2 ブランド決定
ユーザー承認のA案画像を references/brand/approved-concept-A.png に収録。フラット版は画像の形を基に再作図したもので、生成画像との完全一致は保証しない。商標・ドメイン未確認。

## 2026-12-06 実装時の追記
### 決定
- ライセンス(更新): 当初プロプライエタリとしたが、SIWCの対象が「open-source and locally hosted apps」のため、利用者の決定でコードをMITに変更(`LICENSE`、package.json `MIT`)。ブランド素材は対象外。権利者表記は GitHub アカウント名。リポジトリは現在も非公開で、公開は未実施(要承認)。SIWCが「公開されたOSS」を要件とするか、非公開リポジトリで足りるかは未確認。
- ドメインは未取得。ドメイン依存機能は現時点でなし。macOS appId は暫定(`app.yohalio.desktop`)。商標は未確認のまま。
- Apple Developer: 利用者は加入済みと申告。署名・公証は利用者のIDで実行(未実施)。

### Sign in with ChatGPT / Codex app-server(実装時に公式ページを再確認。2026-12-06 取得)
出典: developers.openai.com/siwc/token-sharing-open-source ほか3ページ(preview-limitations, codex-app-server, profiles-and-sessions)。sign-in / token-reference / errors ページは未読。
- 対象は「open-source and locally hosted apps」。有料アプリやリモートホストは interest form 経由。個人利用の可否は記載なし。**MITにしたが、リポジトリが非公開の間に対象となるか、また個人利用の可否は未確認。G1の実接続前に要確認。**
- ChatGPTの会話や他のアカウント情報へのアクセスは付与されない。Responses APIは `store:false`, `stream:true` 必須、多数のパラメータ・hosted toolsは非対応。
- OAuth: PKCE + loopback、`ext_agent_host_id` を永続化、refresh tokenはローテーション(更新を直列化)、失効は revocation endpoint。資格情報はローカルの保護された保管先のみ(ログ・URL・ブラウザストレージ禁止)。
- 利用枠: Plusの5時間枠は ChatGPT プランを使う全アプリで共有。追加課金の扱いは記載なし(chatgpt.com/settings/usage で確認・制限)。
- app-server: `codex app-server --listen stdio://` + `-c model_providers...env_key="ACCESS_TOKEN"`。改行区切りJSON。initialize → initialized → thread/start → turn/start、`thread/resume` で再開。**停止・承認イベント・サンドボックスはそのページに記載なし(別途検証が必要)**。


## ブランド v2(2026-12-08)
ユーザー提供の `references/brand/YOHALIO-brand-reference-v2.png` を正本に採用。旧A案のY型シンボルは廃止し、ワードマークのOをシンボルとする。素材は正本のトレース(potrace、平滑化あり)で作成し、ワードマークのOはシンボルと同一輪郭に統一。アプリアイコンは黒地に白いO(標準)と白地に黒いO(反転)、Oの幅はタイルの0.556倍。
