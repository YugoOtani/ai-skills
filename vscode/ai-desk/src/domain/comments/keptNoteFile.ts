/** 「残して」と頼んだ質問と答え(.ai/ui/notes/)。VS Codeには触らない */
import { CodePlace, parsePlace } from "../code/codePlace";
import { readJson, writeJson } from "../shared/jsonFile";

export interface KeptNote {
  場所: string;
  文: string;
  問い: string;
  答え: string;
}

/** 成果物の画面の、番号などで分けた1か所に付く質問 */
export interface PlacedNote {
  key: string;
  note: KeptNote;
}

const FIELDS = ["場所", "文", "問い", "答え"] as const;
const PLAN_CODE = "計画の ";
const ONE_LINE = /^(.+):(\d+)$/;

const isNote = (item: any): item is KeptNote => FIELDS.every((field) => typeof item?.[field] === "string");
const isSame = (one: KeptNote, other: KeptNote): boolean => FIELDS.every((field) => one[field] === other[field]);

/** AIが書くファイルなので、読めないものは飛ばす */
export function readNotes(file: string): KeptNote[] {
  try {
    const notes = readJson(file);
    return Array.isArray(notes) ? notes.filter(isNote) : [];
  } catch {
    return [];
  }
}

/** ほかの質問は、読めないものも含めてそのまま残す */
export function removeNote(file: string, note: KeptNote): void {
  const notes: unknown[] = readJson(file) ?? [];
  writeJson(file, notes.filter((item) => !isNote(item) || !isSame(item, note)));
}

/** screen は「仕様」「計画「型」の」のような、画面の呼び名 */
export function notesOn(screen: string, feature: string, notes: KeptNote[]): PlacedNote[] {
  // 質問の場所から、先頭に付いている機能の名前を除く
  const places = notes.map((note) => ({ note, place: withoutFeature(note.場所, feature) }));

  // 指定された画面に付いた質問に絞り、画面のどの番号や矢印に付くかを決める
  return places.filter(({ place }) => place === screen || place.startsWith(`${screen} `)).map(({ note, place }) => ({ key: place.slice(screen.length).trim(), note }));
}

/** コードに付いた質問の場所。isPlan は、計画の差分について聞いたもの */
export function codePlaceOf(note: KeptNote, feature: string): (CodePlace & { isPlan: boolean }) | undefined {
  // 質問が、計画の差分と今のコードのどちらに付いたものかを見分ける
  const place = withoutFeature(note.場所, feature);
  const isPlan = place.startsWith(PLAN_CODE);

  // 質問が付いたファイルと行を求める。コードの場所として読めなければ、コードの質問とみなさない
  const found = parseLines(isPlan ? place.slice(PLAN_CODE.length) : place);
  return found && { ...found, isPlan };
}

function parseLines(text: string): CodePlace | undefined {
  const line = ONE_LINE.exec(text);
  return line ? { file: line[1], start: Number(line[2]), end: Number(line[2]) } : parsePlace(text);
}

/** ターミナルに入る文のとおり、機能の名前が付いていても読む */
function withoutFeature(place: string, feature: string): string {
  const prefix = `${feature} の`;
  return place.startsWith(prefix) ? place.slice(prefix.length) : place;
}
