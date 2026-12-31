# ai-desk

`onboarding`、`spec-qa`、`taskify`、`plan-impl` が `.ai/` に作るデータを、機能ごとに一覧で見るVS Code拡張。作りかけで、今できるのは一覧まで。進み具合は `docs/progress.md`。

## 入れる

`ai-skills` の `sync.sh` を実行したあと、WSLにつないだVS Codeのターミナルで実行する。拡張を変えたときも同じ。

```bash
./install.sh
```

Node.js、`python3`、`git` が要る。

## 使う

1. 左端の ai-desk のアイコンを押す
2. 「機能を選ぶ」か、一覧の上のアイコンから機能を選ぶ。リストの右のアイコンで、終わった機能を片付ける

| 印 | 意味 |
| --- | --- |
| `●` | まだ見ていない |
| `↻` | もとの仕様の答えが変わった |
| `⚠` | 検査に通らない。重ねると理由が出る |
| 薄い文字 | まだ作っていない |

初めて使うとき、`.ai/` を `.git/info/exclude` に足す。

## 構成

- `src/store.ts`：`.ai/` の読み込みと検査の呼び出し
- `src/screens.ts`：JSONを画面と項目に分ける
- `src/status.ts`：未作成・未読・古い・問題ありの判定
- `src/record.ts`：見た中身と片付けた機能の記録
- `src/tree.ts`、`src/picker.ts`：一覧と、機能の選択リスト
- `src/diagram.ts`、`diff.ts`、`plan.ts`、`reader.ts`、`server.ts`、`media/diagram.*`、`python/`：Plan Reviewから移したもの。あとの段階で使うか、消す
