# Plan Review

`plan-impl` が作った計画を、シーケンス図の順に読むVS Code拡張。

## 入れる

`ai-skills` の `sync.sh` を実行したあと、VS CodeのターミナルでWSLにつないで実行する。拡張を変えたときも同じ。

```bash
./install.sh
```

Node.js、`python3`、`git` が要る。

## 使う

1. `/plan-impl` で計画を作る
2. コマンドパレットで「Plan Review: 始める」を選ぶ

| 操作 | 方法 |
| --- | --- |
| 場所を選ぶ | 図の矢印、または一覧の断片を押す |
| 次・前の断片 | `Alt+N`・`Alt+P`、または差分の右上の矢印 |
| whyを読む | 文の左の吹き出しを押す |

計画がまだ途中でも読み始められる。`plan-impl` がwhyや図を足すと、自動で読み直す。

この拡張は、コメントの一覧が自動で開かないように `comments.openView` の既定値を `never` にする。ほかの拡張のコメントにも効くので、戻すなら自分の設定に書く。

## 構成

- `src/`：画面。`reader.ts` が読む位置、`diagram.ts` が左の図、`diff.ts` が右の差分とwhy
- `media/`：図の描画
- `python/`：計画の読み込みと、採否・作り直しの処理。検査は `plan-impl` の `scripts/` を使う
