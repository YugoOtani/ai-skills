# ai-desk

`onboarding`、`spec-qa`、`taskify`、`plan-impl` が `.ai/` に作るデータを、VS Codeの中で読む拡張。できるのは、読むこと、テスト観点の案を選ぶこと、コードのそばに説明を出すこと、コメントを付けること、文をその場で書き換えること、計画の採否を決めること、AIに頼む文をターミナルに入れること。進み具合は `docs/progress.md`。

## 入れる

`ai-skills` の `sync.sh` を実行したあと、WSLにつないだVS Codeのターミナルで実行する。拡張を変えたときも同じ。

```bash
./install.sh
```

Node.js、`python3`、`git` が要る。

## 使う

1. 左端の ai-desk のアイコンを押す
2. 「機能を選ぶ」か、一覧の上のアイコンから機能を選ぶ。リストの右のアイコンで、終わった機能を片付ける
3. 一覧の行を押すと、左の列に画面が開く。図の矢印を押すと、右の列にそのコードか差分が開く。「関連する処理」の行を押すと、画面が閉じてコードだけになる
4. 点線の付いた語にマウスを重ねると、意味が出る。左にオレンジの線がある文は、前に見たときから変わった文
5. ＋、「作る」、`↻` の行の右のアイコン、⚠の1行を押すと、AIに頼む文が今のターミナルに入る。実行は自分でEnterを押す。AIは先に起動しておく。「作る」は、先に要るもの（仕様の答え、テスト観点の案など）が足りなければ、文を入れずに足りないものを並べる
6. 文、図の矢印、選んだコードを右クリックすると、質問をターミナルに入れられる。`Ctrl+Alt+Q` は「どういうこと？」
7. コードを開くと、行の上にwhatと⚠（壊しやすいところ）が出る。左の吹き出しを押すと、whatの行では例、そのほかの行ではwhyと残した質問が開く。計画の差分では、コードの中のコメントがwhatになる。エディタ右上の目のアイコンで、全部を消したり出したりする
8. 「既存の処理」の場面か「関連する処理」を開いている間は、その処理のwhatとwhyだけになる。コードでカーソルを動かすと、当たる矢印が緑になる
9. 右クリックの「直してほしい…」か `Ctrl+Alt+C` で、文、図、コードにコメントを付ける。画面では `Ctrl+Enter`、コードでは `Enter` で保存する
10. 付けたコメントは「コメント」欄に並ぶ。青が未対応、オレンジが返事あり。行を押すと付けた場所へ移り、右のアイコンで消すか閉じる。欄の名前にマウスを重ねて送るアイコンを押すと、未対応のコメントをまとめて頼む文が入る。AIの返事がオレンジの印で付くので、✓で閉じるか、同じ枠に書き足してもう一度頼む
11. 画面の文を押すと、その場で書き換えられる。`Ctrl+Enter` か✓で保存し、`Esc` でやめる。テスト観点の案、図の矢印、型とソースファイルの説明は、右クリックの「書き換える」から。コードのwhatは押す、例とwhyは枠の鉛筆を押す
12. 計画の断片を開き、差分の右上の✓で採用、✕で不採用にする。採用するとリポジトリのコードが変わる（commitはしない）。書き換えるコードを別の断片が作るときは、その一覧が出て、まとめて採用できる。戻る矢印で取り消す。不採用は、理由と一緒にコメントとして次に頼む文に入る
13. `Alt+N` と `Alt+P` で、次と前の断片か矢印へ移る

スキルの名前の前に付ける `/` は、設定の `aiDesk.skillPrefix` で替える。

| 印 | 意味 |
| --- | --- |
| `●` | まだ見ていない |
| `🟠` | 欄の上のアイコンに用がある（「機能」はコードに付いた返事とほかの機能の未読、「コメント」は未対応のコメント） |
| `↻` | もとの仕様の答えが変わった。AIが変更を反映し終えるまで残る |
| `⚠` | 検査に通らない。重ねると理由が出る |
| 薄い文字 | まだ作っていない |

