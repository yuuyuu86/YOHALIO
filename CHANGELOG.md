# v1.2 — YOHALIO

- 製品名と採用A案、ブランドトークン、全9画面のヘッダーを更新。
- SVG/PNG、macOS ICNS、iOS PNG、ライト/ダーク起動画面、ガイドを追加。
- v1.1のGasAPI・Classroom・Notion Calendar仕様、DBマイグレーション、テストを維持。
- 実接続とアプリの実装・署名・配布は未検証。

# v1.1
- GasAPIを条件付きproviderとして追加。Gmail/Calendar/Classroom、公式MCP/CLIを保持。
- 上流資料のGmail history / Calendar syncを反映。旧版との互換性は実接続で確認。
- DB migration 002、追加IPC契約、fixture、検証指示、UI詳細2枚、設定画面更新。
- read-only方針、学校/組織許可、規約と保存/AI送信の個別ゲート。
- 元のv1.0パッケージを保持。本ZIPは設計・実装用資料であり動作アプリではない。
