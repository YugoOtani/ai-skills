/** コメントと返事(.ai/ui/comments/)。VS Codeには触らない */
import { readJson, writeJson } from "../shared/jsonFile";

export const CODE = "コード";
export const PLAN_CODE = "計画の差分";
const CODE_SCREENS = [CODE, PLAN_CODE];
export const PERSON = "本人";
const OPEN = "未対応";
const REPLIED = "返事あり";
const CLOSED = "閉じた";

export interface CommentPlace {
  画面: string;
  項目?: string;
  /** 番号や矢印。計画の差分なら、断片の印 */
  キー?: string;
  文: string;
  ファイル?: string;
  行?: [start: number, end: number];
  /** 差分の、変更前の側 */
  側?: "前";
}

export interface Comment {
  番号: number;
  場所: CommentPlace;
  やりとり: { だれ: string; 文: string }[];
  状態: string;
}

export const isOpen = (comment: Comment): boolean => comment.状態 === OPEN;
export const isReplied = (comment: Comment): boolean => comment.状態 === REPLIED;
/** AIが一度も返事をしていないものだけは、跡を残さずに消せる */
export const isUnanswered = (comment: Comment): boolean => comment.やりとり.every((one) => one.だれ === PERSON);

const isComment = (item: any): item is Comment => typeof item?.番号 === "number" && typeof item.状態 === "string" && isTalk(item.やりとり) && isCommentPlace(item.場所);

const isTalk = (talk: any): boolean => Array.isArray(talk) && talk.every((one) => typeof one?.だれ === "string" && typeof one?.文 === "string");

function isCommentPlace(place: any): boolean {
  const isText = typeof place?.画面 === "string" && typeof place.文 === "string";
  return isText && (!CODE_SCREENS.includes(place.画面) || (typeof place.ファイル === "string" && isLineRange(place.行)));
}

const isLineRange = (lines: any): boolean => Array.isArray(lines) && lines.length === 2 && lines.every(Number.isInteger);

/** 閉じたものは返さない。AIも書くファイルなので、読めないものは飛ばす */
export function readComments(file: string): Comment[] {
  try {
    const comments = readJson(file);
    return Array.isArray(comments) ? comments.filter(isComment).filter((comment) => comment.状態 !== CLOSED) : [];
  } catch {
    return [];
  }
}

// ---- 書く。ほかのコメントは、読めないものも含めてそのまま残す ----
export function addComment(file: string, 場所: CommentPlace, text: string): void {
  // 新しいコメントに、これまでの最大の番号の次の番号を付ける
  const comments = readAll(file);
  const last = Math.max(0, ...comments.map((comment) => Number(comment?.番号) || 0));

  // 本人のコメントを、AIの対応を待つ「未対応」の状態で残す
  writeJson(file, [...comments, { 番号: last + 1, 場所, やりとり: [{ だれ: PERSON, 文: text.trim() }], 状態: OPEN }]);
}

/** 書き足すと、もう一度AIに頼む分に戻る */
export function appendComment(file: string, number: number, text: string): void {
  change(file, number, (comment) => [{ ...comment, やりとり: [...comment.やりとり, { だれ: PERSON, 文: text.trim() }], 状態: OPEN }]);
}

export function closeComment(file: string, number: number): void {
  change(file, number, (comment) => [{ ...comment, 状態: CLOSED }]);
}

export function dropComment(file: string, number: number): void {
  change(file, number, (comment) => (isUnanswered(comment) ? [] : [comment]));
}

const readAll = (file: string): any[] => readJson(file) ?? [];

function change(file: string, number: number, edit: (comment: Comment) => Comment[]): void {
  writeJson(file, readAll(file).flatMap((comment) => (comment?.番号 === number ? edit(comment) : [comment])));
}

// ---- どこに出すか ----
/** names は、画面の下に今並んでいる項目。なくなった項目のコメントは、見失わないように先頭へ出す */
export function commentsOn(screen: string, child: string | undefined, names: string[], comments: Comment[]): Comment[] {
  // コメントを付けた項目が画面からなくなっていれば、そのコメントを先頭の項目のものとして扱う
  const childOf = ({ 場所 }: Comment) => (names.length && !names.includes(場所.項目 ?? "") ? names[0] : 場所.項目);

  // 表示する画面と項目に付いたコメントに絞る
  return comments.filter((comment) => comment.場所.画面 === screen && childOf(comment) === child);
}

export const isOnCode = (comment: Comment): boolean => CODE_SCREENS.includes(comment.場所.画面);

// ---- 見た返事 ----
/** 番号ごとの、見たときのやりとりの数 */
export type SeenReplies = Record<string, number>;

export const hasNewReply = (comments: Comment[], seen: SeenReplies = {}): boolean => comments.some((comment) => isNewReply(comment, seen));

export const isNewReply = (comment: Comment, seen: SeenReplies = {}): boolean => isReplied(comment) && comment.やりとり.length > (seen[comment.番号] ?? 0);

export const seenOf = (comments: Comment[]): SeenReplies => Object.fromEntries(comments.map((comment) => [comment.番号, comment.やりとり.length]));
