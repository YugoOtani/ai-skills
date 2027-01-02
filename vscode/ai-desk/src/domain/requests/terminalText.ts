/** ターミナルに入れる文の組み立て。VS Codeには触らない */
import { SourceName } from "../artifacts/screenCatalog";

export type Skill = "onboarding" | "spec-qa" | "taskify" | "plan-impl" | "revise";

export const SKILL_OF: Record<SourceName, Skill> = { 仕様: "spec-qa", タスク: "taskify", 計画: "plan-impl" };
export const REPOSITORY = "リポジトリの解説";
/** 空の質問は、場所だけを入れて、続きを本人が書く */
export const QUESTIONS = { what: "どういうこと？", why: "なぜそうする？", example: "具体例を出して", free: "" };

const QUOTE_LENGTH = 40;
/** 改行や制御文字が混ざると、途中で実行されることがある */
const BREAKS = /[\p{Cc}\s]+/gu;

export const oneLine = (text: string): string => text.replace(BREAKS, " ").trim();

export function quote(text: string): string {
  const characters = [...oneLine(text)];
  return `「${characters.slice(0, QUOTE_LENGTH).join("")}${characters.length > QUOTE_LENGTH ? "…" : ""}」`;
}

export const createText = (prefix: string, skill: Skill, feature = ""): string => oneLine(`${prefix}${skill} ${feature}`);

export function remakeText(prefix: string, skill: Skill, feature: string, screen: string): string {
  // 同じスキルが作る仕様とテスト観点では、どちらの作り直しを頼むかを、依頼文に画面の名前を入れて伝える
  const target = skill === "spec-qa" ? `${feature} の${screen}` : `${feature} `;

  // 今の仕様に合わせた作り直しを、AIに頼む文を作る
  return oneLine(`${prefix}${skill} ${target}を今の仕様に合わせて作り直して`);
}

/** コメントは件数にかかわらず、1つの文でまとめて頼む。リポジトリの解説の分も、名前を並べて一緒に頼む */
export const commentText = (prefix: string, names: string[]): string => oneLine(`${prefix}revise ${names.join(" と ")} のコメントに対応して`);

export const fixText = (prefix: string, target: string): string => oneLine(`${prefix}revise ${target}の検査エラーを直して`);

export function askText(place: string, question: string): string {
  const isQuoted = place.endsWith("」") && question !== "";
  return `${oneLine(place)}${isQuoted ? "" : " "}${question}`;
}
