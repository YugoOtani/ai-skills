/** その場の編集の保存。写しで検査してから置き換える。VS Codeには触らない */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readJson, writeJson, writeText } from "./record";
import { REPOSITORY } from "./request";
import { Children, Content, onboardingPages, SCREENS, SourceName } from "./screens";
import { Store } from "./store";
import { applyChange, ItemPart, TextChange, TextPath } from "./textPath";

/** どの成果物の、どの画面の文か。画面は、コードのそばの説明ならない */
export interface EditTarget {
  source: SourceName | "解説";
  feature?: string;
  screen?: string;
}

export type Outcome = { kind: "保存した" } | { kind: "違う"; current: string } | { kind: "断った"; reason: string };

const SAVED: Outcome = { kind: "保存した" };
const GONE: Outcome = { kind: "断った", reason: "この文は、もうファイルにありません" };
const BUSY: Outcome = { kind: "断った", reason: "ファイルが続けて書き換わっています。もう一度保存してください" };
const MAX_TRIES = 3;
const SPEC_SCRIPT = "spec-qa/scripts/build_spec.py";
const TASKS_SCRIPT = "taskify/scripts/build_tasks.py";
const ONBOARDING_SCRIPT = "onboarding/scripts/build.py";
const PLAN_SCRIPT = "plan-impl/scripts/plan.py";
const WHYS = "why.json";
const SCENES = "scenes.json";
const PLAN_OUTPUTS = ["plan.json", "plan.md"];
const PROBLEM_LINE = /^- (.+)$/m;

/** 写しを置く場所と、検査に通ったあとで入れ替えるファイル */
interface Draft {
  folder: string;
  /** 読んだときの中身。入れ替える前に、変わっていないかを確かめる */
  originals: Map<string, string>;
  /** 本物のファイルから、写しのファイルへ */
  results: Map<string, string>;
}

/** 検査に通らなければ、理由を返す */
type Check = (draft: Draft) => Promise<string | undefined>;

export async function saveEdit(store: Store, target: EditTarget, change: TextChange): Promise<Outcome> {
  const after = change.after.trim();
  if (!after) return { kind: "断った", reason: "空にはできません" };
  const outcome = await saveWithRetry(store, target, { ...change, after });
  if (outcome.kind === "保存した") followEdit(store, target, { ...change, after });
  return outcome;
}

async function saveWithRetry(store: Store, target: EditTarget, change: TextChange): Promise<Outcome> {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const outcome = await inDraft((draft) => saveOnce(store, target, change, draft));
    if (outcome) return outcome;
  }
  return BUSY;
}

