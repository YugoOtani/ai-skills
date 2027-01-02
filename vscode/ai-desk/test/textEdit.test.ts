import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, TestContext } from "node:test";
import { ArtifactStore } from "../src/domain/artifacts/artifactStore";
import { Children, SCREENS } from "../src/domain/artifacts/screenCatalog";
import { rowsOf } from "../src/domain/artifacts/screenStatus";
import { EditTarget, saveEdit } from "../src/domain/editing/textEdit";
import { applyChange, itemAt, TextPath } from "../src/domain/editing/textPath";
import { readJson, writeJson } from "../src/domain/shared/jsonFile";

const SKILLS = path.resolve(__dirname, "../../../../plugins/my-skills/skills");
const EXAMPLES = path.join(SKILLS, "taskify/examples");
const FEATURE = "見本";

async function sample(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(EXAMPLES, "repo"), root, { recursive: true });
  const store = new ArtifactStore(root, { python: "python3", skills: SKILLS });
  const files: [string, string][] = [["onboarding", store.files.onboardingFile], ["spec", store.files.specFile(FEATURE)], ["tasks", store.files.tasksFile(FEATURE)]];
  files.forEach(([name, file]) => writeJson(file, readJson(path.join(EXAMPLES, `${name}.json`))));
  await store.loadAll();
  return { store, spec: readJson(store.files.specFile(FEATURE)), tasks: readJson(store.files.tasksFile(FEATURE)) };
}

const onSpec: EditTarget = { source: "仕様", feature: FEATURE, screen: "仕様" };
const onTests: EditTarget = { ...onSpec, screen: "テスト観点" };
const answerPath = (spec: any, index: number): TextPath => ["仕様", itemAt(index, spec.仕様[index], "番号"), "答え"];

test("項目が増えてずれても同じ文を書き換え、目印が同じで文が違えば知らせる", () => {
  const data = () => ({ 仕様: [{ 番号: "Q0", 答え: "足した" }, { 番号: "Q1", 答え: "はい" }, { 番号: "Q2", 答え: "はい" }] });
  const path: TextPath = ["仕様", { index: 0, by: "番号", value: "Q1" }, "答え"];
  const moved = data();
  assert.equal(applyChange(moved, { paths: [path], before: "はい", after: "いいえ" }).kind, "できた");
  assert.deepEqual(moved.仕様.map((question) => question.答え), ["足した", "いいえ", "はい"]);
  const rewritten = data();
  rewritten.仕様[1].答え = "AIの答え";
  assert.deepEqual(applyChange(rewritten, { paths: [path], before: "はい", after: "いいえ" }), { kind: "違う", current: "AIの答え" });
  assert.equal(rewritten.仕様[1].答え, "AIの答え");
});

test("目印ごとなくなった文は、ほかの文を書き換えずに知らせる", () => {
  const path: TextPath = ["前提知識", { index: 0, by: "問い", value: "消えた問い" }, "答え"];
  const data = { 前提知識: [{ 問い: "別の問い", 答え: "別の答え" }] };
  assert.deepEqual(applyChange(data, { paths: [path], before: "前の答え", after: "x" }), { kind: "ない" });
  assert.deepEqual(applyChange(data, { paths: [path], before: "別の答え", after: "x" }), { kind: "できた" }, "問いだけが変わったときは、付いていく");
});

test("答えを直すと、JSONとHTMLが変わり、控えは変わらず、自分で直した画面は未読にならない", async (t) => {
  const { store, spec } = await sample(t);
  const basedOn = store.files.inAi("ui/based-on", `${FEATURE}.json`);
  writeJson(basedOn, { テスト観点: { Q1: spec.仕様[0].答え } });
  const contentOf = (data: any) => SCREENS[0].contentOf(data);
  store.record.markSeen(FEATURE, "仕様", contentOf(spec));
  writeJson(store.files.commentsFile(FEATURE), [{ 番号: 1, 場所: { 画面: "仕様", キー: "Q1", 文: spec.仕様[0].答え }, やりとり: [{ だれ: "本人", 文: "直して" }], 状態: "未対応" }]);
  const outcome = await saveEdit(store, onSpec, { paths: [answerPath(spec, 0)], before: spec.仕様[0].答え, after: " 自分で決めた答え\n" });
  assert.deepEqual(outcome, { kind: "保存した" });
  assert.equal(readJson(store.files.specFile(FEATURE)).仕様[0].答え, "自分で決めた答え");
  assert.match(fs.readFileSync(store.files.specFile(FEATURE).replace(".json", ".html"), "utf8"), /自分で決めた答え/);
  assert.equal(store.commentsOf(FEATURE)[0].場所.文, "自分で決めた答え");
  await store.load(FEATURE);
  const rows = rowsOf(store.feature(FEATURE)!, store.record.read());
  assert.deepEqual([rows[0].status.unread, rows[1].status.old], [false, true]);
});

