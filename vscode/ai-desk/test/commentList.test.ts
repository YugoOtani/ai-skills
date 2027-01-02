import * as assert from "node:assert/strict";
import { test } from "node:test";
import { Comment, CommentPlace } from "../src/domain/comments/commentFile";
import { commentDetail, commentLabel, listedComments, namesToSend, placeLabel } from "../src/domain/comments/commentList";

const talkOf = (...lines: [string, string][]) => lines.map(([だれ, 文]) => ({ だれ, 文 }));
const comment = (番号: number, 状態 = "未対応", 場所: CommentPlace = { 画面: "仕様", キー: "Q1", 文: "文" }): Comment => ({ 番号, 場所, やりとり: talkOf(["本人", "直して"]), 状態 });

test("未対応を上に並べ、その中は渡した名前の順。送るのは、未対応がある名前だけ", () => {
  const files: Record<string, Comment[]> = { f: [comment(1, "返事あり"), comment(2)], 解説: [comment(1)], 済み: [comment(1, "返事あり")] };
  const listed = listedComments(["f", "解説", "済み"], (name) => files[name]);
  assert.deepEqual(listed.map(({ name, comment: { 番号 } }) => `${name}${番号}`), ["f2", "解説1", "f1", "済み1"]);
  assert.deepEqual(namesToSend(listed), ["f", "解説"]);
  assert.deepEqual(namesToSend([]), []);
});

test("行には、本人が最後に書いた文を1行で出す", () => {
  const talk = talkOf(["本人", "直して"], ["AI", "直しました"], ["本人", "まだ\n違う"], ["AI", "もう一度直しました"]);
  const replied = { ...comment(1, "返事あり"), やりとり: talk };
  assert.equal(commentLabel(replied), "まだ 違う");
  assert.equal(commentDetail(replied), "仕様 Q1\n\n文\n\n本人: 直して\n\nAI: 直しました\n\n本人: まだ\n違う\n\nAI: もう一度直しました");
});

test("場所は短く出す。断片の印は、読めないので出さない", () => {
  const labelAt = (place: Omit<CommentPlace, "文">) => placeLabel(comment(1, "未対応", { ...place, 文: "文" }));
  assert.equal(labelAt({ 画面: "仕様", キー: "Q4" }), "仕様 Q4");
  assert.equal(labelAt({ 画面: "用語集", キー: "" }), "用語集");
  assert.equal(labelAt({ 画面: "既存の処理", 項目: "取り消す", キー: "注文→保存先" }), "既存の処理「取り消す」 注文→保存先");
  assert.equal(labelAt({ 画面: "計画", 項目: "型", キー: "0123456789ab" }), "計画「型」");
  assert.equal(labelAt({ 画面: "コード", ファイル: "src/a.py", 行: [14, 16] }), "a.py:14-16");
  assert.equal(labelAt({ 画面: "計画の差分", キー: "0123456789ab", ファイル: "src/a.py", 行: [3, 3] }), "計画 a.py:3");
});
