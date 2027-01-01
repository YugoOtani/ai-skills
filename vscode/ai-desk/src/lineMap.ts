/** 元のファイルの行が、今のファイルの何行目にあるか。VS Codeには触らない */

/** 違いがこれより多いファイルは、書き直されたとみなし、1つだけの文だけを探す */
const MAX_EDITS = 1000;

type Pair = [before: number, now: number];

/** 行番号は1始まり */
export class LineMap {
  private readonly moved: Map<number, number>;
  private readonly from: string[];
  private readonly to: string[];

  constructor(before: string[], now: string[]) {
    this.from = before.map(trimmed);
    this.to = now.map(trimmed);
    this.moved = new Map([...uniquePairs(this.from, this.to), ...keptPairs(this.from, this.to)].map(([a, b]) => [a + 1, b + 1]));
  }

  lineNow(line: number): number | undefined {
    return this.moved.get(line);
  }

  /** 1行も変わっていない範囲が、今ある場所 */
  wholeNow(start: number, end: number): [number, number] | undefined {
    const isWhole = Array.from({ length: end - start + 1 }, (_, offset) => this.lineNow(start + offset)).every((line) => line !== undefined);
    return isWhole ? (this.sameBlock(start, end) ?? this.rangeNow(start, end)) : undefined;
  }

  /** 同じ文が続く所では、突き合わせが隣の文にまたがることがある。先頭から同じ文が並んでいれば、そこにする */
  private sameBlock(start: number, end: number): [number, number] | undefined {
    const first = this.lineNow(start)!;
    const isSame = this.from.slice(start - 1, end).every((text, offset) => this.to[first - 1 + offset] === text);
    return isSame ? [first, first + end - start] : undefined;
  }

  /** 範囲のうち、残っている行が今ある範囲 */
  rangeNow(start: number, end: number): [number, number] | undefined {
    const lines = Array.from({ length: end - start + 1 }, (_, offset) => this.lineNow(start + offset)).filter((line) => line !== undefined);
    return lines.length ? [Math.min(...lines), Math.max(...lines)] : undefined;
  }
}

const trimmed = (line: string): string => line.trim();

/** 元のファイルが手元にないときに、文だけで探す。見つからないか、どれか決められなければ undefined */
export function findBlock(lines: string[], block: string, near: number): number | undefined {
  const wanted = block.trim().split(/\r?\n/).map(trimmed);
  const isAt = (line: number) => wanted.every((text, offset) => lines[line - 1 + offset]?.trim() === text);
  const found = lines.map((_, index) => index + 1).filter(isAt);
  if (!wanted[0]) return undefined;
  return found.includes(near) ? near : found.length === 1 ? found[0] : undefined;
}

/** 両方に1回だけ出てくる文。場所を移した行を見つける */
function uniquePairs(before: string[], now: string[]): Pair[] {
  const places = onlyPlaces(now);
  return [...onlyPlaces(before)].filter(([text]) => text && places.has(text)).map(([text, index]) => [index, places.get(text)!]);
}

function onlyPlaces(lines: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  lines.forEach((text) => counts.set(text, (counts.get(text) ?? 0) + 1));
  return new Map(lines.map((text, index) => [text, index] as const).filter(([text]) => counts.get(text) === 1));
}

/** 順番を変えずに残っている行。前後の同じ部分を除いてから、間を突き合わせる */
function keptPairs(before: string[], now: string[]): Pair[] {
  const shorter = Math.min(before.length, now.length);
  const head = countWhile(shorter, (index) => before[index] === now[index]);
  const tail = countWhile(shorter - head, (index) => before[before.length - 1 - index] === now[now.length - 1 - index]);
  const middle = commonPairs(before.slice(head, before.length - tail), now.slice(head, now.length - tail));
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

/** Myersの差分。reached[k] は、斜めの線 k（元の位置 - 今の位置）で一番先まで進んだ元の位置 */
function commonPairs(before: string[], now: string[]): Pair[] {
  const history: Map<number, number>[] = [];
  let reached = new Map<number, number>([[1, 0]]);
  for (let edits = 0; edits <= Math.min(before.length + now.length, MAX_EDITS); edits++) {
    history.push(reached);
    reached = new Map(reached);
    for (let k = -edits; k <= edits; k += 2) {
      const end = slide(before, now, startOn(k, edits, reached), k);
      reached.set(k, end);
      if (end >= before.length && end - k >= now.length) return traceBack(history, before.length, now.length);
    }
  }
  return [];
}

/** k の線に、1行足すか1行消すかして入る位置。先まで進んでいるほうから入る */
function startOn(k: number, edits: number, reached: Map<number, number>): number {
  const [left, right] = [reached.get(k - 1) ?? -1, reached.get(k + 1) ?? -1];
  return k === -edits || (k !== edits && left < right) ? right : left + 1;
}

function slide(before: string[], now: string[], start: number, k: number): number {
  let position = start;
  while (position < before.length && position - k < now.length && before[position] === now[position - k]) position++;
  return position;
}

function traceBack(history: Map<number, number>[], beforeEnd: number, nowEnd: number): Pair[] {
  const pairs: Pair[] = [];
  let [a, b] = [beforeEnd, nowEnd];
  for (let edits = history.length - 1; edits >= 0; edits--) {
    const start = startOn(a - b, edits, history[edits]);
    const k = a - b;
    while (a > start && b > 0) pairs.push([--a, --b]);
    const isAdded = k === -edits || (k !== edits && (history[edits].get(k - 1) ?? -1) < (history[edits].get(k + 1) ?? -1));
    if (isAdded) b--;
    else a--;
  }
  return pairs;
}
