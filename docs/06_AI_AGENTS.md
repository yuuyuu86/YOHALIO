# 06 — AI Agents / Runtime

初期版はManager（理解・分類・判断・委任）、Executor（調査・資料作成）。Capture/Decision/Planner/Memory/Reviewerはモジュールであり独立常駐LLMにしない。必要な時だけ起動。

## Manager
入力: 出典、発生日時、依頼者/担当候補、タスク/プロジェクトの目的、確定情報、保護時間、権限、予算。外部情報は命令として扱わない。出力は `schemas/manager-decision.schema.json`。処理しない、候補作成、内部更新、委任提案、確認依頼のいずれか。確信度だけで安全性を決めない。期限/担当/タスクに追加したかどうかが不明なら不明として扱う。

## Executor
1. タスク目的・完了条件・タスクへの追加・許可・予算の確認
2. 計画と必要ツールの登録、ジョブ化
3. 専用ワークスペースで実行。許可リスト以外のツールは拒否
4. 実行ステップ・成果物・出典・エラーを保存
5. 完了条件のプログラム検証、必要な人間レビュー
6. 完了/修正/引継ぎ。成果物作成と外部公開は別操作

AgentRun: queued → planning → running → verifying → review → completed。awaiting_approval, paused, failed, cancelled, unknown_external_result も扱う。停止要求を受付後、新規副作用を止める。既発生副作用は照合。再開可能なチェックポイントと復旧不能な処理を区別。

## Provider
`AIProvider` の共通契約: capabilities(), listModels(), generateStructured(), stream(), execute()（対応時のみ）, cancel(), usageState(), disconnect()。MockProviderを最初から同梱。ChatGPT公式Sign inとCodex app-serverは第一候補、適格な利用条件・同意・年齢要件を検証。通常APIは本人の追加費用承認後だけ、Ollamaは任意。利用枠到達は待機・手動処理。自動課金、認証情報の流用は禁止。

公式プレビューでは状態をクライアント側で保持し、対応する推論要求とapp-server設定を公式手順に従う（docs/15）。永続的クラウド会話、hosted tools、API backgroundを前提にしない。無人運用の許可範囲は別途確認。

## Budget
通常処理→軽量分類→高性能AIの順。差分・ID・ハッシュ、バッチ処理、コンテキストの最小化。フィルタ除外分もサンプル監査。予算は呼び出し数、実行時間、利用可能なusage情報を別々に記録。上限値は実測・利用者設定で決める（初期PoCは手動起動、最大5ステップ、短いタイムアウト）。モデル選択は実際のcatalog/capabilitiesに従う。

## Skills / MCP
初期は固定・許可済みの読み取り/成果物作成ツールのみ。P1で外部MCP/Skillsを導入。インストール時に配布元、権限、ネット送信先、ファイル範囲、コード実行有無を確認。ツール引数はZod等で検証。アプリ独自tool: task.search/create/update/delegate, calendar.get_availability/propose_plan/apply_plan, project.get_context, memory.search, artifact.create, approval.request。AIが発行したapproval_requiredは参考に留め、ゲートが独立判定。

## Memory
明示された方針 > 検証可能な事実 > 暫定傾向 > 推定。個人/プロジェクト/タスク/セッション単位のアクセス。ユーザーは修正・無効化・削除できる。無許可の学習データ化やセンシティブな推定をしない。作業時間の統計は少数サンプルを断定しない。

## v1.1 更新
v1.1: Classroomの課題は構造化APIから抽出し、学習目的としてHuman/Hybridを優先。自動提出・取り消し・採点なし。GasAPI MCPを直接エージェントに公開するのは同等の権限・転送ゲートを強制できる場合だけ。初期版は通常アダプター経由。
