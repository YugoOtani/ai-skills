# ai-desk

`onboarding`、`spec-qa`、`taskify`、`plan-impl` が `.ai/` に作るデータを、VS Codeの中で読む拡張。作りかけで、今できるのは、読むこと、テスト観点の案を選ぶこと、AIに頼む文をターミナルに入れることまで。進み具合は `docs/progress.md`。

## 入れる

`ai-skills` の `sync.sh` を実行したあと、WSLにつないだVS Codeのターミナルで実行する。拡張を変えたときも同じ。

```bash
./install.sh
```

Node.js、`python3`、`git` が要る。

## 使う

1. 左端の ai-desk のアイコンを押す
2. 「機能を選ぶ」か、一覧の上のアイコンから機能を選ぶ。リストの右のアイコンで、終わった機能を片付ける
3. 一覧の行を押すと、左の列に画面が開く。図の矢印を押すと、右の列にそのコードか差分が開く
4. 点線の付いた語にマウスを重ねると、意味が出る。左にオレンジの線がある文は、前に見たときから変わった文
5. ＋、「作る」、`↻` の行の右のアイコン、⚠の1行を押すと、AIに頼む文が今のターミナルに入る。実行は自分でEnterを押す。AIは先に起動しておく
6. 文、図の矢印、選んだコードを右クリックすると、質問をターミナルに入れられる。`Ctrl+Alt+Q` は「どういうこと？」

スキルの名前の前に付ける `/` は、設定の `aiDesk.skillPrefix` で替える。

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
- `src/display.ts`：今どの画面を出しているか。開いたことの記録と、変わった文の判定
- `src/screens/`：画面ごとのHTMLの組み立て。`text.ts` は用語と変わった文の印、`sequence.ts` と `boxes.ts` は図
- `src/panel.ts`、`media/`：画面を出す1枚のパネル
- `src/code.ts`：右の列。今のコードか、断片の差分とwhy
- `src/request.ts`、`requestFile.ts`、`terminal.ts`：ターミナルに入れる文の組み立て、複数行の依頼文の保存、送信
- `src/choices.ts`：テスト観点で選んだ案の保存
- `src/plan.ts`、`src/reader.ts`：計画の形と、どの断片を読んでいるか
- `src/server.ts`、`python/`：Plan Reviewから移したもの。段階8で消す
