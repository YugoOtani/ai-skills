/** 元のファイルの行が、今のファイルの何行目にあるか。VS Codeには触らない */
import { keptPairs, uniquePairs } from "./lineDiff";

/** 行番号は1始まり */
export class LineMap {
  private readonly moved: Map<number, number>;
  private readonly from: string[];
  private readonly to: string[];

  constructor(before: string[], now: string[]) {
    // 字下げだけが違う行を、同じ行とみなす
    this.from = before.map(trimmed);
    this.to = now.map(trimmed);

    // 元のファイルの各行が、今のファイルの何行目にあるかを決める。別の場所へ移った行は、同じ文が1つだけのときに限る
    this.moved = new Map([...uniquePairs(this.from, this.to), ...keptPairs(this.from, this.to)].map(([a, b]) => [a + 1, b + 1]));
  }

  lineNow(line: number): number | undefined {
    return this.moved.get(line);
  }

  /** 1行も変わっていない範囲が、今ある場所 */
  wholeNow(start: number, end: number): [number, number] | undefined {
    const isWhole = this.linesNow(start, end).every((line) => line !== undefined);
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
    const lines = this.linesNow(start, end).filter((line) => line !== undefined);
    return lines.length ? [Math.min(...lines), Math.max(...lines)] : undefined;
  }

  private linesNow(start: number, end: number): (number | undefined)[] {
    return Array.from({ length: end - start + 1 }, (_, offset) => this.lineNow(start + offset));
  }
}

const trimmed = (line: string): string => line.trim();

/** 元のファイルが手元にないときに、文だけで探す。見つからないか、どれか決められなければ undefined */
export function findBlock(lines: string[], block: string, near: number): number | undefined {
  // 探しているコードと同じ文が並ぶ場所を、字下げの違いを無視して、ファイル全体から見つける
  const wanted = block.trim().split(/\r?\n/).map(trimmed);
  const isAt = (line: number) => wanted.every((text, offset) => lines[line - 1 + offset]?.trim() === text);
  const found = lines.map((_, index) => index + 1).filter(isAt);

  // 空のコードは、場所を決められないものとする
  if (!wanted[0]) return undefined;

  // 元の行番号にあるコードを優先する。元の行番号になければ、ファイルに1か所だけあるときに限って場所を決める
  return found.includes(near) ? near : found.length === 1 ? found[0] : undefined;
}
