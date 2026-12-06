# Third-party licenses (確認日 2026-12-06)

アプリに同梱される実行時依存と、開発時依存。すべて寛容ライセンスで、MITでの公開と両立する(各ライセンス文の保持が必要)。

| パッケージ | バージョン | ライセンス | 区分 |
|---|---|---|---|
| electron(Chromium/Node同梱) | 45.6.1 | MIT(+Chromium各種、`Electron.app/Contents/Resources/LICENSES.chromium.html`) | 実行時 |
| react / react-dom | 19.3.1 | MIT | 実行時(バンドル) |
| zod | 4.6.7 | MIT | 実行時(バンドル) |
| electron-vite / vite / @vitejs/plugin-react | 6.0.0 / 8.4.1 / 6.3.1 | MIT | 開発時 |
| electron-builder | 26.18.0 | MIT | 開発時 |
| typescript | 7.0.2 | Apache-2.0 | 開発時 |
| vitest | 5.1.2 | MIT | 開発時 |

間接依存の全ライセンス一覧は配布前に自動生成して添付する(未実施)。ブランド素材(assets/brand/)は LICENSE の Brand exception(assets/brand/NOTICE.md)に従い、MITの対象外。
