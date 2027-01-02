/** 出している画面の種類と、画面ごとに決まる名前 */
import { FLOW, PLAN, Screen, SCREENS } from "../../domain/artifacts/screenCatalog";
import { CommentPlace } from "../../domain/comments/commentFile";
import { EditTarget } from "../../domain/editing/textEdit";
import { REPOSITORY, Skill, SKILL_OF } from "../../domain/requests/terminalText";
import { Target } from "./press";

export type ArtifactScreen = { kind: "成果物"; feature: string; screen: string; child?: string };
export type OnboardingScreen = { kind: "解説"; page: string };
export type ShownScreen = ArtifactScreen | OnboardingScreen | { kind: "依頼" };

export const screenOf = (name: string): Screen => SCREENS.find((screen) => screen.name === name)!;

/** 前後の断片か矢印へ、キーで移れる画面か */
export const isMovable = (shown: ShownScreen | undefined): boolean => shown?.kind === "成果物" && (shown.screen === FLOW || shown.screen === PLAN);

/** 画面のもとを作るスキル */
export function skillOf(shown: ShownScreen): Skill {
  if (shown.kind === "解説") return "onboarding";
  return shown.kind === "依頼" ? "spec-qa" : SKILL_OF[screenOf(shown.screen).source];
}

// ---- 呼び名 ----
/** 検査の問題を直すように頼むときの、成果物の呼び名 */
export const artifactNameOf = (shown: ShownScreen): string => (shown.kind === "成果物" ? `${shown.feature} の${screenOf(shown.screen).source}` : REPOSITORY);

/** 残した質問と、コメントのファイルの名前 */
export function recordNameOf(shown: ShownScreen): string | undefined {
  if (shown.kind === "依頼") return undefined;
  return shown.kind === "解説" ? REPOSITORY : shown.feature;
}

/** 質問するときの、画面の場所 */
export const placeNameOf = (shown: ShownScreen): string => (shown.kind === "依頼" ? shown.kind : `${recordNameOf(shown)} の${screenNameOf(shown)}`);

/** 機能の名前を除いた、画面の呼び名 */
export function screenNameOf(shown: ShownScreen): string {
  if (shown.kind === "依頼") return shown.kind;
  if (shown.kind === "解説") return shown.page;
  return `${shown.screen}${shown.child === undefined ? "" : `「${shown.child}」の`}`;
}

// ---- 文の場所 ----
export function commentPlaceOf(shown: ShownScreen, { key, text }: Target): CommentPlace {
  if (shown.kind === "依頼") throw new Error("ここにはコメントを付けられません");
  const at = { キー: key, 文: text };
  if (shown.kind === "解説") return { 画面: shown.page, ...at };
  return { 画面: shown.screen, ...(shown.child === undefined ? {} : { 項目: shown.child }), ...at };
}

export function editTargetOf(shown: Exclude<ShownScreen, { kind: "依頼" }>): EditTarget {
  if (shown.kind === "解説") return { source: "解説", screen: shown.page };
  return { source: screenOf(shown.screen).source, feature: shown.feature, screen: shown.screen };
}
