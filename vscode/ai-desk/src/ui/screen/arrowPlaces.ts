/** 図の矢印が指すコードと、エディタのカーソルがどの矢印の処理にあるか */
import * as vscode from "vscode";
import { parsePlace } from "../../domain/code/codePlace";
import { CommittedFile } from "../../domain/code/committedFile";
import { PlanView } from "../../domain/plan/planView";
import { DocumentLines } from "../code/documentLines";
import { fileOf } from "../code/documentUris";

const NOWHERE = { file: "", start: 0, end: 0 };

/** 矢印1つの処理がある場所。行は base の時点の番号 */
interface ArrowPlace {
  base: CommittedFile;
  start: number;
  end: number;
}

export interface Cursor {
  document: vscode.TextDocument;
  /** 1始まり */
  line: number;
}

/** 場所が読めない矢印も、番号がずれないように残す */
export function flowPlaces(scene: any, revision: Omit<CommittedFile, "file">): ArrowPlace[] {
  return scene.手順.map((arrow: any) => {
    const { file, start, end } = parsePlace(arrow.場所) ?? NOWHERE;
    return { base: { ...revision, file }, start, end };
  });
}

/** 計画の図の行番号は、全部の断片を当てたあとのもの */
export function planPlaces(view: PlanView, group: string): ArrowPlace[] {
  // 計画の図の場所を、すべての断片を当てたあとのファイルの行で表す
  const revision = { work: view.作業場所, revision: view.手順.at(-1)!.コミット };

  // 開いている場面の矢印が指す処理の範囲を求める
  const calls = view.場面.find((scene) => scene.場面 === group)?.手順 ?? [];
  return calls.map((call) => ({ base: { ...revision, file: call.ファイル }, start: call.開始, end: call.開始 + call.コード.length - 1 }));
}

/** 当たる矢印の番号を、全部返す */
export async function arrowsAt({ document, line }: Cursor, places: ArrowPlace[], lines: DocumentLines, root: string): Promise<number[]> {
  // 矢印が指す処理の、今のファイルでの範囲に、カーソルがあるかを判定する
  const file = fileOf(document.uri, root);
  const isHit = async ({ base, start, end }: ArrowPlace): Promise<boolean> => {
    if (base.file !== file) return false;
    const range = (await lines.map(document, base)).rangeNow(start, end);
    return range !== undefined && range[0] <= line && line <= range[1];
  };

  // カーソルがある処理を指すすべての矢印を求める
  const hits = await Promise.all(places.map(isHit));
  return hits.flatMap((hit, index) => (hit ? [index] : []));
}
