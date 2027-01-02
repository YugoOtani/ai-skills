import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { remarksOf, within } from "../src/domain/code/codeRemarks";
import { readCommitted } from "../src/domain/code/committedFile";
import { findBlock, LineMap } from "../src/domain/code/lineMap";
import { codePlaceOf, KeptNote, notesOn, readNotes, removeNote } from "../src/domain/comments/keptNoteFile";
import { git } from "./sampleRepository";

const note = (場所: string, 文 = "文"): KeptNote => ({ 場所, 文, 問い: "どういうこと？", 答え: "答え" });
const lines = (text: string): string[] => text.split(" ");

test("行がずれたら付いていき、書き換えた行は、同じ文がほかにあっても付いていかない", () => {
  const before = lines("a } b } c");
  const shifted = new LineMap(before, lines("x y a } b } c"));
  assert.deepEqual([1, 2, 3, 4, 5].map((line) => shifted.lineNow(line)), [3, 4, 5, 6, 7]);
  const changed = new LineMap(before, lines("a CHANGED b } c"));
  assert.deepEqual([1, 2, 3, 4, 5].map((line) => changed.lineNow(line)), [1, undefined, 3, 4, 5]);
});

test("移した行は、1つだけの文なら付いていく。字下げの違いは見ない", () => {
  assert.equal(new LineMap(lines("a b c d"), lines("b c d a")).lineNow(1), 4);
  assert.equal(new LineMap(["if x:", "  go()"], ["go()"]).lineNow(2), 1);
});

test("範囲は、残っている行から決める。途中の行が変わっても続きとみなす", () => {
  const map = new LineMap(lines("a b c d e"), lines("z a b X d e"));
  assert.deepEqual(map.rangeNow(2, 4), [3, 5]);
  assert.equal(map.rangeNow(3, 3), undefined);
});

test("突き合わせた行は、いつも同じ文で、消えていない文は全部残る", () => {
  const letters = "abcd";
  const randomLines = (seed: number) => Array.from({ length: 30 }, (_, index) => letters[(seed * (index + 3) * 7919 + index * index) % 11 % letters.length]);
  for (let seed = 1; seed < 200; seed++) {
    const [before, now] = [randomLines(seed), [...randomLines(seed).slice(5), ...randomLines(seed + 1).slice(0, 7)]];
    const map = new LineMap(before, now);
    const found = before.map((_, index) => map.lineNow(index + 1));
    assert.ok(found.every((line, index) => line === undefined || now[line - 1] === before[index]));
    assert.ok(found.filter((line) => line !== undefined).length >= 25);
  }
});

test("大きく書き直したファイルでも、すぐ終わる", () => {
  const many = (name: string) => Array.from({ length: 5000 }, (_, index) => `${name}${index}`);
  const startedAt = Date.now();
  assert.equal(new LineMap([...many("a"), "only"], ["only", ...many("b")]).lineNow(5001), 1);
  assert.ok(Date.now() - startedAt < 3000);
});

test("残した質問は文で探し、どれか決められなければ出さない", () => {
  assert.equal(findBlock(lines("a b a"), "a", 3), 3);
  assert.equal(findBlock(lines("a b a"), "a", 2), undefined);
  assert.equal(findBlock(["x", "  a", "  b"], "a\nb", 9), 2);
  assert.equal(findBlock(["", "x"], "", 1), undefined);
});

test("残した質問を、画面の場所とコードの場所に分ける", () => {
  const notes = [note("仕様 Q4"), note("f の仕様 Q5"), note("計画「A」の 2番の変更"), note("用語集"), note("仕様書.md:3")];
  assert.deepEqual(notesOn("仕様", "f", notes).map(({ key }) => key), ["Q4", "Q5"]);
  assert.deepEqual(notesOn("計画「A」の", "f", notes).map(({ key }) => key), ["2番の変更"]);
  assert.deepEqual(notesOn("用語集", "リポジトリの解説", notes).map(({ key }) => key), [""]);
  assert.deepEqual(codePlaceOf(note("src/a.py:14-16"), "f"), { file: "src/a.py", start: 14, end: 16, isPlan: false });
  assert.deepEqual(codePlaceOf(note("f の計画の src/a.py:14"), "f"), { file: "src/a.py", start: 14, end: 14, isPlan: true });
  assert.equal(codePlaceOf(note("仕様 Q4"), "f"), undefined);
});

