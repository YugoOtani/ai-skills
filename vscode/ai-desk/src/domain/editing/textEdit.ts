/** その場の編集の保存。写しで検査してから置き換える。VS Codeには触らない */
import * as path from "node:path";
import { ArtifactStore } from "../artifacts/artifactStore";
import { SourceName } from "../artifacts/screenCatalog";
import { writeJson } from "../shared/jsonFile";
import { checkOnboarding, checkPlan, checkSpec, checkTasks, EXAMPLES, SCENES, WHYS } from "./artifactCheck";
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
  // 前後の空白を除いて空になる書き換えは、断る
  const change = { ...typed, after: typed.after.trim() };
  if (!change.after) return refused("空にはできません");

  // 書き換えを成果物に保存する
  const outcome = await saveWithRetry(store, target, change);

  // 保存できたら、見た記録と、コメントや質問を付けた文も、書き換えに合わせる
  if (outcome.kind === "保存した") followEdit(store, target, change);
  return outcome;
}

async function saveWithRetry(store: ArtifactStore, target: EditTarget, change: TextChange): Promise<Outcome> {
  // 検査の間に成果物が別に書き換えられたら、新しい内容を写し直して保存をやり直す
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const outcome = await EditDraft.use((draft) => saveOnce(saveStepsOf(store, target, change), draft));
    if (outcome) return outcome;
  }

  // 保存を上限の回数までやり直しても、そのたびに成果物が別に書き換えられていたら、保存を断る
  return refused("ファイルが続けて書き換わっています。もう一度保存してください");
}

/** 検査の間にファイルが変わっていたら、undefined を返してやり直させる */
async function saveOnce({ file, draftChange, check }: SaveSteps, draft: EditDraft): Promise<Outcome | undefined> {
  // 写しの成果物で文を書き換える。その文がなくなっているか、別の文に変わっていれば、保存しない
  const applied = applyToDraft(draft, file, draftChange);
  if (applied.kind === "ない") return refused("この文は、もうファイルにありません");
  if (applied.kind === "違う") return applied;

  // スキルの検査に通らない書き換えを、問題を理由にして断る
  const reason = await check(draft);
  if (reason !== undefined) return refused(reason);

  // 検査の間に本物の成果物が変わっていなければ、写しの内容を本物に反映する
  if (draft.isOutdated) return undefined;
  draft.replaceOriginals();
  return SAVED;
}

function applyToDraft(draft: EditDraft, file: string, change: TextChange): Applied {
  // 写しの成果物で、指定された文を書き換える
  const data = draft.copyIn(file);
  const applied = applyChange(data, change);
  if (applied.kind !== "できた") return applied;

  // 書き換えた案の名前を「選んだ案」にも反映し、写しに残す
  renameChosen(data, change);
  writeJson(draft.pathOf(file), data);
  return applied;
}

/** 案の名前を直したら、選んだ案も同じ名前にする */
function renameChosen(data: any, { paths: [[top, viewpoint, list, , field]], before, after }: TextChange): void {
  // テスト観点の案の名前でない文の書き換えでは、選んだ案を変えない
  if (top !== "テスト観点" || list !== "選択肢" || field !== 0) return;

  // 名前を変えた案を選んでいたテスト観点で、選んだ案を新しい名前にそろえる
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

/** 図の文は scenes.json、whatの例は examples.json、whyは why.json にある */
function planSaveSteps(store: ArtifactStore, folder: string, change: TextChange): SaveSteps {
  // 図の文の書き換えは、図のもとになる scenes.json に保存する
  const check = (draft: EditDraft) => checkPlan(store, draft, folder);
  const [[part, , list]] = change.paths;
  if (part !== "手順") return { file: path.join(folder, SCENES), draftChange: change, check };

  // 断片の例とwhyの書き換えは、それぞれのもとになるファイルに保存する
  return { file: path.join(folder, list === "例" ? EXAMPLES : WHYS), draftChange: { ...change, paths: change.paths.map(notePath) }, check };
}

/** 画面が持つ計画の道順 [手順, 断片, 文か例, 1つ分, 項目] を、もとのファイルの [変更内容, 1つ分, 項目] に直す */
function notePath([, step, , note, field]: TextPath): TextPath {
  return [(step as ItemPart).value as string, note, field];
}
