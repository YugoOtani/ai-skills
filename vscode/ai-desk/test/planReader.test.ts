import * as assert from "node:assert/strict";
import { test } from "node:test";
import { PlanReader, REST } from "../src/domain/plan/planReader";
import { Call, PlanView, Scene, Step } from "../src/domain/plan/planView";

const step = (番号: number, まとまり: string): Step => ({
  番号, まとまり, 変更内容: `変更${番号}`, 印: `k${番号}`, コミット: "", 仕様: [], 前提: [], 文: [], ファイル: [{ ファイル: `f${番号}`, 行: [] }],
});
const call = (...関係する手順: number[]): Call => ({ から: "A", へ: "B", すること: "", ファイル: "", 先頭: "", 開始: 1, コード: [], 関係する手順 });
const scene = (場面: string, ...手順: Call[]): Scene => ({ 場面, 登場: ["A", "B"], 手順 });
const viewOf = (手順: Step[], 場面: Scene[]): PlanView => ({ 機能: "", 作業場所: "", リポジトリ: "", 手順, 型: [], 場面, 仕様: {}, 図の問題: [], 採用: [] });
const sample = () => viewOf([step(1, "正常"), step(2, "正常"), step(3, "失敗"), step(4, REST)], [scene("正常", call(1), call(), call(1, 2)), scene("失敗", call(3))]);

test("読む順に進むと、タブと場所がついてくる", () => {
  const reader = new PlanReader(sample());
  const visited = [[reader.tab, reader.placeIndex]];
  while (reader.move(1)) visited.push([reader.tab, reader.placeIndex]);
  assert.deepEqual(visited, [["正常", 0], ["正常", 2], ["失敗", 0], [REST, 0]]);
  assert.equal(reader.step.番号, 4);
});

test("変わらない場所を選んでも、読んでいた断片は変わらない", () => {
  const reader = new PlanReader(sample());
  assert.equal(reader.selectPlace(1), false);
  assert.deepEqual(reader.listed, []);
  assert.equal(reader.step.番号, 1);
  reader.move(1);
  assert.equal(reader.placeIndex, 2);
});

test("計画が新しくなっても、同じ変更内容の断片を続けて読む", () => {
  const reader = new PlanReader(sample());
  reader.move(1);
  reader.replaceView(viewOf([step(1, REST), { ...step(2, REST), 番号: 2, 印: "new" }], []));
  assert.equal(reader.step.印, "new");
  assert.equal(reader.tab, REST);
});

test("複数のファイルを変える断片は、選んだ場所のファイルから見せる", () => {
  const both = { ...step(1, "正常"), ファイル: ["README.md", "a.py"].map((ファイル) => ({ ファイル, 行: [] })) };
  const reader = new PlanReader(viewOf([both], [scene("正常", { ...call(1), ファイル: "a.py" })]));
  assert.equal(reader.file, "a.py");
});

test("図がなければ、断片を順に並べる", () => {
  const reader = new PlanReader(viewOf([step(1, REST), step(2, REST)], []));
  assert.deepEqual(reader.tabs, [REST]);
  assert.equal(reader.listed.length, 2);
});

test("採用しただけなら、読んでいる場所とファイルは動かない", () => {
  const both = { ...step(1, "正常"), ファイル: ["a.py", "b.py"].map((ファイル) => ({ ファイル, 行: [] })) };
  const view = viewOf([both], [scene("正常", call(1), call())]);
  const reader = new PlanReader(view);
  reader.file = "b.py";
  reader.replaceView({ ...structuredClone(view), 採用: ["k1"] });
  assert.equal(reader.file, "b.py");
  reader.selectPlace(1);
  reader.replaceView(structuredClone(view));
  assert.equal(reader.placeIndex, 1);
});
