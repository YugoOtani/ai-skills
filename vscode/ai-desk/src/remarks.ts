/** taskify のデータから、コードの行に付ける説明を取り出す。VS Codeには触らない */
import { parsePlace, Place } from "./screens";

/** kind の順に並べる */
export type RemarkKind = "注意" | "what" | "why";

export interface Remark {
  kind: RemarkKind;
  file: string;
  /** JSONの「コミット」の時点の行番号 */
  line: number;
  text: string;
}

const MARKUP = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;

/** 用語の印を外す。コードの名前のバッククォートは残す */
export const withoutTerms = (text: string): string => text.replace(MARKUP, "$1");

export function remarksOf(tasks: any): Remark[] {
  if (!tasks) return [];
  const codes = [...tasks.既存の処理.flatMap((scene: any) => scene.手順), ...tasks.関連する処理];
  const remarks = [...tasks.壊しやすいところ.flatMap(warningOf), ...codes.flatMap(blocksOf)];
  return uniqueOf(remarks);
}

function warningOf(item: any): Remark[] {
  const place = parsePlace(item.場所);
  return place ? [{ kind: "注意", file: place.file, line: place.start, text: withoutTerms(`${item.すると} → ${item.起きること}`) }] : [];
}

function blocksOf(code: any): Remark[] {
  const place = parsePlace(code.場所);
  if (!place) return [];
  return (code.まとまり ?? []).flatMap(([line, what, why]: [string | number, string, string?]) => {
    const at = { file: place.file, line: Number(line) };
    const whys: Remark[] = why ? [{ ...at, kind: "why", text: withoutTerms(why) }] : [];
    return [{ ...at, kind: "what" as const, text: withoutTerms(what) }, ...whys];
  });
}

/** 開いている場面や処理の範囲に絞る。壊しやすいところは見落とすと困るので、いつも残す */
export function within(places: Place[], remarks: Remark[]): Remark[] {
  const isInside = ({ file, line }: Remark) => places.some((place) => place.file === file && place.start <= line && line <= place.end);
  return remarks.filter((remark) => remark.kind === "注意" || isInside(remark));
}

/** 同じ処理が別の場面にも出てくると、同じ説明が2回入っている */
const uniqueOf = (remarks: Remark[]): Remark[] => [...new Map(remarks.map((remark) => [JSON.stringify(remark), remark])).values()];
