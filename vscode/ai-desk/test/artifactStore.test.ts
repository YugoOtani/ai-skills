import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, TestContext } from "node:test";
import { ArtifactStore } from "../src/domain/artifacts/artifactStore";
import { excludeAiFolder } from "../src/domain/artifacts/gitExclude";
import { hasUnread, pageRows, rowsOf, ScreenRow } from "../src/domain/artifacts/screenStatus";
import { readJson, writeJson } from "../src/domain/shared/jsonFile";

const SKILLS = path.resolve(__dirname, "../../../../plugins/my-skills/skills");
const EXAMPLES = path.join(SKILLS, "taskify/examples");
const FEATURE = "見本";

/** 付属の見本を .ai/ に並べたリポジトリ */
function sample(t: TestContext): { store: ArtifactStore; ai: (...parts: string[]) => string } {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(EXAMPLES, "repo"), root, { recursive: true });
  const store = new ArtifactStore(root, { python: "python3", skills: SKILLS });
  const ai = (...parts: string[]) => store.files.inAi(...parts);
  writeJson(ai("docs/onboarding.json"), readJson(path.join(EXAMPLES, "onboarding.json")));
  writeJson(ai(`docs/specs/${FEATURE}.json`), readJson(path.join(EXAMPLES, "spec.json")));
  writeJson(ai(`docs/tasks/${FEATURE}.json`), readJson(path.join(EXAMPLES, "tasks.json")));
  return { store, ai };
}

function change(file: string, edit: (data: any) => void): void {
  const data = readJson(file);
  edit(data);
  writeJson(file, data);
}

const rows = (store: ArtifactStore): ScreenRow[] => rowsOf(store.feature(FEATURE)!, store.record.read());
const row = (store: ArtifactStore, name: string): ScreenRow => rows(store).find((candidate) => candidate.screen.name === name)!;

test("見本を読むと、計画だけが未作成で、ほかは未読になる", async (t) => {
  const { store } = sample(t);
  await store.loadAll(FEATURE);
  assert.deepEqual(rows(store).flatMap((x) => x.status.problems), []);
  assert.deepEqual(rows(store).filter((x) => x.status.missing).map((x) => x.screen.name), ["計画"]);
  assert.ok(rows(store).filter((x) => !x.status.missing).every((x) => x.status.unread));
});

test("タスクの画面は出さず、taskify のほかの画面は出す", async (t) => {
  const { store } = sample(t);
  await store.loadAll();
  assert.deepEqual(rows(store).map((x) => x.screen.name), ["仕様", "テスト観点", "前提知識", "既存の処理", "関連する処理", "壊しやすいところ", "計画"]);
});

test("見た項目だけ点が消え、中身が変わるとまた付く", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const scenes = row(store, "既存の処理").screen.contentOf(store.feature(FEATURE)!.sources.タスク.data) as any;
  const [first] = Object.keys(scenes);
  store.record.markChildSeen(FEATURE, "既存の処理", first, scenes);
  assert.deepEqual(row(store, "既存の処理").children.map((child) => child.status.unread), Object.keys(scenes).map((name) => name !== first));
  assert.equal(row(store, "既存の処理").status.unread, true);

  store.record.markSeen(FEATURE, "前提知識", readJson(ai(`docs/tasks/${FEATURE}.json`)).前提知識);
  assert.equal(row(store, "前提知識").status.unread, false);
  change(ai(`docs/tasks/${FEATURE}.json`), (data) => (data.前提知識[0].答え = "違う答え"));
  await store.load(FEATURE);
  assert.equal(row(store, "前提知識").status.unread, true);
});

test("控えと答えが違うと、使っているところだけ古くなる", async (t) => {
  const { store, ai } = sample(t);
  const spec = readJson(ai(`docs/specs/${FEATURE}.json`));
  const answers = Object.fromEntries(spec.仕様.map((question: any) => [question.番号, question.答え]));
  writeJson(ai(`ui/based-on/${FEATURE}.json`), { タスク: answers });
  await store.loadAll();
  assert.ok(rows(store).every((x) => !x.status.old));

  const tasks = readJson(ai(`docs/tasks/${FEATURE}.json`)).タスク;
  const changed = tasks[0].仕様[0];
  change(ai(`docs/specs/${FEATURE}.json`), (data) => (data.仕様.find((question: any) => question.番号 === changed).答え = "名前も区別する"));
  await store.load(FEATURE);
  assert.deepEqual(rows(store).filter((x) => x.status.old).map((x) => x.screen.name), ["既存の処理"]);
});

test("検査に通らなくなっても、前の内容が残る", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const children = row(store, "既存の処理").children.length;
  fs.writeFileSync(ai(`docs/tasks/${FEATURE}.json`), "{");
  await store.load(FEATURE);
  assert.equal(row(store, "既存の処理").status.problems.length, 1);
  assert.equal(row(store, "既存の処理").children.length, children);
  assert.deepEqual(row(store, "仕様").status.problems, []);
});

test("仕様が壊れても、taskify の画面には問題を付けない", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  fs.writeFileSync(ai(`docs/specs/${FEATURE}.json`), "{");
  await store.load(FEATURE);
  assert.equal(row(store, "仕様").status.problems.length, 1);
  assert.deepEqual(row(store, "既存の処理").status.problems, []);
});

test("スキルが見つからないときは、理由が問題として出る", async (t) => {
  const { store } = sample(t);
  const broken = new ArtifactStore(store.root, { python: "python3", skills: "/ない場所" });
  await broken.loadAll();
  assert.match(row(broken, "仕様").status.problems[0], /ない場所/);
});

