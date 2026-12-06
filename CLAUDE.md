# Claude Code project instructions

`AGENTS.md` をこのリポジトリの共通指示として最初に読み、同じ安全基準を適用する。
- `prompts/DEVELOPMENT.md` に沿って開発、`prompts/QUALITY_REVIEW.md` に沿ってレビューする。
- PoCの検証結果を先に残し、認証・規約・予算・権限ゲートに不明があれば実接続を停止してモックを進める。
- 既存UI参考画像とデザイントークンを確認し、実際の画面をコンポーネントとして構築する。
- 仕様変更は根拠を記録し、実測と予想を区別する。他のエージェントの差分を勝手に破棄しない。

v1.1の追加仕様・検証は `docs/16_GOOGLE_WORKSPACE_GASAPI.md` と `prompts/GASAPI_VALIDATION.md` を参照。

v1.2は `docs/17_BRAND_GUIDELINES.md` と `assets/brand/` を正式なブランド実装の基準とする。