仕様とタスクの検査は、成果物のJSONにある「コミット」の時点のコードと照らす。あとでコードを変えたり、計画を採用したりしても、`⚠` は付かない。

初めて使うとき、`.ai/` を `.git/info/exclude` に足す。

## 構成

`src/` は、層で分け、その中を機能で分ける。

- `domain/`：成果物、コメント、計画、コードの行、編集、依頼文の決まり。VS Codeに触らない
- `html/`：画面のHTMLと図のSVGの組み立て。VS Codeに触らない
- `ui/`：VS Codeとのやり取り。`desk/` が組み立て、`lists/` が左の一覧、`screen/` が成果物の画面、`code/` がコードの列

読み込みは `ui` → `html` → `domain` の向きだけにする。

- `extension.ts`：拡張の入口。`.ai/` のあるフォルダを探して `Desk` を始める
- `domain/shared/jsonFile.ts`：JSONと文のファイルの読み書き
- `domain/artifacts/artifactStore.ts`：成果物の読み込みと検査の呼び出し、最後に正しかった内容の保持
- `domain/artifacts/aiFolder.ts`：`.ai/` の中のファイルの場所と、機能の名前。変わったファイルから読み直すものを決める
- `domain/artifacts/skillScripts.ts`：スキルのスクリプトの実行
- `domain/artifacts/screenCatalog.ts`：画面の一覧。JSONを画面と項目に分ける
- `domain/artifacts/screenStatus.ts`：未作成・未読・古い・問題ありの判定
- `domain/artifacts/seenRecord.ts`：見た中身と片付けた機能の記録
- `domain/artifacts/unseenItems.ts`：一覧の上の丸で知らせる、ほかの機能の未読とコードに付いた返事
- `domain/artifacts/gitExclude.ts`：`.ai/` をGitの対象から外す
- `domain/comments/commentFile.ts`：コメントの読み書きと、まだ見ていない返事の判定
- `domain/comments/commentList.ts`：「コメント」欄の並べ方と、行に出す文
- `domain/comments/keptNoteFile.ts`：残した質問の読み書き
- `domain/plan/planView.ts`：計画の形
- `domain/plan/planReader.ts`：どの断片を読んでいるか
- `domain/plan/stepDecisions.ts`：断片の採否の判定と、不採用の記録。採用は `plan-impl` の `review.py` が行う
- `domain/code/codePlace.ts`：コードの中の範囲と、その書き方
- `domain/code/codeRemarks.ts`：タスクのJSONから、行に付ける説明（what、例、why、壊しやすいところ）を取り出す
- `domain/code/committedFile.ts`：コミットの時点のファイルを読む
- `domain/code/lineMap.ts`、`lineDiff.ts`：元のファイルと今のファイルの行の突き合わせ
- `domain/editing/textEdit.ts`：その場の編集の保存、ぶつかりの確認
- `domain/editing/editDraft.ts`、`artifactCheck.ts`：検査のための写しと、写しの検査
- `domain/editing/editFollowUp.ts`：保存したあとの、見た中身とコメントの場所の直し
- `domain/editing/textPath.ts`：JSONの中の1つの文を指す道順。項目が増えたり並び替わったりしても、同じ文を探し直す
- `domain/editing/testChoice.ts`：テスト観点で選んだ案の保存
- `domain/requests/terminalText.ts`：ターミナルに入れる文の組み立て
- `domain/requests/prerequisites.ts`：作る前に要るもののうち、足りないものの判定
- `domain/requests/requestFile.ts`：複数行の依頼文の保存
- `html/documentHtml.ts`、`planHtml.ts`、`repositoryHtml.ts`：画面ごとのHTML。仕様やタスクの文、計画、リポジトリの解説
- `html/sequenceSvg.ts`、`boxesSvg.ts`：シーケンス図と、箱と矢印の図
- `html/textWriter.ts`：用語と変わった文の印、書き換えられる文の印
- `ui/desk/desk.ts`：全体の組み立てとコマンドの登録。変化があったら表示を新しくする
- `ui/desk/aiFolderWatcher.ts`：`.ai/` の変化の監視
- `ui/desk/saveQueue.ts`：書き換えと採否の保存を、1つずつ順に行う
- `ui/desk/stepActions.ts`、`commentActions.ts`：断片の採否と、コメントの操作
- `ui/desk/terminalRequests.ts`、`selectedCode.ts`、`terminal.ts`：AIへの頼みごとと質問を、ターミナルに入れる
- `ui/lists/deskLists.ts`：左の3つの欄の更新と、行を選んだ状態にすること
- `ui/lists/screenTree.ts`、`repositoryTree.ts`、`commentTree.ts`：「機能」「リポジトリ」「コメント」の各欄（`TreeView`）
- `ui/lists/statusDecoration.ts`：一覧の行に付ける点と印
- `ui/lists/featurePicker.ts`：機能の選択リスト
- `ui/screen/screenDisplay.ts`：今どの画面を出しているか。開く・移る・押されたときの動き
- `ui/screen/openedScreen.ts`、`planReading.ts`：開いている画面の状態と、計画をどこまで読んだか
- `ui/screen/shownScreen.ts`、`commentedScreen.ts`：画面の種類と呼び名。コメントを付けた画面を探す
- `ui/screen/shownContent.ts`、`screenPages.ts`：画面に出す中身の取り出しと、パネルに送る形への組み立て
- `ui/screen/screenPanel.ts`、`press.ts`：成果物の画面（`WebviewPanel` 1枚）とのやり取りと、届く操作の形
- `ui/screen/arrowPlaces.ts`：カーソルの位置に当たる矢印
- `ui/code/codePane.ts`：今のコードか差分を、成果物の画面の右に開く。画面がなければ左の列に開く
- `ui/code/codeNotes.ts`：コードのそばの説明の表示と切り替え
- `ui/code/explainedCode.ts`：コードのそばに出す説明を集め、付ける行を決める
- `ui/code/noteBoxes.ts`、`noteThreads.ts`：行の下の枠の中身と、枠を作る・動かす・消すこと
- `ui/code/whyEdits.ts`、`whatInput.ts`：whyと例、whatの書き換え
- `ui/code/stepWhys.ts`、`stepUris.ts`：計画の断片に付くwhyと例、差分のURI
- `ui/code/documentLines.ts`、`documentUris.ts`、`selectedLines.ts`：開いているファイルの行の突き合わせ、ファイルの場所、選んでいる行
- `ui/shared/contextKeys.ts`、`errorReport.ts`、`featureSelection.ts`：`when` で使う印、失敗の知らせ、選んでいる機能
- `media/screen/main.js`：画面のスクリプトの入口。拡張から届いた知らせを振り分ける
- `media/screen/pageView.js`：画面の描き直し。読んでいた位置と開いていたものを保つ
- `media/screen/shownPage.js`：今出している画面のデータと、描き直しの頼み方
- `media/screen/extensionHost.js`：拡張への知らせ
- `media/screen/press.js`：クリックとキーで押したときの動き
- `media/screen/selectedText.js`、`textBlocks.js`：選んでいる文と右クリックした文の知らせ、文の探し方
- `media/screen/notePlacement.js`、`noteMarks.js`、`noteBoxes.js`：残した質問とコメントの枠を文のそばに置くこと、吹き出しの印、枠の中身
- `media/screen/commentWriting.js`：新しいコメントを書く欄
- `media/screen/inlineEdit.js`：その場の書き換え
- `media/screen/requestDraft.js`：依頼文の書きかけ
- `media/screen/textInput.js`、`boxParts.js`：入力欄、アイコンのボタン、段落
- `media/screen/termTip.js`：用語の意味の表示
- `media/screen.css`：画面の見た目