test("読めないものは飛ばし、消すときは残す", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "notes.json");
  assert.deepEqual(readNotes(file), []);
  fs.writeFileSync(file, JSON.stringify([note("仕様 Q1"), { 場所: "仕様 Q2" }, note("仕様 Q3")]));
  assert.deepEqual(readNotes(file), [note("仕様 Q1"), note("仕様 Q3")]);
  removeNote(file, note("仕様 Q1"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), [{ 場所: "仕様 Q2" }, note("仕様 Q3")]);
  fs.writeFileSync(file, "[");
  assert.deepEqual(readNotes(file), []);
});

test("例はwhatの行に、whyはそれぞれの行に付き、根拠を持つ", () => {
  const blocks = [{ 行: 1, what: "残高を読む", 例: "残高が `10` になる" }, { 行: 3, what: "残高を減らす", 例: "残高が `7` になる" }];
  const reasons = [{ 行: 2, なぜ: "理由", もと: ["Q1"] }, { 行: 3, なぜ: "別の理由", もと: ["推測"] }];
  const tasks = { 既存の処理: [], 関連する処理: [{ 見出し: "残高", 場所: "a.py:1-9", まとまり: blocks, why: reasons }], 壊しやすいところ: [] };
  const remarks = remarksOf(tasks);
  assert.deepEqual(remarks.map(({ kind, line }) => `${kind}${line}`), ["what1", "例1", "what3", "例3", "why2", "why3"]);
  assert.deepEqual(remarks.slice(-2).map(({ sources }) => sources), [["Q1"], ["推測"]]);
  assert.deepEqual(remarks.at(-1)!.origin!.paths, [["関連する処理", { index: 0, by: "見出し", value: "残高" }, "why", { index: 1, by: "行", value: 3 }, "なぜ"]]);
});

test("同じ説明は1回だけ。違う説明は全部残す", () => {
  const what = { 行: 1, what: "[[残高|今の値]]を読む", 例: "例" };
  const arrow = (なぜ: string) => ({ 場所: "a.py:1-9", まとまり: [what], why: [{ 行: 1, なぜ, もと: ["推測"] }] });
  const tasks = {
    既存の処理: [{ 手順: [arrow("理由1"), arrow("理由2")] }],
    関連する処理: [{ 場所: "b.py:2-3" }],
    壊しやすいところ: [{ すると: "消す", 起きること: "落ちる", 場所: "a.py:1-2" }],
  };
  assert.deepEqual(remarksOf(tasks).map(({ kind, line, text }) => `${kind}${line}${text}`), ["注意1消す → 落ちる", "what1残高を読む", "例1例", "why1理由1", "why1理由2"]);
  assert.deepEqual(remarksOf(undefined), []);
  const kindsIn = (file: string, start: number, end: number) => within([{ file, start, end }], remarksOf(tasks)).map(({ kind }) => kind);
  assert.deepEqual(kindsIn("a.py", 1, 3), ["注意", "what", "例", "why", "why"]);
  assert.deepEqual(kindsIn("a.py", 2, 3), ["注意"]);
  assert.deepEqual(kindsIn("b.py", 1, 3), ["注意"]);
});

test("リポジトリがGitの一番上より下のフォルダでも、コミットの時点のファイルを読む", async (t) => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const work = path.join(top, "packages/a");
  fs.mkdirSync(path.join(work, "src"), { recursive: true });
  fs.writeFileSync(path.join(work, "src/a.py"), "x = 1\n");
  git(top, "init", "-q");
  git(top, "add", "-A");
  git(top, "commit", "-qm", "始め");
  fs.writeFileSync(path.join(work, "src/a.py"), "x = 2\n");
  assert.equal(await readCommitted({ work, revision: "HEAD", file: "src/a.py" }), "x = 1\n");
  assert.equal(await readCommitted({ work, revision: "HEAD", file: "src/ない.py" }), "");
});
