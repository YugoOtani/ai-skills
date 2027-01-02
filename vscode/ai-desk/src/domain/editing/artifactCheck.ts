/** 写しの検査と、HTMLや計画の作り直し。検査に通らなければ、理由を返す。VS Codeには触らない */
import * as fs from "node:fs";
import * as path from "node:path";
import { ArtifactStore } from "../artifacts/artifactStore";
import { ONBOARDING_SCRIPT, PLAN_SCRIPT, SPEC_SCRIPT, TASKS_SCRIPT } from "../artifacts/skillScripts";
import { readJson, writeJson } from "../shared/jsonFile";
import { EditDraft } from "./editDraft";
import { TextChange } from "./textPath";

export const WHYS = "why.json";
export const EXAMPLES = "examples.json";
export const SCENES = "scenes.json";
const PLAN_JSON = "plan.json";
const PLAN_OUTPUTS = [PLAN_JSON, "plan.md"];
const PROBLEM_LINE = /^- (.+)$/m;

type Reason = string | undefined;

export const checkOnboarding = (store: ArtifactStore, draft: EditDraft): Promise<Reason> => buildPage(store, draft, ONBOARDING_SCRIPT, store.files.onboardingFile);

export async function checkTasks(store: ArtifactStore, draft: EditDraft, feature: string): Promise<Reason> {
  // タスクが参照する仕様も、検査用の写しに含める
  const spec = store.files.specFile(feature);
  draft.copyMissing(spec);

  // 書き換えたタスクを、写しの仕様と照らし合わせて検査する
  return buildPage(store, draft, TASKS_SCRIPT, store.files.tasksFile(feature), ["--spec", draft.pathOf(spec)]);
}

/** テスト観点の文は、タスクにも同じ文が入っている */
export async function checkSpec(store: ArtifactStore, draft: EditDraft, feature: string, change: TextChange): Promise<Reason> {
  // テスト観点の文を書き換えたときは、タスクが参照している同じ文も書き換える
  const isViewpoint = change.paths[0].at(-1) === "観点";
  const hasTasks = isViewpoint && renameViewpointInTasks(draft, store.files.tasksFile(feature), change);

  // 仕様を検査し、タスクも書き換えたときはタスクも検査する。問題があれば、最初の理由を返す
  const reasons = await Promise.all([buildPage(store, draft, SPEC_SCRIPT, store.files.specFile(feature)), hasTasks ? checkTasks(store, draft, feature) : undefined]);
  return reasons.find((reason) => reason !== undefined);
}

/** タスクがまだなければ、false を返す */
function renameViewpointInTasks(draft: EditDraft, tasksFile: string, { before, after }: TextChange): boolean {
  // タスクがまだない機能では、タスクを書き換えない
  const tasks = draft.copyIn(tasksFile);
  if (!tasks) return false;

  // すべてのタスクが参照しているテスト観点を、書き換え後の文にそろえる
  const renamed = (viewpoint: string) => (viewpoint === before ? after : viewpoint);
  tasks.タスク.forEach((task: any) => (task.テスト観点 = task.テスト観点.map(renamed)));
  writeJson(draft.pathOf(tasksFile), tasks);
  return true;
}

/** 写しは決まった置き場にないので、答えの控えは変わらない。未決の問いがあると、HTMLだけが前のまま残る */
async function buildPage(store: ArtifactStore, draft: EditDraft, script: string, file: string, options: string[] = []): Promise<Reason> {
  // 検査に通ったときに、成果物のHTMLも新しいHTMLに入れ替わるようにする
  const content = draft.pathOf(file);
  const common = ["--repo", store.root, ...options];
  draft.replaceLater(pageOf(file), pageOf(content));

  // 書き換えた成果物の検査と、HTMLの作り直しを同時に進める
  const checking = store.scripts.run(script, [content, "--check", ...common]);
  const building = store.scripts.run(script, [content, pageOf(content), ...common]).catch(() => "");
  const [checked] = await Promise.all([checking, building]);

  // 検査で見つかった最初の問題を、保存を断る理由にする
  return JSON.parse(checked).エラー[0];
}

const pageOf = (json: string): string => json.replace(/\.json$/, ".html");

export async function checkPlan(store: ArtifactStore, draft: EditDraft, folder: string): Promise<Reason> {
  // 計画の組み立てに要る why.json、examples.json、scenes.json を、検査用の写しにそろえる
  const made = draft.folderOf(folder);
  [WHYS, EXAMPLES, SCENES].forEach((name) => draft.copyMissing(path.join(folder, name)));

  // 書き換えた文で、計画を組み立て直す
  const output = await store.scripts.run(PLAN_SCRIPT, ["build", made, ...planOptions(readJson(path.join(folder, PLAN_JSON)), made)]);

  // 検査に通ったときに、plan.json と plan.md も新しい計画に入れ替わるようにする
  PLAN_OUTPUTS.forEach((name) => draft.replaceLater(path.join(folder, name), path.join(made, name)));

  // 計画を組み立てられなかったときは、スクリプトが示した最初の問題を、保存を断る理由にする
  return fs.existsSync(path.join(made, PLAN_JSON)) ? undefined : (PROBLEM_LINE.exec(output)?.[1] ?? output.trim());
}

/** 前と同じ条件で組み立てる。図がなければ、下書きにする */
function planOptions(head: any, made: string): string[] {
  const draftOption = fs.existsSync(path.join(made, SCENES)) ? [] : ["--draft"];
  return ["--work", head.作業場所, ...optionOf("--spec", head.仕様), ...optionOf("--test", head.テスト), "--title", head.機能, ...draftOption];
}

const optionOf = (name: string, value: string | undefined): string[] => (value ? [name, value] : []);
