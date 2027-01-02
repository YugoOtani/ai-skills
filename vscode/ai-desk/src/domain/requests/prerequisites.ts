/** 成果物を作る前に要るもののうち、足りないもの。VS Codeには触らない */
import { Source } from "../artifacts/artifactStore";
import { REPOSITORY, Skill } from "./terminalText";

const CREATED_FROM_SPEC: Skill[] = ["taskify"];
const NEEDS_ONBOARDING: Skill[] = ["spec-qa", "taskify"];

export interface Prerequisite {
  label: string;
  go: "解説" | "仕様";
}

export function missingPrerequisites(skill: Skill, onboarding: Source, spec: Source): Prerequisite[] {
  // スキルが成果物を作るのに、リポジトリの解説か仕様が足りているかを確かめる
  const needsOnboarding = NEEDS_ONBOARDING.includes(skill) && !onboarding.exists;
  const specProblem = CREATED_FROM_SPEC.includes(skill) ? specProblemOf(spec) : undefined;

  // 足りない成果物と、それを作るか直す画面を、利用者に示せるようにする
  return [...(needsOnboarding ? [{ label: REPOSITORY, go: "解説" as const }] : []), ...(specProblem ? [{ label: specProblem, go: "仕様" as const }] : [])];
}

function specProblemOf(spec: Source): string | undefined {
  // 仕様がまだないか、検査に通っていなければ、先に仕様を作るか直すように求める
  if (!spec.exists) return "仕様";
  if (spec.problems.length) return "仕様の問題を直す";

  // 答えが決まっていない問いが仕様にあれば、その番号を挙げて、先に決めるように求める
  const undecided = spec.data.仕様.filter((question: any) => question.答え === undefined).map((question: any) => question.番号);
  return undecided.length ? `仕様の未決を決める: ${undecided.join("、")}` : undefined;
}
