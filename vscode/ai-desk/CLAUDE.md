# ai-desk

`onboarding`、`spec-qa`、`taskify`、`plan-impl` が作るデータを、VS Codeの中で読み、直し、採否を決める拡張。

## 最初に読む

1. `docs/spec.md`：仕様と設計。U・C・T・H・S の番号で参照する
2. `docs/progress.md`：今の段階と、本人に聞くこと
3. `docs/screens/README.md`：画面の見本。画面を作るときに、該当の画像も開く

## 守ること

1. 拡張はAIを動かさない。`claude` も `codex` も呼ばない。ターミナルに文を入れるだけで、Enterは本人が押す
2. 仕様書にないUX、裏の動き、スキルの使い方は、細かいことでも本人に聞く。選択肢を出して選んでもらう
3. 1回に進めるのは1段階。終わったら動かして確かめ、`docs/progress.md` を更新して、本人の確認を待つ
4. 仕様が変わったら、先に `docs/spec.md` を直す
5. 今のJSONに項目を足さない。検査が知らない項目をエラーにする
6. スキルは拡張なしでも今までどおり使えるようにする。HTMLも作り続ける
7. commitとpushは、本人に頼まれたときだけ
8. 実装を足すたびに、例も更新する。足した機能を例で見られるところまでを、その段階の終わりとする
   - 実物の例：`~/work/ai-support/BugStalker/.ai/`。新しいファイルや項目が要る機能なら、その例を足す。本人が書いた文と、本人の記録（`ui/state.json`）は変えない
   - 付属の見本：`plugins/my-skills/skills/*/examples/`。スキルが読み書きする形が変わったら直す
   - 更新したら、「確かめ方」の検査を通し、例をVS Codeで開いて表示を確かめる

## コードの書き方

1. 関数の中は、関数呼び出しを上から並べた手続きにし、1行ずつは宣言的に書く
2. 変数名だけで、何が入っているかわかるようにする
3. 1つの `for` でする処理は1つ
4. 数字を直接書かず、名前付きの定数にする
5. スキルの指示文には、成果物に関係のない相談や作成の経緯を書かない

## 今あるもの

パスはリポジトリの一番上から。

- `plugins/my-skills/skills/`：スキル。`examples/` に付属の見本がある（`plan-impl` にはない）
- `vscode/ai-desk/`：Plan Review拡張を移して、作り変えている途中。`src/` の役割は `README.md`
  - `src/code.ts`：whyを `CommentThread` で出す処理。段階5で使える
  - `python/adopt.py`、`plan_data.py`、`session.py`：採用と差し替え。段階1で `plan-impl/scripts/` へ移した。元のほうは段階8まで写しとして残す
  - `python/ai.py`、`remake.md`、`review.py` のサーバー：段階8で消す。`plan-impl/scripts/review.py` は同じ名前の別物

## 確かめ方

`plugins/my-skills/skills/` で動かす。どれも終了コード0になる。

```bash
python3 onboarding/scripts/build.py onboarding/examples/placeholder.json /tmp/o.html
python3 spec-qa/scripts/build_spec.py spec-qa/examples/spec.json /tmp/s.html --repo spec-qa/examples/repo --base spec-qa/examples/onboarding.json
python3 taskify/scripts/build_tasks.py taskify/examples/tasks.json /tmp/t.html --repo taskify/examples/repo --spec taskify/examples/spec.json --base taskify/examples/onboarding.json
```

スクリプトの検査は、リポジトリの一番上で `python3 vscode/ai-desk/test/test_scripts.py`。

拡張は `npm ci && npm test`。VS Codeに入れるのは `./install.sh`（WSLにつないだVS Codeのターミナルで実行する）。

## VS Codeの部品の制約

1. `CodeLens` は行の間に1行で出る。色と大きさは個別に変えられない
2. エディタの行の間に、自作の画面を入れる安定したAPIはない。長い文は `CommentThread` で出す
3. `TreeView` の点は `FileDecoration` で付ける。文字の色と短い印だけを変えられる
4. `terminal.sendText` に改行を含めると、途中で実行される
5. 右クリックメニュー（`webview/context` と `data-vscode-context`）に、選んでいる文は渡らない。画面から先に知らせておく
