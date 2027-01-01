/** taskify のデータから、コードの行に付ける説明を取り出す。VS Codeには触らない */
import { itemAt, TextPath } from "./textPath";
import { parsePlace, Place } from "./screens";

/** kind の順に並べる */
export type RemarkKind = "注意" | "what" | "例" | "why";

export interface Remark {
  kind: RemarkKind;
  file: string;
  /** JSONの「コミット」の時点の行番号 */
  line: number;
  text: string;
  /** 用語の印も入った、元の文と場所。注意は2つの文をつなげているので、ない */
  origin?: { raw: string; paths: TextPath[] };
}

const MARKUP = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;

/** 用語の印を外す。コードの名前のバッククォートは残す */
export const withoutTerms = (text: string): string => text.replace(MARKUP, "$1");

export function remarksOf(tasks: any): Remark[] {
  if (!tasks) return [];
  const inScene = (scene: any, order: number) => scene.手順.flatMap((code: any, index: number) => blocksOf(code, ["既存の処理", itemAt(order, scene, "場面"), "手順", itemAt(index, code, "場所")]));
  const related = tasks.関連する処理.flatMap((code: any, index: number) => blocksOf(code, ["関連する処理", itemAt(index, code, "見出し")]));
  const remarks = [...tasks.壊しやすいところ.flatMap(warningOf), ...tasks.既存の処理.flatMap(inScene), ...related];
  return uniqueOf(remarks);
}

function warningOf(item: any): Remark[] {
  const place = parsePlace(item.場所);
  return place ? [{ kind: "注意", file: place.file, line: place.start, text: withoutTerms(`${item.すると} → ${item.起きること}`) }] : [];
}

function blocksOf(code: any, path: TextPath): Remark[] {
  const place = parsePlace(code.場所);
  if (!place) return [];
  return (code.まとまり ?? []).flatMap((unit: [string | number, string, (string | null)?, string?], index: number) => {
    const [line, what, why, example] = unit;
    const originOf = (field: number, raw: string) => ({ raw, paths: [[...path, "まとまり", itemAt(index, unit, 0), field]] });
    const at = { file: place.file, line: Number(line) };
    const examples: Remark[] = example ? [{ ...at, kind: "例", text: withoutTerms(example), origin: originOf(3, example) }] : [];
    const whys: Remark[] = why ? [{ ...at, kind: "why", text: withoutTerms(why), origin: originOf(2, why) }] : [];
    return [{ ...at, kind: "what" as const, text: withoutTerms(what), origin: originOf(1, what) }, ...examples, ...whys];
  });
}

/** 開いている場面や処理の範囲に絞る。壊しやすいところは見落とすと困るので、いつも残す */
export function within(places: Place[], remarks: Remark[]): Remark[] {
  const isInside = ({ file, line }: Remark) => places.some((place) => place.file === file && place.start <= line && line <= place.end);
  return remarks.filter((remark) => remark.kind === "注意" || isInside(remark));
}

/** 同じ処理が別の場面にも出てくると、同じ説明が2回入っている。書き換えるときのために、場所は全部持つ */
function uniqueOf(remarks: Remark[]): Remark[] {
  const groups = new Map<string, Remark[]>();
  const keyOf = ({ kind, file, line, text, origin }: Remark) => JSON.stringify([kind, file, line, text, origin?.raw]);
  remarks.forEach((remark) => groups.set(keyOf(remark), [...(groups.get(keyOf(remark)) ?? []), remark]));
  return [...groups.values()].map(([first, ...others]) => (first.origin ? { ...first, origin: { ...first.origin, paths: [first, ...others].flatMap((remark) => remark.origin!.paths) } } : first));
}