async function inDraft<T>(action: (draft: Draft) => Promise<T>): Promise<T> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-edit-"));
  try {
    return await action({ folder, originals: new Map(), results: new Map() });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** 検査の間にファイルが変わっていたら、undefined を返してやり直させる */
async function saveOnce(store: Store, target: EditTarget, change: TextChange, draft: Draft): Promise<Outcome | undefined> {
  const { file, draftChange, check } = planOf(store, target, change);
  const data = copyIn(draft, file);
  const applied = applyChange(data, draftChange);
  if (applied.kind === "ない") return GONE;
  if (applied.kind === "違う") return applied;
  renameChosen(data, draftChange);
  writeJson(draftOf(draft, file), data);
  const reason = await check(draft);
  if (reason !== undefined) return { kind: "断った", reason };
  if ([...draft.originals].some(([original, text]) => readText(original) !== text)) return undefined;
  [...draft.results].filter(([, made]) => fs.existsSync(made)).forEach(([original, made]) => writeText(original, readText(made)!));
  return SAVED;
}

interface SavePlan {
  file: string;
  draftChange: TextChange;
  check: Check;
}

function planOf(store: Store, { source, feature }: EditTarget, change: TextChange): SavePlan {
  if (source === "解説") return { file: store.onboardingFile, draftChange: change, check: (draft) => buildPage(store, draft, ONBOARDING_SCRIPT, store.onboardingFile) };
  if (source === "仕様") return { file: store.specFile(feature!), draftChange: change, check: (draft) => checkSpec(store, draft, feature!, change) };
  if (source === "タスク") return { file: store.tasksFile(feature!), draftChange: change, check: (draft) => buildTasks(store, draft, feature!) };
  const folder = store.newestPlan(feature!)!;
  const isWhy = change.paths[0][0] === "手順";
  const draftChange = isWhy ? { ...change, paths: change.paths.map(whyPath) } : change;
  return { file: path.join(folder, isWhy ? WHYS : SCENES), draftChange, check: (draft) => buildPlan(store, draft, folder) };
}

/** 画面が持つ計画の道順 [手順, 断片, 文, 1文, なぜ] を、why.json の [変更内容, 1文, なぜ] に直す */
function whyPath([, step, , statement, field]: TextPath): TextPath {
  return [(step as ItemPart).value as string, statement, field];
}

// ---- 写し ----
/** 本物と同じ名前で置く。仕様とタスクは同じ名前なので、フォルダも付ける */
const draftOf = (draft: Draft, file: string): string => path.join(draft.folder, path.basename(path.dirname(file)), path.basename(file));

function copyIn(draft: Draft, file: string): any {
  const text = readText(file);
  if (text === undefined) return undefined;
  draft.originals.set(file, text);
  draft.results.set(file, draftOf(draft, file));
  writeText(draftOf(draft, file), text);
  return JSON.parse(text);
}

const readText = (file: string): string | undefined => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);

// ---- 検査と、HTMLの作り直し ----
/** 写しは決まった置き場にないので、答えの控えは変わらない。未決の問いがあると、HTMLだけが前のまま残る */
async function buildPage(store: Store, draft: Draft, script: string, file: string, options: string[] = []): Promise<string | undefined> {
  const content = draftOf(draft, file);
  const page = (json: string) => json.replace(/\.json$/, ".html");
  draft.results.set(page(file), page(content));
  const common = ["--repo", store.root, ...options];
  const [checked] = await Promise.all([store.runSkill(script, [content, "--check", ...common]), store.runSkill(script, [content, page(content), ...common]).catch(() => "")]);
  return JSON.parse(checked).エラー[0];
}

async function buildTasks(store: Store, draft: Draft, feature: string): Promise<string | undefined> {
  const spec = store.specFile(feature);
  if (!draft.originals.has(spec)) copyIn(draft, spec);
  return buildPage(store, draft, TASKS_SCRIPT, store.tasksFile(feature), ["--spec", draftOf(draft, spec)]);
}

/** テスト観点の文は、タスクにも同じ文が入っている */
async function checkSpec(store: Store, draft: Draft, feature: string, { paths, before, after }: TextChange): Promise<string | undefined> {
  const isViewpoint = paths[0].at(-1) === "観点";
  const tasks = isViewpoint ? copyIn(draft, store.tasksFile(feature)) : undefined;
  if (!tasks) return buildPage(store, draft, SPEC_SCRIPT, store.specFile(feature));
  tasks.タスク.forEach((task: any) => (task.テスト観点 = task.テスト観点.map((viewpoint: string) => (viewpoint === before ? after : viewpoint))));
  writeJson(draftOf(draft, store.tasksFile(feature)), tasks);
  const reasons = await Promise.all([buildPage(store, draft, SPEC_SCRIPT, store.specFile(feature)), buildTasks(store, draft, feature)]);
  return reasons.find((reason) => reason !== undefined);
}

/** 案の名前を直したら、選んだ案も同じ名前にする */
function renameChosen(data: any, { paths: [[top, viewpoint, list, , field]], before, after }: TextChange): void {
  if (top !== "テスト観点" || list !== "選択肢" || field !== 0) return;
  const isSame = ({ 観点, 選んだ案 }: any) => 観点 === (viewpoint as ItemPart).value && 選んだ案 === before;
  data.テスト観点.filter(isSame).forEach((item: any) => (item.選んだ案 = after));
}

