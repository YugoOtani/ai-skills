import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { Source } from "../src/domain/artifacts/artifactStore";
import { codePlace } from "../src/domain/code/codePlace";
import { missingPrerequisites } from "../src/domain/requests/prerequisites";
import { requestTarget } from "../src/domain/requests/requestFile";
import { askText, commentText, createText, fixText, quote, remakeText } from "../src/domain/requests/terminalText";

const ready = (data?: unknown): Source => ({ exists: true, data, problems: [] });
const missing: Source = { exists: false, problems: [] };
const decided = ready({ 仕様: [{ 番号: "Q1", 答え: "a" }], テスト観点: [] });

test("入れる文は、いつも1行で、制御文字を含まない", () => {
  assert.equal(createText("/", "taskify", "ポイントの\n取り消し"), "/taskify ポイントの 取り消し");
  assert.equal(createText("$", "onboarding"), "$onboarding");
  assert.equal(quote("a\r\nb\tc\u001b[A\u0003"), "「a b c [A」");
  assert.equal(quote("あ".repeat(41)), `「${"あ".repeat(40)}…」`);
  assert.equal(fixText("/", "x の仕様"), "/revise x の仕様の検査エラーを直して");
});

test("コメントを頼む文は、名前が2つあっても1つにまとめる", () => {
  assert.equal(commentText("/", ["x"]), "/revise x のコメントに対応して");
  assert.equal(commentText("/", ["x", "リポジトリの解説"]), "/revise x と リポジトリの解説 のコメントに対応して");
});

test("作り直す文は、テスト観点なら画面の名前も入れる", () => {
  assert.equal(remakeText("/", "taskify", "x", "既存の処理"), "/taskify x を今の仕様に合わせて作り直して");
  assert.equal(remakeText("/", "spec-qa", "x", "テスト観点"), "/spec-qa x のテスト観点を今の仕様に合わせて作り直して");
});

test("コードの場所は、1行なら行番号を1つにする。自分で書くときは、続けて書ける", () => {
  assert.equal(askText(codePlace("src/a.py", 14, 16), "なぜそうする？"), "src/a.py:14-16 なぜそうする？");
  assert.equal(askText("x の仕様 Q4「文」", "どういうこと？"), "x の仕様 Q4「文」どういうこと？");
  assert.equal(askText(codePlace("src/a.py", 14, 14), ""), "src/a.py:14 ");
});

test("先に要るものは、スキルごとに違う", () => {
  const labels = (...args: Parameters<typeof missingPrerequisites>) => missingPrerequisites(...args).map((lack) => lack.label);
  assert.deepEqual(labels("onboarding", missing, missing), []);
  assert.deepEqual(labels("plan-impl", missing, missing), []);
  assert.deepEqual(labels("spec-qa", missing, missing), ["リポジトリの解説"]);
  assert.deepEqual(labels("taskify", missing, missing), ["リポジトリの解説", "仕様"]);
  assert.deepEqual(labels("taskify", ready(), decided), []);
  assert.deepEqual(labels("taskify", ready(), ready({ 仕様: [{ 番号: "Q3" }], テスト観点: [] })), ["仕様の未決を決める: Q3"]);
  assert.deepEqual(labels("taskify", ready(), { ...decided, problems: ["壊れた"] }), ["仕様の問題を直す"]);
});

test("案を選んでいないテスト観点が残っていれば、taskify の先に要るものに出て、テスト観点の画面へ移る", () => {
  const choices = { 選択肢: [["案1", "説明"], ["案2", "説明"]] };
  const viewpoints = [{ 観点: "決まっている" }, { 観点: "未選択", ...choices }, { 観点: "選んだ", ...choices, 選んだ案: "案1" }, { 観点: "これも未選択", ...choices }];
  const lacksOf = (skill: Parameters<typeof missingPrerequisites>[0], 仕様: object[], テスト観点: object[]) => missingPrerequisites(skill, ready(), ready({ 仕様, テスト観点 }));
  const answered = [{ 番号: "Q1", 答え: "a" }];
  const unchosen = { label: "テスト観点の案を選ぶ: 2番、4番", go: "テスト観点" };
  assert.deepEqual(lacksOf("taskify", answered, viewpoints), [unchosen]);
  assert.deepEqual(lacksOf("taskify", [{ 番号: "Q3" }], viewpoints), [{ label: "仕様の未決を決める: Q3", go: "仕様" }, unchosen]);
  assert.deepEqual(lacksOf("taskify", answered, [viewpoints[0], viewpoints[2]]), []);
  assert.deepEqual([...lacksOf("plan-impl", answered, viewpoints), ...lacksOf("spec-qa", answered, viewpoints)], []);
});

test("依頼文は、複数行のときだけファイルに置く", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const now = new Date(2027, 0, 2, 3, 4, 5);
  assert.equal(requestTarget(root, " 1行の依頼\n", now), "1行の依頼");
  assert.equal(fs.existsSync(path.join(root, ".ai")), false);
  assert.equal(requestTarget(root, "1行目\n2行目", now), ".ai/ui/requests/20270102-030405.md の依頼");
  assert.equal(fs.readFileSync(path.join(root, ".ai/ui/requests/20270102-030405.md"), "utf8"), "1行目\n2行目\n");
});
