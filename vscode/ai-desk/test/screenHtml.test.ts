import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { ONBOARDING_PAGES, SCREENS } from "../src/domain/artifacts/screenCatalog";
import { remarksOf } from "../src/domain/code/codeRemarks";
import { saveChoice } from "../src/domain/editing/testChoice";
import { findSpot, itemAt, TextPath } from "../src/domain/editing/textPath";
import { PlanReader } from "../src/domain/plan/planReader";
import { readJson } from "../src/domain/shared/jsonFile";
import { flowHtml, fragileHtml, knowledgeHtml, specHtml, testsHtml } from "../src/html/documentHtml";
import { planHtml } from "../src/html/planHtml";
import { REPOSITORY_PAGES } from "../src/html/repositoryHtml";
import { termsOf, TextWriter } from "../src/html/textWriter";

const SKILLS = path.resolve(__dirname, "../../../../plugins/my-skills/skills");
const example = (file: string) => readJson(path.join(SKILLS, file));
const onboarding = { 用語集: { ドメインの用語: [["注文", "買う約束"], ["注文番号", "注文を見分ける数"]], コードに出る名前: [["`cancel`", "取り消す処理"]] } };
const writerOf = (before?: unknown) => new TextWriter(termsOf(onboarding), before);
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

test("文は無害にし、用語は長いものを優先して最初の1回だけ印を付ける", () => {
  const html = writerOf().inline("<b>注文番号と注文と注文</b> `cancel` `x<y`");
  assert.ok(!html.includes("<b>"));
  assert.equal(count(html, /class="term"/g), 3);
  assert.match(html, /data-tip="注文を見分ける数">注文番号</);
  assert.match(html, /data-tip="取り消す処理"><code>cancel</);
  assert.match(html, /<code>x&lt;y</);
});

test("[[語]] は用語集の意味、[[語|説明]] はその場の説明を出す", () => {
  assert.match(writerOf().inline("[[注文]]"), /data-tip="買う約束">注文</);
  assert.match(writerOf().inline("[[在庫|残りの数]]"), /data-tip="残りの数">在庫</);
});

test("変わった文だけに縦線が付き、初めて見る画面には付かない", () => {
  const spec = { 機能: "見本", 仕様: [{ 番号: "Q1", 問い: "同じ", 答え: "新しい答え" }] };
  assert.equal(count(specHtml(spec, writerOf([{ 問い: "同じ", 答え: "前の答え" }])), /changed/g), 1);
  assert.equal(count(specHtml(spec, writerOf()), /changed/g), 0);
});

test("仕様には理由と捨てた案を出さず、答えのない問いは未決と出す", () => {
  const question = { 番号: "Q1", 問い: "問い", 答え: "答え", 理由: "隠す理由", 捨てた案: [["隠す案", "隠す説明"]] };
  const html = specHtml({ 機能: "見本", 仕様: [question, { 番号: "Q2", 問い: "まだ" }] }, writerOf());
  assert.ok(!html.includes("隠す"));
  assert.equal(count(html, /未決/g), 1);
});

