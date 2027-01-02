import * as vscode from "vscode";
import { codePlace } from "../../domain/code/codePlace";
import { baseOf, PLAN_SCHEME } from "../code/documentUris";
import { lastLineOf } from "../code/selectedLines";

/** エディタで選んでいる行の場所。計画の差分なら、どの機能の計画かも付ける */
export function selectedCode(feature: string | undefined): string | undefined {
  // 利用者がコードを選んでいなければ、質問する場所がないとする
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) return undefined;

  // 選んでいるコードの場所を、ファイルと行番号で表す
  const { uri } = editor.document;
  const isPlan = uri.scheme === PLAN_SCHEME;
  const file = isPlan ? baseOf(uri).file : vscode.workspace.asRelativePath(uri, false);
  const place = codePlace(file, editor.selection.start.line + 1, lastLineOf(editor.selection) + 1);

  // 計画の差分のコードには、どの機能の計画かを添える
  return isPlan ? `${feature} の計画の${place}` : place;
}
