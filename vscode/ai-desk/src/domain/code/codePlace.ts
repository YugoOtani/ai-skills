/** コードの中の範囲と、「ファイル:開始-終了」の書き方。VS Codeには触らない */

/** 行は1始まり */
export interface CodePlace {
  file: string;
  start: number;
  end: number;
}

const PLACE = /^(.+):(\d+)-(\d+)$/;

export function parsePlace(text: string): CodePlace | undefined {
  const found = PLACE.exec(text);
  return found ? { file: found[1], start: Number(found[2]), end: Number(found[3]) } : undefined;
}

export const codePlace = (file: string, start: number, end: number): string => `${file}:${start === end ? start : `${start}-${end}`}`;
