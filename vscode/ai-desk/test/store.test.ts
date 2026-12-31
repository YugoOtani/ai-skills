import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, TestContext } from "node:test";
import { excludeAiFolder } from "../src/exclude";
import { readJson, writeJson } from "../src/record";
import { readingOf } from "../src/screens";
import { hasUnread, onboardingStatus, Row, rowsOf } from "../src/status";
import { Store } from "../src/store";

const SKILLS = path.resolve(__dirname, "../../../../plugins/my-skills/skills");
const EXAMPLES = path.join(SKILLS, "taskify/examples");
const FEATURE = "見本";

/** 付属の見本を .ai/ に並べたリポジトリ */
function sample(t: TestContext): { store: Store; ai: (...parts: string[]) => string } {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(EXAMPLES, "repo"), root, { recursive: true });
  const store = new Store(root, { python: "python3", skills: SKILLS });
  const ai = (...parts: string[]) => store.inAi(...parts);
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

const rows = (store: Store): Row[] => rowsOf(store.feature(FEATURE)!, store.record.read());
const row = (store: Store, name: string): Row => rows(store).find((candidate) => candidate.screen.name === name)!;

test("見本を読むと、計画だけが未作成で、ほかは未読になる", async (t) => {
  const { store } = sample(t);
  await store.loadAll(FEATURE);
  assert.deepEqual(rows(store).flatMap((x) => x.status.problems), []);
  assert.deepEqual(rows(store).filter((x) => x.status.missing).map((x) => x.screen.name), ["計画"]);
  assert.ok(rows(store).filter((x) => !x.status.missing).every((x) => x.status.unread));
});

test("見た項目だけ点が消え、中身が変わるとまた付く", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const tasks = Object.fromEntries(store.feature(FEATURE)!.sources.タスク.data.タスク.map((task: any) => [task.タスク, task]));
  const [first, second] = Object.keys(tasks);
  store.record.markChildSeen(FEATURE, "タスク", first, tasks);
  assert.deepEqual(row(store, "タスク").children.slice(0, 2).map((child) => child.status.unread), [false, true]);
  assert.equal(row(store, "タスク").status.unread, true);

  store.record.markSeen(FEATURE, "前提知識", readJson(ai(`docs/tasks/${FEATURE}.json`)).前提知識);
  assert.equal(row(store, "前提知識").status.unread, false);
  change(ai(`docs/tasks/${FEATURE}.json`), (data) => (data.前提知識[0].答え = "違う答え"));
  await store.load(FEATURE);
  assert.equal(row(store, "前提知識").status.unread, true);
  assert.equal(row(store, "タスク").children.find((child) => child.name === second)!.status.unread, true);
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
  assert.deepEqual(rows(store).filter((x) => x.status.old).map((x) => x.screen.name), ["タスク", "既存の処理"]);
  assert.deepEqual(row(store, "タスク").children.map((child) => child.status.old), tasks.map((task: any) => task.仕様.includes(changed)));
});

test("検査に通らなくなっても、前の内容が残る", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  const children = row(store, "タスク").children.length;
  fs.writeFileSync(ai(`docs/tasks/${FEATURE}.json`), "{");
  await store.load(FEATURE);
  assert.equal(row(store, "タスク").status.problems.length, 1);
  assert.equal(row(store, "タスク").children.length, children);
  assert.deepEqual(row(store, "仕様").status.problems, []);
});

test("仕様が壊れても、タスクには問題を付けない", async (t) => {
  const { store, ai } = sample(t);
  await store.loadAll();
  fs.writeFileSync(ai(`docs/specs/${FEATURE}.json`), "{");
  await store.load(FEATURE);
  assert.equal(row(store, "仕様").status.problems.length, 1);
  assert.deepEqual(row(store, "タスク").status.problems, []);
});

test("スキルが見つからないときは、理由が問題として出る", async (t) => {
  const { store } = sample(t);
  const broken = new Store(store.root, { python: "python3", skills: "/ない場所" });
  await broken.loadAll();
  assert.match(row(broken, "仕様").status.problems[0], /ない場所/);
});

test("計画は、番号が一番大きいものを同じ機能として扱う", (t) => {
  const { store, ai } = sample(t);
  for (const name of [FEATURE, `${FEATURE}-2`, `${FEATURE}-10`, "別の機能-3"]) writeJson(ai("plans", name, "plan.json"), {});
  assert.deepEqual([...store.names].sort(), ["別の機能", FEATURE].sort());
  assert.equal(store.newestPlan(FEATURE), ai("plans", `${FEATURE}-10`));
  writeJson(ai(`docs/specs/${FEATURE}-2.json`), {});
  assert.ok(store.names.includes(`${FEATURE}-2`));
});

test("変わったファイルから、読み直すものが決まる", (t) => {
  const { store, ai } = sample(t);
  const kindOf = (file: string) => store.changeOf(ai(file));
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
  store.record.markOnboardingSeen({ x: 1 });
  assert.deepEqual(store.record.read(), { 見た中身: { [FEATURE]: { 仕様: [] } }, 片付けた機能: ["別"], 見た解説: { x: 1 } });
  assert.equal(onboardingStatus(store.onboarding, store.record.read()).unread, store.onboarding.data !== undefined);
  assert.equal(hasUnread(store.feature(FEATURE)!, store.record.read()), true);
});

test("タスクで読むコードには、図の説明が名前として付く", (t) => {
  const { ai } = sample(t);
  const tasks = readJson(ai(`docs/tasks/${FEATURE}.json`));
  const reading = readingOf(tasks, tasks.タスク[0].タスク);
  assert.equal(reading.length, tasks.タスク[0].読む.length);
  assert.ok(reading.every(({ label }) => !label.includes(":")));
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
