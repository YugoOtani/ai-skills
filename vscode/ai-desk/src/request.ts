/** ターミナルに入れる文の組み立てと、先に要るものの判定。VS Codeには触らない */
import { SourceName } from "./screens";
import { Source } from "./store";

export type Skill = "onboarding" | "spec-qa" | "taskify" | "plan-impl" | "revise";

export const SKILL_OF: Record<SourceName, Skill> = { 仕様: "spec-qa", タスク: "taskify", 計画: "plan-impl" };
export const REPOSITORY = "リポジトリの解説";
/** 空の質問は、場所だけを入れて、続きを本人が書く */
export const QUESTIONS = { what: "どういうこと？", why: "なぜそうする？", example: "具体例を出して", free: "" };

const QUOTE_LENGTH = 40;
/** 改行や制御文字が混ざると、途中で実行されることがある */
const BREAKS = /[\p{Cc}\s]+/gu;
const CREATED_FROM_SPEC: Skill[] = ["taskify"];
const NEEDS_ONBOARDING: Skill[] = ["spec-qa", "taskify"];

export const oneLine = (text: string): string => text.replace(BREAKS, " ").trim();

export function quote(text: string): string {
  const characters = [...oneLine(text)];
  return `「${characters.slice(0, QUOTE_LENGTH).join("")}${characters.length > QUOTE_LENGTH ? "…" : ""}」`;
}

export const createText = (prefix: string, skill: Skill, feature = ""): string => oneLine(`${prefix}${skill} ${feature}`);

export function remakeText(prefix: string, skill: Skill, feature: string, screen: string): string {
  const target = skill === "spec-qa" ? `${feature} の${screen}` : `${feature} `;
  return oneLine(`${prefix}${skill} ${target}を今の仕様に合わせて作り直して`);
}

/** コメントは件数にかかわらず、1つの文でまとめて頼む。リポジトリの解説の分も、名前を並べて一緒に頼む */
export const commentText = (prefix: string, names: string[]): string => oneLine(`${prefix}revise ${names.join(" と ")} のコメントに対応して`);

export const fixText = (prefix: string, target: string): string => oneLine(`${prefix}revise ${target}の検査エラーを直して`);

export function askText(place: string, question: string): string {
  const isQuoted = place.endsWith("」") && question !== "";
  return `${oneLine(place)}${isQuoted ? "" : " "}${question}`;
}

export const codePlace = (file: string, start: number, end: number): string => `${file}:${start === end ? start : `${start}-${end}`}`;

// ---- 先に要るもの ----
export interface Lack {
  label: string;
  go: "解説" | "仕様";
}

export function lacksOf(skill: Skill, onboarding: Source, spec: Source): Lack[] {
  const lacks: Lack[] = [];
  if (NEEDS_ONBOARDING.includes(skill) && !onboarding.exists) lacks.push({ label: REPOSITORY, go: "解説" });
  const specLack = CREATED_FROM_SPEC.includes(skill) ? specLackOf(spec) : undefined;
  if (specLack) lacks.push({ label: specLack, go: "仕様" });
  return lacks;
}

function specLackOf(spec: Source): string | undefined {
  if (!spec.exists) return "仕様";
  if (spec.problems.length) return "仕様の問題を直す";
  const undecided = spec.data.仕様.filter((question: any) => question.答え === undefined).map((question: any) => question.番号);
  return undecided.length ? `仕様の未決を決める: ${undecided.join("、")}` : undefined;
}
