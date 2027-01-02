import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { addComment, appendComment, closeComment, Comment, commentsOn, dropComment, hasNewReply, readComments, seenOf } from "../src/domain/comments/commentFile";

const place = (文: string, 項目?: string) => ({ 画面: "仕様", キー: "Q1", 文, ...(項目 ? { 項目 } : {}) });

function fileIn(t: { after(action: () => void): void }): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return path.join(folder, "comments", "f.json");
}

/** AIが desk.py で返事をしたのと同じ形にする */
function replyAsAi(file: string, number: number): void {
  const comments: Comment[] = JSON.parse(fs.readFileSync(file, "utf8"));
  const target = comments.find((comment) => comment.番号 === number)!;
  target.やりとり.push({ だれ: "AI", 文: "直しました" });
  target.状態 = "返事あり";
  fs.writeFileSync(file, JSON.stringify(comments));
}

test("付ける、返事が付く、書き足す、閉じる、までの状態", (t) => {
  const file = fileIn(t);
  addComment(file, place("文"), " 直して\n");
  assert.deepEqual(readComments(file), [{ 番号: 1, 場所: place("文"), やりとり: [{ だれ: "本人", 文: "直して" }], 状態: "未対応" }]);
  replyAsAi(file, 1);
  appendComment(file, 1, "まだ違う");
  const [comment] = readComments(file);
  assert.deepEqual([comment.状態, comment.やりとり.length], ["未対応", 3]);
  closeComment(file, 1);
  assert.deepEqual(readComments(file), []);
  addComment(file, place("文"), "次");
  assert.equal(readComments(file)[0].番号, 2, "閉じたものの番号は使い回さない");
});

test("消せるのは、AIが返事をしていないものだけ", (t) => {
  const file = fileIn(t);
  addComment(file, place("a"), "1つ目");
  addComment(file, place("b"), "2つ目");
  replyAsAi(file, 1);
  dropComment(file, 1);
  dropComment(file, 2);
  assert.deepEqual(readComments(file).map((comment) => comment.番号), [1]);
});

test("読めないものは飛ばすが、書くときは残す。壊れたファイルには書かない", (t) => {
  const file = fileIn(t);
  addComment(file, place("a"), "1つ目");
  fs.writeFileSync(file, JSON.stringify([...JSON.parse(fs.readFileSync(file, "utf8")), { 番号: 7 }, { 番号: 8, 場所: { 画面: "コード", 文: "x" }, やりとり: [], 状態: "未対応" }]));
  assert.equal(readComments(file).length, 1);
  addComment(file, place("b"), "次");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).map((one: any) => one.番号), [1, 7, 8, 9]);
  fs.writeFileSync(file, "[");
  assert.deepEqual(readComments(file), []);
  assert.throws(() => addComment(file, place("c"), "x"));
  assert.equal(fs.readFileSync(file, "utf8"), "[");
});

test("なくなった場面のコメントは、先頭の場面に出す", () => {
  const comment = (番号: number, 項目?: string): Comment => ({ 番号, 場所: place("文", 項目), やりとり: [], 状態: "未対応" });
  const numbersOn = (child: string | undefined, names: string[], comments: Comment[]) => commentsOn("仕様", child, names, comments).map((one) => one.番号);
  assert.deepEqual(numbersOn("A", ["A", "B"], [comment(1, "A"), comment(2, "B"), comment(3, "消えた")]), [1, 3]);
  assert.deepEqual(numbersOn(undefined, [], [comment(1)]), [1]);
});

test("返事は、見るまで新しい。書き足しへの返事も、もう一度新しくなる", (t) => {
  const file = fileIn(t);
  addComment(file, place("文"), "直して");
  assert.equal(hasNewReply(readComments(file)), false);
  replyAsAi(file, 1);
  assert.equal(hasNewReply(readComments(file)), true);
  const seen = seenOf(readComments(file));
  assert.equal(hasNewReply(readComments(file), seen), false);
  appendComment(file, 1, "まだ");
  replyAsAi(file, 1);
  assert.equal(hasNewReply(readComments(file), seen), true);
});