test("付属の見本の画面が、全部組み立てられる", () => {
  const [spec, tasks] = [example("taskify/examples/spec.json"), example("taskify/examples/tasks.json")];
  const pages = example("onboarding/examples/placeholder.json");
  assert.deepEqual(Object.keys(REPOSITORY_PAGES), ONBOARDING_PAGES);
  const htmls = [
    specHtml(spec, writerOf()),
    testsHtml(spec, writerOf()),
    knowledgeHtml(tasks.前提知識, writerOf()),
    fragileHtml(tasks.壊しやすいところ, writerOf()),
    ...tasks.既存の処理.map((scene: any) => flowHtml(scene, 0, [], writerOf())),
    ...ONBOARDING_PAGES.map((page) => REPOSITORY_PAGES[page](pages, writerOf())),
    REPOSITORY_PAGES.UML({ ...pages, UML: example("onboarding/examples/other-uml.json").UMLの例 }, writerOf()),
  ];
  htmls.forEach((html) => assert.ok(html.length > 0 && !/undefined|NaN|Infinity|\[object/.test(html), html.slice(0, 300)));
});

test("計画の場面は、選んだ矢印に関わる断片だけを並べる", () => {
  const step = (番号: number) => ({ 番号, まとまり: "場面1", 変更内容: `変更${番号}`, 印: `k${番号}`, コミット: "", 仕様: [], 前提: [], 文: [], ファイル: [{ ファイル: "a", 行: [] }] });
  const call = (...関係する手順: number[]) => ({ から: "A", へ: "B", すること: "頼む", ファイル: "a", 先頭: "", 開始: 1, コード: [], 関係する手順 });
  const view = { 機能: "", 作業場所: "", リポジトリ: "", 手順: [step(1), step(2)], 型: [], 場面: [{ 場面: "場面1", 登場: ["A", "B"], 手順: [call(1), call(2), call()] }], 仕様: {}, 図の問題: [], 採用: [] };
  const reader = new PlanReader(view);
  reader.selectPlace(1);
  const html = planHtml(view, reader, writerOf(), () => "未決");
  assert.ok(html.includes("変更2") && !html.includes("変更1"));
  assert.match(html, /<p class="scene">場面1</);
  reader.selectPlace(2);
  assert.match(planHtml(view, reader, writerOf(), () => "未決"), /計画では変わりません/);
});

test("計画の画面は、型のコードを出さず、どの断片にも採否の印を付ける", () => {
  const step = (番号: number) => ({ 番号, まとまり: "型", 変更内容: `変更${番号}`, 印: `k${番号}`, コミット: "", 仕様: [], 前提: [], 文: [], ファイル: [{ ファイル: "a", 行: [] }] });
  const type = { 名前: "Point", 説明: "点数", ファイル: "a", 先頭: "", 開始: 1, コード: ["class Point"], 関係する手順: [1, 2, 3] };
  const view = { 機能: "", 作業場所: "", リポジトリ: "", 手順: [step(1), step(2), step(3)], 型: [type], 場面: [], 仕様: {}, 図の問題: [], 採用: [] };
  const reader = new PlanReader(view);
  reader.selectTab("型");
  const html = planHtml(view, reader, writerOf(), ({ 番号 }) => (["未決", "採用", "不採用"] as const)[番号 - 1]);
  assert.ok(html.includes("点数") && !html.includes("class Point") && !html.includes('class="scene"'));
  assert.deepEqual([...html.matchAll(/aria-label="([^"]*)"/g)].map(([, label]) => label), ["未決", "採用", "不採用"]);
});

const ENTITIES: Record<string, string> = { "&quot;": '"', "&lt;": "<", "&gt;": ">", "&amp;": "&" };
const unescape = (text: string) => text.replace(/&(quot|lt|gt|amp);/g, (entity) => ENTITIES[entity]);
const editsIn = (html: string) => [...html.matchAll(/data-edit="([^"]*)" data-raw="([^"]*)"/g)].map(([, path, raw]) => ({ path: JSON.parse(unescape(path)) as TextPath, raw: unescape(raw) }));

test("書き換えられる文の道順は、どれもJSONの同じ文を指す", () => {
  const [spec, tasks, pages] = [example("taskify/examples/spec.json"), example("taskify/examples/tasks.json"), example("onboarding/examples/placeholder.json")];
  const flows = tasks.既存の処理.map((scene: any, index: number) => flowHtml(scene, 0, ["既存の処理", itemAt(index, scene, "場面")], writerOf()));
  const htmls: [any, string[]][] = [
    [spec, [specHtml(spec, writerOf()), testsHtml(spec, writerOf())]],
    [tasks, [knowledgeHtml(tasks.前提知識, writerOf()), fragileHtml(tasks.壊しやすいところ, writerOf()), ...flows]],
    [pages, ONBOARDING_PAGES.map((page) => REPOSITORY_PAGES[page](pages, writerOf()))],
  ];
  const wrong = htmls.flatMap(([data, screens]) => screens.flatMap((html) => {
    const edits = editsIn(html);
    assert.ok(edits.length > 0, html.slice(0, 200));
    return edits.filter(({ path, raw }) => !isAt(data, path, raw));
  }));
  assert.deepEqual(wrong, []);
  const origins = remarksOf(tasks).flatMap(({ origin }) => origin?.paths.map((path) => ({ path, raw: origin.raw })) ?? []);
  assert.ok(origins.length > 0 && origins.every(({ path, raw }) => isAt(tasks, path, raw)));
});

function isAt(data: unknown, path: TextPath, raw: string): boolean {
  const spot = findSpot(data, path, raw);
  return spot !== undefined && spot.isExpected && spot.holder[spot.key] === raw;
}

test("理由だけが変わっても、仕様は未読にならない", () => {
  const { contentOf } = SCREENS.find((screen) => screen.name === "仕様")!;
  const spec = (理由: string) => ({ 仕様: [{ 番号: "Q1", 問い: "問い", 答え: "答え", 理由 }] });
  assert.deepEqual(contentOf(spec("前")), contentOf(spec("後")));
});

test("選んだ案を書き、観点か案がなければ書かない", (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "spec.json");
  fs.copyFileSync(path.join(SKILLS, "spec-qa/examples/spec.json"), file);
  const target = readJson(file).テスト観点.find((x: any) => x.選択肢);
  assert.equal(saveChoice(file, "ない観点", target.選択肢[0][0]), false);
  assert.equal(saveChoice(file, target.観点, "ない案"), false);
  assert.equal(saveChoice(file, target.観点, target.選択肢[1][0]), true);
  assert.equal(readJson(file).テスト観点.find((x: any) => x.選択肢).選んだ案, target.選択肢[1][0]);
});
