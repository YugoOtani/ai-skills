/** 成果物の画面で押されたもの。media/screen.js から届く */
import { KeptNote } from "../../domain/comments/keptNoteFile";
import { TextChange } from "../../domain/editing/textPath";
import { Prerequisite } from "../../domain/requests/prerequisites";

/** 選んでいる文と、その番号など */
export interface Target {
  key: string;
  text: string;
}

/** 画面の中身を押した */
export type ContentPress = { place: number } | { step: string; file?: string } | { code: string } | { viewpoint: number; choice: string } | { module: string };

/** コメントの枠で押した */
export type CommentPress = { add: Target; body: string } | { append: number; body: string } | { close: number } | { drop: number };

export type Press =
  | ContentPress
  | CommentPress
  | { target: Target | null }
  | { create: true }
  | { request: string }
  | { fix: true }
  | { go: Prerequisite["go"] }
  | { remove: KeptNote }
  | { edit: TextChange; id: string };
