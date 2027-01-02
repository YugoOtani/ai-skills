/** taskify のデータから、コードの行に付ける説明を取り出す。VS Codeには触らない */
import { itemAt, TextPath } from "../editing/textPath";
import { CodePlace, parsePlace } from "./codePlace";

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
  return uniqueOf([...tasks.壊しやすいところ.flatMap(warningOf), ...tasks.既存の処理.flatMap(sceneRemarks), ...tasks.関連する処理.flatMap(relatedRemarks)]);
}

function warningOf(item: any): Remark[] {
  const place = parsePlace(item.場所);
  return place ? [{ kind: "注意", file: place.file, line: place.start, text: withoutTerms(`${item.すると} → ${item.起きること}`) }] : [];
}

const sceneRemarks = (scene: any, order: number): Remark[] =>
  scene.手順.flatMap((code: any, index: number) => blockRemarks(code, ["既存の処理", itemAt(order, scene, "場面"), "手順", itemAt(index, code, "場所")]));

const relatedRemarks = (code: any, index: number): Remark[] => blockRemarks(code, ["関連する処理", itemAt(index, code, "見出し")]);

/** コードの中のまとまり1つ分 */
type Block = [line: string | number, what: string, why?: string | null, example?: string];

/** まとまりの中での位置。表示の順に並べる */
const BLOCK_FIELDS: [RemarkKind, number][] = [["what", 1], ["例", 3], ["why", 2]];

function blockRemarks(code: any, path: TextPath): Remark[] {
  // 場所を「ファイル:開始-終了」として読めないコードには、説明を付けない
  const place = parsePlace(code.場所);
  if (!place) return [];

  // コードのまとまりごとの what・例・why を、コードの行に付く説明にする
  return (code.まとまり ?? []).flatMap((block: Block, index: number) => remarksOfBlock(block, place.file, [...path, "まとまり", itemAt(index, block, 0)]));
}

const remarksOfBlock = (block: Block, file: string, path: TextPath): Remark[] =>
  BLOCK_FIELDS.flatMap(([kind, field]) => {
    const raw = block[field] as string | null | undefined;
    return raw || kind === "what" ? [{ kind, file, line: Number(block[0]), text: withoutTerms(raw!), origin: { raw: raw!, paths: [[...path, field]] } }] : [];
  });

/** 開いている場面や処理の範囲に絞る。壊しやすいところは見落とすと困るので、いつも残す */
export function within(places: CodePlace[], remarks: Remark[]): Remark[] {
  const isInside = ({ file, line }: Remark) => places.some((place) => place.file === file && place.start <= line && line <= place.end);
  return remarks.filter((remark) => remark.kind === "注意" || isInside(remark));
}

/** 同じ処理が別の場面にも出てくると、同じ説明が2回入っている */
function uniqueOf(remarks: Remark[]): Remark[] {
  // 同じ行に付く同じ内容の説明を、1つにまとめる
  const groups = new Map<string, Remark[]>();
  const keyOf = ({ kind, file, line, text, origin }: Remark) => JSON.stringify([kind, file, line, text, origin?.raw]);
  remarks.forEach((remark) => groups.set(keyOf(remark), [...(groups.get(keyOf(remark)) ?? []), remark]));

  // まとめた説明に、もとの文が入っている場所をすべて持たせる
  return [...groups.values()].map(mergeSame);
}

/** 書き換えるときのために、場所は全部持つ */
function mergeSame(same: Remark[]): Remark {
  const [first] = same;
  return first.origin ? { ...first, origin: { ...first.origin, paths: same.flatMap((remark) => remark.origin!.paths) } } : first;
}