test("テスト観点を直すと、受け持つタスクの文も変わる", async (t) => {
  const { store, spec } = await sample(t);
  const before = spec.テスト観点[0].観点;
  const outcome = await saveEdit(store, onTests, { paths: [["テスト観点", itemAt(0, spec.テスト観点[0]), "観点"]], before, after: "別の言い方の観点" });
  assert.deepEqual(outcome, { kind: "保存した" });
  const viewpoints = readJson(store.files.tasksFile(FEATURE)).タスク.flatMap((task: any) => task.テスト観点);
  assert.ok(viewpoints.includes("別の言い方の観点") && !viewpoints.includes(before));
  await store.load(FEATURE);
  assert.deepEqual(store.feature(FEATURE)!.sources.タスク.problems, []);
});

test("選んだ案の名前を直すと、選んだ案も同じ名前になる", async (t) => {
  const { store, spec } = await sample(t);
  const index = spec.テスト観点.findIndex((viewpoint: any) => viewpoint.選んだ案);
  const viewpoint = spec.テスト観点[index];
  const order = viewpoint.選択肢.findIndex(([name]: [string]) => name === viewpoint.選んだ案);
  const paths: TextPath[] = [["テスト観点", itemAt(index, viewpoint, "観点"), "選択肢", itemAt(order, viewpoint.選択肢[order], 1), 0]];
  assert.deepEqual(await saveEdit(store, onTests, { paths, before: viewpoint.選んだ案, after: "新しい案" }), { kind: "保存した" });
  const saved = readJson(store.files.specFile(FEATURE)).テスト観点[index];
  assert.deepEqual([saved.選んだ案, saved.選択肢[order][0]], ["新しい案", "新しい案"]);
});

test("検査に通らないときと、ほかで変わっていたときは、ファイルを変えない", async (t) => {
  const { store, spec, tasks } = await sample(t);
  const text = () => [store.files.specFile(FEATURE), store.files.tasksFile(FEATURE)].map((file) => fs.readFileSync(file, "utf8"));
  const before = text();
  const knowledge: TextPath = ["前提知識", itemAt(0, tasks.前提知識[0], "問い"), "答え"];
  const refused = await saveEdit(store, { source: "タスク", feature: FEATURE, screen: "前提知識" }, { paths: [knowledge], before: tasks.前提知識[0].答え, after: "[[用語集にない語]] を使う" });
  assert.equal(refused.kind, "断った");
  assert.match((refused as { reason: string }).reason, /用語集にない語/);
  assert.equal((await saveEdit(store, onSpec, { paths: [answerPath(spec, 0)], before: "画面に出ていた答え", after: "自分の答え" })).kind, "違う");
  assert.equal((await saveEdit(store, onSpec, { paths: [answerPath(spec, 0)], before: spec.仕様[0].答え, after: " " })).kind, "断った");
  assert.deepEqual(text(), before);
});

test("未決の問いが残っていても、ほかの答えは直せる", async (t) => {
  const { store, spec } = await sample(t);
  const undecided = { ...spec, 仕様: [...spec.仕様, { 番号: "Q99", 問い: "まだ決めていないこと", 決め方: "未決", 選択肢: [["案1", "説明1"], ["案2", "説明2"]] }] };
  writeJson(store.files.specFile(FEATURE), undecided);
  assert.deepEqual(await saveEdit(store, onSpec, { paths: [answerPath(spec, 0)], before: spec.仕様[0].答え, after: "途中で直した" }), { kind: "保存した" });
  assert.equal(readJson(store.files.specFile(FEATURE)).仕様[0].答え, "途中で直した");
});

test("まだ見ていない場面は、図の文を直しても未読のまま", async (t) => {
  const { store, tasks } = await sample(t);
  const screen = SCREENS.find((candidate) => candidate.name === "既存の処理")!;
  const scene = tasks.既存の処理[0];
  const path: TextPath = ["既存の処理", itemAt(0, scene, "場面"), "手順", itemAt(0, scene.手順[0], "場所"), "すること"];
  const save = (before: string, after: string) => saveEdit(store, { source: "タスク", feature: FEATURE, screen: "既存の処理" }, { paths: [path], before, after });
  const isUnread = () => rowsOf(store.feature(FEATURE)!, store.record.read()).find((row) => row.screen.name === "既存の処理")!.children[0].status.unread;
  assert.deepEqual(await save(scene.手順[0].すること, "言い換え"), { kind: "保存した" });
  await store.load(FEATURE);
  assert.equal(isUnread(), true);
  store.record.markChildSeen(FEATURE, "既存の処理", scene.場面, screen.contentOf(store.feature(FEATURE)!.sources.タスク.data) as Children);
  assert.deepEqual(await save("言い換え", "もう一度"), { kind: "保存した" });
  await store.load(FEATURE);
  assert.equal(isUnread(), false);
});
