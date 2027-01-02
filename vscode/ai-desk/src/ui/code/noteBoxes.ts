/** 行の下に出す枠の中身。残した質問、例、why、コメントのやりとり */
import * as vscode from "vscode";
import { RemarkKind } from "../../domain/code/codeRemarks";
import { Comment } from "../../domain/comments/commentFile";
import { KeptNote } from "../../domain/comments/keptNoteFile";
import { EditTarget } from "../../domain/editing/textEdit";
import { Origin } from "./stepWhys";

const TALKERS: Record<string, string> = { 本人: "自分" };

/** 枠の中の1つ分。contextValue が note ならごみ箱、why なら鉛筆（例にも付ける）が付く */
export interface BoxComment extends vscode.Comment {
  note?: KeptNote;
  /** whyか例の、書き換えるもと */
  why?: WhyOrigin;
}

export interface WhyOrigin {
  source: EditTarget["source"];
  origin: Origin;
}

/** 行は1始まり */
export interface NoteBox {
  /** 同じ中身なら同じ値。枠を作り直すかを決める */
  key: string;
  start: number;
  end: number;
  comments: BoxComment[];
  /** コメントの枠なら、その中身。書き足せる */
  talk?: Comment;
}

/** 枠に入る説明1つ分と、付ける行 */
export interface BoxEntry {
  start: number;
  end: number;
  comment: BoxComment;
}

/** 同じ行に何枚も重ねると選べないので、1つの枠にまとめる。同じ中身が2か所にあれば、順番で区別する */
export function boxesOf(entries: BoxEntry[]): NoteBox[] {
  // 同じ行に付く説明を、1つの枠にまとめる
  const groups = groupsByLine(entries);

  // 中身が同じ枠どうしも別の枠として扱えるように、枠の中身と順番で見分ける
  const texts = groups.map(textOf);
  const orderOf = (index: number) => texts.slice(0, index).filter((text) => text === texts[index]).length;
  return groups.map((group, index) => ({ key: `${orderOf(index)}${texts[index]}`, start: group[0].start, end: group[0].end, comments: group.map((entry) => entry.comment) }));
}

function groupsByLine(entries: BoxEntry[]): BoxEntry[][] {
  const groups = new Map<string, BoxEntry[]>();
  entries.forEach((entry) => groups.set(`${entry.end}`, [...(groups.get(`${entry.end}`) ?? []), entry]));
  return [...groups.values()];
}

const textOf = (entries: BoxEntry[]): string => JSON.stringify(entries.map(({ comment }) => [comment.author.name, (comment.body as vscode.MarkdownString).value]));

/** 例も、whyと同じ鉛筆で書き換えられる */
export const whyComment = (body: vscode.MarkdownString, why: WhyOrigin, name: RemarkKind = "why"): BoxComment => ({ ...shownComment(name, body), contextValue: "why", why });

export const noteComment = (note: KeptNote): BoxComment => ({ ...shownComment(note.問い, new vscode.MarkdownString(note.答え)), contextValue: "note", note });

export function talkBox(comment: Comment, start: number, end: number): NoteBox {
  // 本人とAIのやりとりを、書いた人の名前を付けて並べる
  const comments = comment.やりとり.map(({ だれ, 文 }) => shownComment(TALKERS[だれ] ?? だれ, new vscode.MarkdownString(文)));

  // やりとりが増えても同じ枠を使い続けられるように、枠をコメントの番号で見分ける
  return { key: `コメント${comment.番号}`, start, end, comments, talk: comment };
}

export const shownComment = (name: string, body: vscode.MarkdownString): BoxComment => ({ author: { name }, body, mode: vscode.CommentMode.Preview });
