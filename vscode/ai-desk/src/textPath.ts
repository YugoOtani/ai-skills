/** JSONの中の1つの文を指す道順。AIが項目を足したり並べ替えたりしても、同じ文を探し直せる。VS Codeには触らない */

/** リストの中の1つ。by がなければ、その文そのものが目印になる */
export interface ItemPart {
  index: number;
  by?: string | number;
  value?: unknown;
}

export type TextPath = (string | number | ItemPart)[];

interface Spot {
  holder: any;
  key: string | number;
  isExpected: boolean;
}

/** リストの中の1つを、並び順と、変わりにくい項目の両方で指す */
export const itemAt = (index: number, item: any, by?: string | number): ItemPart => (by === undefined ? { index } : { index, by, value: item[by] });

const isItem = (part: TextPath[number] | undefined): part is ItemPart => typeof part === "object";

const textIn = ({ holder, key }: Spot): unknown => holder[key];

/** 文の入っている場所。before と同じ文を優先し、なければ、今その場所にある文を返す */
export function findSpot(data: unknown, path: TextPath, before: string): Spot | undefined {
  const spots = spotsIn(data, path, true).filter((spot) => typeof textIn(spot) === "string");
  const same = spots.filter((spot) => textIn(spot) === before);
  const expected = spots.find((spot) => spot.isExpected);
  const lastItem = path.filter(isItem).at(-1);
  if (lastItem && lastItem.by === undefined) return same.find((spot) => spot.isExpected) ?? same[0] ?? expected;
  return same.find((spot) => spot.isExpected) ?? expected ?? (same.length === 1 ? same[0] : undefined);
}

function spotsIn(node: any, [part, ...rest]: TextPath, isExpected: boolean): Spot[] {
  if (node === null || typeof node !== "object") return [];
  if (isItem(part)) return inOrder(node, part.index).flatMap(([index, item]) => spotsIn(item, rest, isExpected && isNamed(part, index, item)));
  return rest.length ? spotsIn(node[part], rest, isExpected) : [{ holder: node, key: part, isExpected }];
}

const isNamed = (part: ItemPart, index: number, item: any): boolean => (part.by === undefined ? index === part.index : item?.[part.by] === part.value);

/** 同じ目印のものが2つ以上あるときのために、元の位置を先にする */
function inOrder(items: unknown, first: number): [number, unknown][] {
  if (!Array.isArray(items)) return [];
  const pairs = items.map((item, index): [number, unknown] => [index, item]);
  return [...pairs.filter(([index]) => index === first), ...pairs.filter(([index]) => index !== first)];
}

/** 1つの文の書き換え。同じ説明が複数の場所に入っていれば、paths に全部を並べる */
export interface TextChange {
  paths: TextPath[];
  before: string;
  after: string;
}

export type Applied = { kind: "できた" } | { kind: "違う"; current: string } | { kind: "ない" };

/** data を直接書き換える。1つでも文が違っていれば、何も変えない */
export function applyChange(data: unknown, { paths, before, after }: TextChange): Applied {
  const spots = paths.flatMap((path) => findSpot(data, path, before) ?? []);
  const different = spots.find((spot) => textIn(spot) !== before);
  if (!spots.length) return { kind: "ない" };
  if (different) return { kind: "違う", current: textIn(different) as string };
  spots.forEach(({ holder, key }) => (holder[key] = after));
  return { kind: "できた" };
}
