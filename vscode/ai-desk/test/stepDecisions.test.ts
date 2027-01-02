import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { LineMap } from "../src/domain/code/lineMap";
import { addComment, Comment, readComments } from "../src/domain/comments/commentFile";
import { PlanView, Step } from "../src/domain/plan/planView";
import { basesOf, cancelRejection, commentsInPlan, decisionOf, rejectStep } from "../src/domain/plan/stepDecisions";

const KEYS = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"];
const step = (番号: number, 印: string): Step => ({ 番号, 印, 変更内容: `変更${番号}`, まとまり: "正常", コミット: "", 仕様: [], 前提: [], 文: [], ファイル: [] });
const viewOf = (...手順: Step[]): PlanView => ({ 機能: "", 作業場所: "", リポジトリ: "", 手順, 型: [], 場面: [], 仕様: {}, 図の問題: [], 採用: [] });
const [first, second] = [step(1, KEYS[0]), step(2, KEYS[1])];
const view = viewOf(first, second);

function fileIn(t: { after(action: () => void): void }): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return path.join(folder, "f.json");
}

function replyAsAi(file: string): void {
  const comments: Comment[] = JSON.parse(fs.readFileSync(file, "utf8"));
  comments.forEach((comment) => {
    comment.やりとり.push({ だれ: "AI", 文: "直しました" });
    comment.状態 = "返事あり";
  });
  fs.writeFileSync(file, JSON.stringify(comments));
}

test("不採用は、理由が空でもコメントとして残り、取り消すと消える", (t) => {
  const file = fileIn(t);
  rejectStep(file, first, " ");
  rejectStep(file, second, "いらない");
  const comments = readComments(file);
  assert.deepEqual(comments.map((comment) => comment.やりとり[0].文), ["不採用", "不採用: いらない"]);
  assert.deepEqual(comments[0].場所, { 画面: "計画", 項目: "正常", キー: KEYS[0], 文: "変更1" });
  assert.equal(decisionOf(first, view, comments), "不採用");
  assert.equal(decisionOf(first, { ...view, 採用: [KEYS[0]] }, comments), "採用");
  cancelRejection(file, first, comments);
  assert.deepEqual([first, second].map((one) => decisionOf(one, view, readComments(file))), ["未決", "不採用"]);
});

test("土台の断片は、土台の土台までたどり、採用済みと前提だけのものを除く", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((key, index) => step(index + 1, key));
  const steps = [{ ...c, 先に当てる: ["変更2"], 前提: ["変更2", "変更4"] }, a, { ...b, 先に当てる: ["変更1"] }, d];
  const keysOf = (...採用: string[]) => basesOf(steps[0], { ...viewOf(...steps), 採用 }).map((base) => base.印);
  assert.deepEqual([keysOf(), keysOf("a"), keysOf("a", "b")], [["a", "b"], ["b"], []]);
  assert.deepEqual(basesOf(d, viewOf(...steps)), []);
});

test("返事のあとに取り消すと、消さずに閉じる", (t) => {
  const file = fileIn(t);
  rejectStep(file, first, "");
  replyAsAi(file);
  cancelRejection(file, first, readComments(file));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8"))[0].状態, "閉じた");
  assert.equal(decisionOf(first, view, readComments(file)), "未決");
});

test("AIが直した断片は、決めていない状態に戻り、返事はその断片に付く", (t) => {
  const file = fileIn(t);
  rejectStep(file, first, "");
  replyAsAi(file);
  const remade = viewOf({ ...first, 番号: 2, 印: "cccccccccccc" }, { ...second, 番号: 1 });
  const comments = readComments(file);
  assert.equal(decisionOf(remade.手順[0], remade, comments), "未決");
  const [shown] = commentsInPlan(remade, remade.手順, "正常", ["正常"], comments);
  assert.equal(shown.場所.キー, "2番の変更");
});

test("並んでいない断片のコメントは出さないが、返事は残す。図へのコメントはいつも出す", (t) => {
  const file = fileIn(t);
  rejectStep(file, first, "");
  addComment(file, { 画面: "計画", 項目: "正常", キー: "A→B", 文: "変更1" }, "図");
  const keysShown = () => commentsInPlan(view, [second], "正常", ["正常"], readComments(file)).map((comment) => comment.場所.キー);
  assert.deepEqual(keysShown(), ["A→B"]);
  replyAsAi(file);
  assert.deepEqual(keysShown(), [KEYS[0], "A→B"]);
});

test("採用した文は、全部の行が残っているときだけ付いていく", () => {
  const before = ["a", "b", "c", "d"];
  assert.deepEqual(new LineMap(before, ["x", "a", "b", "c", "d"]).wholeNow(2, 3), [3, 4]);
  assert.equal(new LineMap(before, ["a", "b", "変えた", "d"]).wholeNow(2, 3), undefined);
  const twice = new LineMap(["始め", "x", "文", "終わり"], ["始め", "x", "文", "y", "文", "終わり"]);
  assert.deepEqual(twice.wholeNow(2, 3), [2, 3]);
});
