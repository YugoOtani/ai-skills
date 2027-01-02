/** AIに頼むコメントの一覧。並べ方と、行に出す文。VS Codeには触らない */
import * as path from "node:path";
import { PLAN } from "../artifacts/screenCatalog";
import { codePlace } from "../code/codePlace";
import { isStepMark } from "../plan/stepDecisions";
import { oneLine } from "../requests/terminalText";
import { Comment, isOnCode, isOpen, PERSON, PLAN_CODE } from "./commentFile";

/** name は、コメントのファイルの名前。機能か、リポジトリの解説 */
export interface ListedComment {
  name: string;
  comment: Comment;
}

/** 次に頼む分を上に、返事を確かめる分を下に並べる */
export function listedComments(names: string[], commentsOf: (name: string) => Comment[]): ListedComment[] {
  const all = names.flatMap((name) => commentsOf(name).map((comment) => ({ name, comment })));
  return [...all.filter(({ comment }) => isOpen(comment)), ...all.filter(({ comment }) => !isOpen(comment))];
}

export const namesToSend = (listed: ListedComment[]): string[] => [...new Set(listed.filter(({ comment }) => isOpen(comment)).map(({ name }) => name))];

/** 本人が最後に書いた文 */
export function commentLabel({ やりとり: talk }: Comment): string {
  const own = talk.filter((one) => one.だれ === PERSON).at(-1) ?? talk.at(-1);
  return oneLine(own?.文 ?? "");
}

/** 行の右に出す短い場所。ファイルは名前だけにする */
export const placeLabel = (comment: Comment): string => placeText(comment, path.basename);

/** マウスを重ねたときに出す、場所と付けた文とやりとり */
export function commentDetail(comment: Comment): string {
  // コメントの場所、コメントを付けた文、本人とAIのやりとりを、1つの説明にまとめる
  const talk = comment.やりとり.map((one) => `${one.だれ}: ${one.文}`);
  return [placeText(comment, (file) => file), comment.場所.文, ...talk].join("\n\n");
}

function placeText(comment: Comment, fileLabel: (file: string) => string): string {
  // コードに付いたコメントの場所を、ファイルと行番号で表す
  const { 画面: screen, 項目: child, キー: key, ファイル: file, 行: lines } = comment.場所;
  if (isOnCode(comment)) return `${screen === PLAN_CODE ? `${PLAN} ` : ""}${codePlace(fileLabel(file!), ...lines!)}`;

  // 成果物に付いたコメントの場所を、画面、項目、番号で表す。断片を見分けるための英数字の印は、本人には意味がわからないので出さない
  const shownKey = key && !isStepMark(key) ? ` ${key}` : "";
  return `${screen}${child === undefined ? "" : `「${child}」`}${shownKey}`;
}
