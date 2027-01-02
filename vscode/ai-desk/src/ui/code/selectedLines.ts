/** エディタで選んでいる行。行は0始まり */
import * as vscode from "vscode";

/** 行の頭まで選んだときは、その行を含めない */
export function lastLineOf({ start, end }: vscode.Selection): number {
  return end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
}

export const textOfLines = (document: vscode.TextDocument, first: number, last: number): string =>
  Array.from({ length: last - first + 1 }, (_, offset) => document.lineAt(first + offset).text).join("\n");