test("名前は仕様の機能を出し、仕様がなければファイル名を出す", async (t) => {
  const { store, ai } = sample(t);
  writeJson(ai("docs/tasks/仕様なし.json"), {});
  await store.loadAll();
  assert.equal(store.titleOf(FEATURE), readJson(ai(`docs/specs/${FEATURE}.json`)).機能);
  assert.equal(store.titleOf("仕様なし"), "仕様なし");
});

test("計画は、番号が一番大きいものを同じ機能として扱う", (t) => {
  const { store, ai } = sample(t);
  for (const name of [FEATURE, `${FEATURE}-2`, `${FEATURE}-10`, "別の機能-3"]) writeJson(ai("plans", name, "plan.json"), {});
  assert.deepEqual([...store.names].sort(), ["別の機能", FEATURE].sort());
  assert.equal(store.files.newestPlan(FEATURE), ai("plans", `${FEATURE}-10`));
  writeJson(ai(`docs/specs/${FEATURE}-2.json`), {});
  assert.ok(store.names.includes(`${FEATURE}-2`));
});

test("変わったファイルから、読み直すものが決まる", (t) => {
  const { store, ai } = sample(t);
  const kindOf = (file: string) => store.files.changeOf(ai(file));
  assert.deepEqual(kindOf(`docs/specs/${FEATURE}.json`), { kind: "機能", name: FEATURE });
  assert.deepEqual(kindOf(`plans/${FEATURE}-2/plan.json`), { kind: "機能", name: FEATURE });
  assert.deepEqual(kindOf(`plans/${FEATURE}`), { kind: "機能", name: FEATURE });
  assert.deepEqual(kindOf("ui/state.json"), { kind: "記録" });
  assert.deepEqual(["docs/onboarding.json", "docs", "docs/specs", ""].map((file) => kindOf(file).kind), Array(4).fill("全部"));
  assert.deepEqual([`docs/specs/${FEATURE}.html`, "ui/state.json.tmp"].map((file) => kindOf(file).kind), Array(2).fill("関係ない"));
});

test("片付けと解説の記録は、ほかの記録を消さない", async (t) => {
  const { store } = sample(t);
  await store.loadAll();
  store.record.markSeen(FEATURE, "仕様", []);
  store.record.setArchived(FEATURE, true);
  store.record.setArchived("別", true);
  store.record.setArchived(FEATURE, false);
  store.record.markPageSeen("UML", { x: 1 });
  assert.deepEqual(store.record.read(), { 見た中身: { [FEATURE]: { 仕様: [] } }, 片付けた機能: ["別"], 見た解説: { UML: { x: 1 } }, 見た返事: {} });
  assert.equal(pageRows(store.onboarding, store.record.read(), [], undefined).length, 6);
  assert.equal(hasUnread(store.feature(FEATURE)!, store.record.read()), true);
});

test(".ai/ を1回だけ除外に足し、すでに無視されていれば足さない", async (t) => {
  const { store } = sample(t);
  await excludeAiFolder(store.root); // Gitのリポジトリでなければ何もしない
  execFileSync("git", ["init", "-q"], { cwd: store.root });
  await excludeAiFolder(store.root);
  await excludeAiFolder(store.root);
  const lines = fs.readFileSync(path.join(store.root, ".git/info/exclude"), "utf8").split("\n");
  assert.equal(lines.filter((line) => line === ".ai/").length, 1);
});

test("見た中身が同じなら、記録を書き直さない", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const scenes = Object.fromEntries(store.feature(FEATURE)!.sources.タスク.data.既存の処理.map((scene: any) => [scene.場面, scene]));
  const comment: any = { 番号: 1, 場所: { 画面: "仕様" }, やりとり: [{ だれ: "本人", 文: "a" }, { だれ: "AI", 文: "b" }], 状態: "未対応" };
  const markAll = (page: object) => {
    store.record.markSeen(FEATURE, "仕様", store.feature(FEATURE)!.sources.仕様.data);
    Object.keys(scenes).forEach((scene) => store.record.markChildSeen(FEATURE, "既存の処理", scene, scenes));
    store.record.markPageSeen("UML", page as any);
    store.record.markRepliesSeen(FEATURE, [comment]);
  };
  const file = ai("ui/state.json");
  const isWrittenBy = (action: () => void) => {
    fs.utimesSync(file, 0, 0);
    action();
    return fs.statSync(file).mtimeMs !== 0;
  };
  markAll({ x: 1 });
  assert.equal(isWrittenBy(() => markAll({ x: 1 })), false);
  assert.equal(isWrittenBy(() => markAll({ x: 2 })), true);
});

test("場面は短い名を出し、なければもとの名前を出す。短い名が変わっても未読にしない", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const [first, second] = row(store, "既存の処理").children;
  assert.deepEqual([first.name, first.label], ["〇〇を実行したとき", "〇〇の実行"]);
  const screen = row(store, "既存の処理").screen;
  store.record.markChildSeen(FEATURE, screen.name, first.name, screen.contentOf(store.feature(FEATURE)!.sources.タスク.data) as any);
  change(ai(`docs/tasks/${FEATURE}.json`), (tasks) => {
    tasks.既存の処理[0].短い名 = "別の名";
    delete tasks.既存の処理[1].短い名;
  });
  await store.loadAll();
  const [renamed, unnamed] = row(store, "既存の処理").children;
  assert.deepEqual([renamed.label, renamed.status.unread], ["別の名", false]);
  assert.equal(unnamed.label, second.name);
});
