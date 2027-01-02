/** その場の編集の保存。写しで検査してから置き換える。VS Codeには触らない */
import * as path from "node:path";
import { ArtifactStore } from "../artifacts/artifactStore";
import { SourceName } from "../artifacts/screenCatalog";
import { writeJson } from "../shared/jsonFile";
import { checkOnboarding, checkPlan, checkSpec, checkTasks, SCENES, WHYS } from "./artifactCheck";
import { EditDraft } from "./editDraft";
import { followEdit } from "./editFollowUp";
import { Applied, applyChange, ItemPart, TextChange, TextPath } from "./textPath";

/** どの成果物の、どの画面の文か。画面は、コードのそばの説明ならない */
export interface EditTarget {
  source: SourceName | "解説";
  feature?: string;
  screen?: string;
}

export type Outcome = { kind: "保存した" } | { kind: "違う"; current: string } | { kind: "断った"; reason: string };

const SAVED: Outcome = { kind: "保存した" };
const MAX_TRIES = 3;

const refused = (reason: string): Outcome => ({ kind: "断った", reason });

export async function saveEdit(store: ArtifactStore, target: EditTarget, typed: TextChange): Promise<Outcome> {
  const change = { ...typed, after: typed.after.trim() };
  if (!change.after) return refused("空にはできません");
  const outcome = await saveWithRetry(store, target, change);
  if (outcome.kind === "保存した") followEdit(store, target, change);
  return outcome;
}

async function saveWithRetry(store: ArtifactStore, target: EditTarget, change: TextChange): Promise<Outcome> {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const outcome = await EditDraft.use((draft) => saveOnce(saveStepsOf(store, target, change), draft));
    if (outcome) return outcome;
  }
  return refused("ファイルが続けて書き換わっています。もう一度保存してください");
}

/** 検査の間にファイルが変わっていたら、undefined を返してやり直させる */
async function saveOnce({ file, draftChange, check }: SaveSteps, draft: EditDraft): Promise<Outcome | undefined> {
  const applied = applyToDraft(draft, file, draftChange);
  if (applied.kind === "ない") return refused("この文は、もうファイルにありません");
  if (applied.kind === "違う") return applied;
  const reason = await check(draft);
  if (reason !== undefined) return refused(reason);
  if (draft.isOutdated) return undefined;
  draft.replaceOriginals();
  return SAVED;
}

function applyToDraft(draft: EditDraft, file: string, change: TextChange): Applied {
  const data = draft.copyIn(file);
  const applied = applyChange(data, change);
  if (applied.kind !== "できた") return applied;
  renameChosen(data, change);
  writeJson(draft.pathOf(file), data);
  return applied;
}

/** 案の名前を直したら、選んだ案も同じ名前にする */
function renameChosen(data: any, { paths: [[top, viewpoint, list, , field]], before, after }: TextChange): void {
  if (top !== "テスト観点" || list !== "選択肢" || field !== 0) return;
  const isSame = ({ 観点, 選んだ案 }: any) => 観点 === (viewpoint as ItemPart).value && 選んだ案 === before;
  data.テスト観点.filter(isSame).forEach((item: any) => (item.選んだ案 = after));
}

// ---- 成果物ごとの違い ----
/** 書き換えるファイルと、その中の場所と、検査 */
interface SaveSteps {
  file: string;
  draftChange: TextChange;
  check(draft: EditDraft): Promise<string | undefined>;
}

function saveStepsOf(store: ArtifactStore, { source, feature }: EditTarget, change: TextChange): SaveSteps {
  if (source === "解説") return { file: store.files.onboardingFile, draftChange: change, check: (draft) => checkOnboarding(store, draft) };
  if (source === "仕様") return { file: store.files.specFile(feature!), draftChange: change, check: (draft) => checkSpec(store, draft, feature!, change) };
  if (source === "タスク") return { file: store.files.tasksFile(feature!), draftChange: change, check: (draft) => checkTasks(store, draft, feature!) };
  return planSaveSteps(store, store.files.newestPlan(feature!)!, change);
}

/** whyは why.json、図の文は scenes.json にある */
function planSaveSteps(store: ArtifactStore, folder: string, change: TextChange): SaveSteps {
  const check = (draft: EditDraft) => checkPlan(store, draft, folder);
  const isWhy = change.paths[0][0] === "手順";
  if (!isWhy) return { file: path.join(folder, SCENES), draftChange: change, check };
  return { file: path.join(folder, WHYS), draftChange: { ...change, paths: change.paths.map(whyPath) }, check };
}

/** 画面が持つ計画の道順 [手順, 断片, 文, 1文, なぜ] を、why.json の [変更内容, 1文, なぜ] に直す */
function whyPath([, step, , statement, field]: TextPath): TextPath {
  return [(step as ItemPart).value as string, statement, field];
}