async function buildPlan(store: Store, draft: Draft, folder: string): Promise<string | undefined> {
  [WHYS, SCENES].map((name) => path.join(folder, name)).filter((file) => !draft.originals.has(file)).forEach((file) => copyIn(draft, file));
  const head = readJson(path.join(folder, "plan.json"));
  const made = path.join(draft.folder, path.basename(folder));
  const options = [...optionOf("--spec", head.仕様), ...optionOf("--test", head.テスト), "--title", head.機能, ...(fs.existsSync(path.join(made, SCENES)) ? [] : ["--draft"])];
  const output = await store.runSkill(PLAN_SCRIPT, ["build", made, "--work", head.作業場所, ...options]);
  PLAN_OUTPUTS.forEach((name) => draft.results.set(path.join(folder, name), path.join(made, name)));
  return fs.existsSync(path.join(made, PLAN_OUTPUTS[0])) ? undefined : (PROBLEM_LINE.exec(output)?.[1] ?? output.trim());
}

const optionOf = (name: string, value: string | undefined): string[] => (value ? [name, value] : []);

// ---- 保存したあと ----
function followEdit(store: Store, target: EditTarget, change: TextChange): void {
  keepSeen(store, target, change);
  if (target.screen !== undefined) movePlaces(store, target.feature ?? REPOSITORY, target.screen, change);
}

/** 自分で直した文は、未読にしない。まだ見ていなかった画面は、未読のまま残す */
function keepSeen(store: Store, { source, feature }: EditTarget, change: TextChange): void {
  const before = source === "解説" ? store.onboarding.data : store.feature(feature!)?.sources[source].data;
  const after = structuredClone(before);
  if (!before || applyChange(after, change).kind !== "できた") return;
  const record = store.record.read();
  if (source === "解説") {
    const [old, now] = [onboardingPages(before), onboardingPages(after)];
    sameNames(old, record.見た解説).filter((page) => !isDeepStrictEqual(old[page], now[page])).forEach((page) => store.record.markPageSeen(page, now[page]));
    return;
  }
  SCREENS.filter((screen) => screen.source === source).forEach((screen) => {
    const [old, now, seen] = [screen.contentOf(before), screen.contentOf(after), record.見た中身[feature!]?.[screen.name]];
    if (seen === undefined || isDeepStrictEqual(old, now)) return;
    if (!screen.hasChildren) return isDeepStrictEqual(old, seen) ? store.record.markSeen(feature!, screen.name, now) : undefined;
    const children = sameNames(old as Children, seen as Children);
    children.forEach((child) => store.record.markChildSeen(feature!, screen.name, child, now as Children));
  });
}

const sameNames = (contents: Children, seen: Children): string[] => Object.keys(contents).filter((name) => isDeepStrictEqual(contents[name] as Content, seen[name]));

const TERM = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
const shownText = (text: string): string => text.replace(TERM, "$1").replace(/`/g, "");
const bare = (text: string): string => shownText(text).replace(/\s/g, "");

/** その文に付いたコメントと残した質問が、行き先を見失わないようにする */
function movePlaces(store: Store, name: string, screen: string, { before, after }: TextChange): void {
  const isLost = (text: unknown) => typeof text === "string" && bare(before).includes(bare(text)) && !bare(after).includes(bare(text));
  rewriteItems(store.commentsFile(name), (item) => (item?.場所?.画面 === screen && isLost(item.場所.文) ? { ...item, 場所: { ...item.場所, 文: shownText(after) } } : item));
  rewriteItems(store.notesFile(name), (item) => (String(item?.場所).startsWith(screen) && isLost(item.文) ? { ...item, 文: shownText(after) } : item));
}

/** 変わるものがなければ書かない。壊れたファイルには触らない */
function rewriteItems(file: string, rewrite: (item: any) => any): void {
  let items: unknown;
  try {
    items = readJson(file);
  } catch {
    return;
  }
  if (!Array.isArray(items)) return;
  const rewritten = items.map(rewrite);
  if (!isDeepStrictEqual(items, rewritten)) writeJson(file, rewritten);
}
