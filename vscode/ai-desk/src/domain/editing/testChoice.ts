/** テスト観点の選んだ案を、仕様のJSONに書く。VS Codeには触らない */
import { readJson, writeJson } from "../shared/jsonFile";

/** 保存のたびに読み直し、選んだところだけを書き換える。観点が変わっていたら、書かずに false を返す */
export function saveChoice(file: string, viewpoint: string, choice: string): boolean {
  const spec = readJson(file);
  const target = spec?.テスト観点?.find((candidate: any) => candidate.観点 === viewpoint);
  if (!target?.選択肢?.some(([name]: [string]) => name === choice)) return false;
  target.選んだ案 = choice;
  writeJson(file, spec);
  return true;
}
