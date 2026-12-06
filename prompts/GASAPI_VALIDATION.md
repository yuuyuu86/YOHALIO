# GasAPI / Classroom validation
先に docs/16、docs/11、AGENTS を読む。以下は実装担当用。本人の許可と管理者の条件が不明なら実データを取得せず、fixtureだけで検証する。

| ID | 検証 | 合格条件 |
|---|---|---|
| G9-1 | 利用条件 | 許可された用途・提供形態・アカウント・組織設定を記録、禁止/不明ならBLOCKED |
| G9-2 | SDK | 上流commit/ライセンス/Node版を記録、main/service限定 |
| G9-3 | 診断 | system.infoとサービス実アクセスを分離、キーはread-only、拒否時停止 |
| G9-4 | 権限 | AI送信・保存・取得の別ゲート、無許可action・URL拒否、秘密非露出 |
| G10-1 | Gmail | ページ/履歴処理、失効時の限定再同期、途中失敗でcursor進めない |
| G10-2 | Calendar | sync対応確認、削除/繰返し/終日/期限切れ、Notion Calendar重複なし |
| G10-3 | Classroom | UTC→表示TZ、本人のみ、未取得unknown、変更と手動編集の分離 |
| G10-4 | 接続解除 | ジョブ停止、資格失効、保持条件に応じ派生削除、再接続で重複なし |
| G10-5 | 負荷 | ページ/ポーリング・GAS quota・利用枠を計測、無断有料化なし |

報告: 各項目PASS/FAIL/BLOCKED/NOT_RUN、mock/real、バージョン、根拠URL、匿名化結果、未解決、次の対策。キー/実URL/本文/授業名は記録しない。旧版のaction非対応は診断で明示し、規約違反や拒否を迂回しない。
