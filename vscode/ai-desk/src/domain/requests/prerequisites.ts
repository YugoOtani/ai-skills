/** 成果物を作る前に要るもののうち、足りないもの。VS Codeには触らない */
import { Source } from "../artifacts/artifactStore";
import { SPEC, TESTS } from "../artifacts/screenCatalog";
import { REPOSITORY, Skill } from "./terminalText";

const CREATED_FROM_SPEC: Skill[] = ["taskify"];
const NEEDS_ONBOARDING: Skill[] = ["spec-qa", "taskify"];

export interface Prerequisite {
  label: string;
  /** 移る先。「解説」のほかは、画面の名前 */
  go: "解説" | typeof SPEC | typeof TESTS;
}

export function missingPrerequisites(skill: Skill, onboarding: Source, spec: Source): Prerequisite[] {
  // スキルが成果物を作るのに、リポジトリの解説か仕様が足りているかを確かめる
  const needsOnboarding = NEEDS_ONBOARDING.includes(skill) && !onboarding.exists;
  const specLacks = CREATED_FROM_SPEC.includes(skill) ? specLacksOf(spec) : [];

  // 足りない成果物と、それを作るか直す画面を、利用者に示せるようにする
  return [...(needsOnboarding ? [{ label: REPOSITORY, go: "解説" as const }] : []), ...specLacks];
}

function specLacksOf(spec: Source): Prerequisite[] {
  // 仕様がまだないか、検査に通っていなければ、先に仕様を作るか直すように求める
  if (!spec.exists) return [{ label: "仕様", go: SPEC }];
  if (spec.problems.length) return [{ label: "仕様の問題を直す", go: SPEC }];

  // 答えが決まっていない問いが仕様にあれば、その番号を挙げて、先に決めるように求める
  const undecided = spec.data.仕様.filter((question: any) => question.答え === undefined).map((question: any) => question.番号);
  const undecidedLack: Prerequisite[] = undecided.length ? [{ label: `仕様の未決を決める: ${undecided.join("、")}`, go: SPEC }] : [];

  // 利用者が案を選んでいないテスト観点があれば、画面に出る番号を挙げて、先に選ぶように求める
  const unchosen = spec.data.テスト観点.flatMap((viewpoint: any, index: number) => (viewpoint.選択肢 && viewpoint.選んだ案 === undefined ? [`${index + 1}番`] : []));
  const unchosenLack: Prerequisite[] = unchosen.length ? [{ label: `テスト観点の案を選ぶ: ${unchosen.join("、")}`, go: TESTS }] : [];
  return [...undecidedLack, ...unchosenLack];
}
