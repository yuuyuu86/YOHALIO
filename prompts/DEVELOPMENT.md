# 開発指示（Codex / Claude Codeに渡す）

あなたはYOHALIOの実装担当です。現在のディレクトリにあるREADME.md、AGENTS.md（Claude CodeはCLAUDE.mdも）、docs/全ファイル、schemas/、fixtures/、references/ui/README.mdを読み、最終修正版仕様に従ってください。

目的は管理負担を減らすこと。まず実際に動作する縦切りPoCを構築し、その後は依存関係を守ってMVPを進めてください。未確定技術を捏造せず、公式情報・動作試験に基づき判断してください。

1. 現状調査、実装計画、依存バージョン/ライセンス/実行環境確認。`IMPLEMENTATION_PLAN.md`作成。
2. Electron+React+TypeScript+Viteを基本とする。安全なpreload/IPC、SQLite/Drizzle、型・入力検証、MockProvider、fixture、テストを先に用意。
3. 合成依頼→抽出→出典付きタスク→保護時間を守る計画→モックExecutor成果物→確認まで繋げる。Mockは明示表示。
4. `prompts/TECHNICAL_VALIDATION.md` を実行。公式認証・本人の同意が要る操作は、必要な情報/操作をまとめてユーザーに提示。利用条件が未確認なら実接続を止め、モックを進める。認証回避・追加料金発生・外部への無許可操作は絶対に行わない。
5. 該当ゲート合格後、docs/14のCore→Automation→Agentを実装。通常処理だけでも使える。全7画面、連携状態、失敗状態、停止/承認/Undoを実UIで構築。
6. 参考画像の余白・レイアウト・フォント・カラー・密度を忠実に再現。UIにデザインシステムの説明を表示しない。紫・グラデーション禁止。サービス公式色は維持。画像生成は必要な新規素材があり利用可能な公式画像生成ツールを使える場合のみ。既存UIライブラリや公式素材を優先し、画像を背景にして機能を偽装しない。
7. test planを実行し、機能・性能・セキュリティ・UIをレビュー。`VALIDATION_REPORT.md` とREADMEに手順・結果・未実施・障害・次の作業を記録。実測と目標を区別。リポジトリの公開、デプロイ、送信は勝手に行わない。

MVPのスコープを超える機能は設計を残し、コア体験が成立してから着手する。重大な障害がなければ毎回ユーザーの承認を求めず、ローカルで許可された実装/テストを進める。認証や重要副作用は例外。最後に変更一覧、実行コマンド、テスト結果、未解決事項を報告する。

v1.1追加: `prompts/GASAPI_VALIDATION.md` を技術検証の一部にする。既存仕様にGasAPIとClassroomを統合する。認可が未確認なら実連携を実行せずfixtureで開発。SDKの対応版を確認し、必要なactionのみに限定。

## v1.2 ブランド実装
旧仮称はYOHALIOに置換する。`docs/17_BRAND_GUIDELINES.md`、`assets/brand/README.md`、`schemas/design-tokens.json` と全9画面を参照。採用素材のSVGを使用し、スクリーンショットの貼り付けや別のロゴの生成で実装を代用しない。macOS向けelectron-builderのicon設定には `assets/brand/YOHALIO.icns` を指定（実際の設定パスはプロジェクト構造に合わせる）。iOS素材は将来用。起動時間を意図的に延ばさない。ブランド試験B01〜B08と実機試験を報告。GasAPIとClassroomを含むv1.1要件、PoCのゲートはそのまま維持。
