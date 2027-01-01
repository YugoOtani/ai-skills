/** エディタのカーソルが、図のどの矢印の処理にあるか */
import * as vscode from "vscode";
import { Base } from "./baseText";
import { Lines } from "./lines";
import { fileOf } from "./uris";

/** 矢印1つの処理がある場所。行は base の時点の番号 */
export interface ArrowPlace {
  base: Base;
  start: number;
  end: number;
}

export interface Cursor {
  document: vscode.TextDocument;
  line: number;
}

/** 当たる矢印の番号を、全部返す */
export async function arrowsAt({ document, line }: Cursor, places: ArrowPlace[], lines: Lines, root: string): Promise<number[]> {
  const file = fileOf(document.uri, root);
  const hits = await Promise.all(places.map(async ({ base, start, end }) => {
    if (base.file !== file) return false;
    const range = (await lines.map(document, base)).rangeNow(start, end);
    return range !== undefined && range[0] <= line && line <= range[1];
  }));
  return hits.flatMap((isHit, index) => (isHit ? [index] : []));
}
