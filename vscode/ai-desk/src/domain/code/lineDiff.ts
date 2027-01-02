/** 2つの文の並びで、同じ行の組を見つける。位置は0始まり。VS Codeには触らない */

/** 違いがこれより多いファイルは、書き直されたとみなし、1つだけの文だけを探す */
const MAX_EDITS = 1000;

export type Pair = [before: number, now: number];

/** 斜めの線 k（元の位置 - 今の位置）ごとの、一番先まで進んだ元の位置 */
type Reached = Map<number, number>;

/** 両方に1回だけ出てくる文。場所を移した行を見つける */
export function uniquePairs(before: string[], now: string[]): Pair[] {
  const places = onlyPlaces(now);
  return [...onlyPlaces(before)].filter(([text]) => text && places.has(text)).map(([text, index]) => [index, places.get(text)!]);
}

function onlyPlaces(lines: string[]): Map<string, number> {
  // 同じ文の行が、ファイルに何回出てくるかを数える
  const counts = new Map<string, number>();
  lines.forEach((text) => counts.set(text, (counts.get(text) ?? 0) + 1));

  // ファイルに1回だけ出てくる文の、行の位置を求める
  return new Map(lines.map((text, index) => [text, index] as const).filter(([text]) => counts.get(text) === 1));
}

/** 順番を変えずに残っている行。前後の同じ部分を除いてから、間を突き合わせる */
export function keptPairs(before: string[], now: string[]): Pair[] {
  // 変更前と変更後で、ファイルの先頭と末尾にある変わっていない部分を見つける
  const shorter = Math.min(before.length, now.length);
  const head = countWhile(shorter, (index) => before[index] === now[index]);
  const tail = countWhile(shorter - head, (index) => before[before.length - 1 - index] === now[now.length - 1 - index]);

  // 先頭と末尾に挟まれた部分で、順番を変えずに残っている行を見つける
  const middle = commonPairs(before.slice(head, before.length - tail), now.slice(head, now.length - tail));

  // ファイル全体の位置で、残っている行の組を表す
  return [
    ...range(head).map((index): Pair => [index, index]),
    ...middle.map(([a, b]): Pair => [a + head, b + head]),
    ...range(tail).map((index): Pair => [before.length - 1 - index, now.length - 1 - index]),
  ];
}

const range = (length: number): number[] => Array.from({ length }, (_, index) => index);

function countWhile(limit: number, isSame: (index: number) => boolean): number {
  const end = range(limit).findIndex((index) => !isSame(index));
  return end < 0 ? limit : end;
}

// ---- Myersの差分 ----
function commonPairs(before: string[], now: string[]): Pair[] {
  // 変更前を変更後に変える最小の編集を、編集の数を増やしながら探す
  const history: Reached[] = [];
  let reached: Reached = new Map([[1, 0]]);
  for (let edits = 0; edits <= Math.min(before.length + now.length, MAX_EDITS); edits++) {
    history.push(reached);
    reached = advance(before, now, edits, reached);

    // 両方の終わりに届く編集が見つかったら、その編集で残る行の組を返す
    if (isAtEnd(reached, before.length, now.length)) return traceBack(history, before.length, now.length);
  }

  // 編集の数が上限を超えるファイルでは、変更前の行が変更後に1つも残っていないとみなす
  return [];
}

/** 違いを1つ増やして、どの線でも進めるところまで進む */
function advance(before: string[], now: string[], edits: number, previous: Reached): Reached {
  const reached = new Map(previous);
  for (let k = -edits; k <= edits; k += 2) reached.set(k, slide(before, now, startOn(k, edits, reached), k));
  return reached;
}

/** 両方の終わりに着いたか。終わりを通る線は1本だけ */
const isAtEnd = (reached: Reached, beforeEnd: number, nowEnd: number): boolean => (reached.get(beforeEnd - nowEnd) ?? -1) >= beforeEnd;

/** k の線に、1行足すか1行消すかして入る位置 */
const startOn = (k: number, edits: number, reached: Reached): number => (isAdded(k, edits, reached) ? positionOn(k + 1, reached) : positionOn(k - 1, reached) + 1);

/** k の線に、1行足して入るか。先まで進んでいるほうから入る */
const isAdded = (k: number, edits: number, reached: Reached): boolean => k === -edits || (k !== edits && positionOn(k - 1, reached) < positionOn(k + 1, reached));

const positionOn = (k: number, reached: Reached): number => reached.get(k) ?? -1;

function slide(before: string[], now: string[], start: number, k: number): number {
  let position = start;
  while (position < before.length && position - k < now.length && before[position] === now[position - k]) position++;
  return position;
}

function traceBack(history: Reached[], beforeEnd: number, nowEnd: number): Pair[] {
  // 見つかった最小の編集を、ファイルの終わりから先頭へたどる
  const pairs: Pair[] = [];
  let [a, b] = [beforeEnd, nowEnd];
  for (let edits = history.length - 1; edits >= 0; edits--) {
    // 編集の間にある、変わっていない行の組を集める
    const k = a - b;
    const start = startOn(k, edits, history[edits]);
    while (a > start && b > 0) pairs.push([--a, --b]);

    // 足した行か消した行を1つさかのぼる
    if (isAdded(k, edits, history[edits])) b--;
    else a--;
  }
  return pairs;
}
