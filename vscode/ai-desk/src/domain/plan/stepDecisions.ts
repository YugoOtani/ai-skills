/** 計画の断片の採否。採用は review.json、不採用はコメントに残る。VS Codeには触らない */
import { PLAN } from "../artifacts/screenCatalog";
import { addComment, closeComment, Comment, commentsOn, dropComment, isReplied, isUnanswered } from "../comments/commentFile";
import { PlanView, Step } from "./planView";

export type Decision = "未決" | "採用" | "不採用";

const REJECTED: Decision = "不採用";
/** 断片の行の番号と、断片の印 */
const STEP_KEY = /^(?:\d+番の変更|[0-9a-f]{12})$/;
const STEP_MARK = /^[0-9a-f]{12}$/;

/** 断片の印か。本人には読めない */
export const isStepMark = (key: string): boolean => STEP_MARK.test(key);

export const keyOnScreen = (step: Step): string => `${step.番号}番の変更`;

export function decisionOf(step: Step, view: PlanView, comments: Comment[]): Decision {
  if (view.採用.includes(step.印)) return "採用";
  return rejectionsOf(step, comments).length ? REJECTED : "未決";
}

/** まだ採用していない、土台の断片。土台の土台も含め、読む順に並べる */
export function basesOf(step: Step, view: PlanView): Step[] {
  // まだ採用していない土台の断片を、土台の土台までさかのぼって集める
  const found = new Set<Step>();
  const collect = (upper: Step): void =>
    view.手順.filter((base) => upper.先に当てる?.includes(base.変更内容) && !view.採用.includes(base.印) && !found.has(base)).forEach((base) => {
      found.add(base);
      collect(base);
    });
  collect(step);

  // 集めた土台の断片を、計画を読む順に並べる
  return view.手順.filter((candidate) => found.has(candidate));
}

/** 直した断片は印が変わるので、不採用ではなくなる */
const rejectionsOf = (step: Step, comments: Comment[]): Comment[] => comments.filter(({ 場所 }) => 場所.画面 === PLAN && 場所.キー === step.印);

export function rejectStep(file: string, step: Step, reason: string): void {
  // 断片を不採用にしたことを、理由を添えたコメントとして残す
  const text = reason.trim() ? `${REJECTED}: ${reason.trim()}` : REJECTED;
  addComment(file, { 画面: PLAN, 項目: step.まとまり, キー: step.印, 文: step.変更内容 }, text);
}

/** AIの返事があれば跡を残して閉じ、なければ消す */
export function cancelRejection(file: string, step: Step, comments: Comment[]): void {
  rejectionsOf(step, comments).forEach((comment) => (isUnanswered(comment) ? dropComment : closeComment)(file, comment.番号));
}

// ---- 計画の画面に出すコメント ----
/** 計画の画面で、開いている場面などの項目に出すコメント */
export function commentsInPlan(view: PlanView, listed: Step[], child: string, names: string[], comments: Comment[]): Comment[] {
  // 計画の画面に付いたコメントを、付いた断片が今並んでいるかどうかで出し分ける
  const inChild = commentsOn(PLAN, child, names, comments);
  return comments.filter((comment) => comment.場所.画面 === PLAN).flatMap((comment) => {
    const step = stepOf(view, comment);

    // 並んでいる断片に付いたコメントを、画面の「何番の変更」に結び付ける
    if (step && listed.includes(step)) return [{ ...comment, 場所: { ...comment.場所, キー: keyOnScreen(step) } }];

    // コメントを付けた断片が画面に並んでいないときは、返事のあるコメントだけを出す。断片に付いたものでないコメントは、いつも出す
    return inChild.includes(comment) && (!step || isReplied(comment)) ? [comment] : [];
  });
}

/** 番号も印も作り直すと変わるので、なければ文で探す */
export function stepOf(view: PlanView, { 場所 }: Comment): Step | undefined {
  // 断片以外に付いたコメントには、対応する断片がないとする
  if (!STEP_KEY.test(場所.キー ?? "")) return undefined;

  // コメントを付けた断片を、印か番号で見つける。計画の作り直しで変わっていれば、変更内容の文で見つける
  const isPart = (step: Step) => keyOnScreen(step) === 場所.キー && step.変更内容.includes(場所.文);
  return view.手順.find((step) => step.印 === 場所.キー || isPart(step)) ?? view.手順.find((step) => step.変更内容 === 場所.文);
}
