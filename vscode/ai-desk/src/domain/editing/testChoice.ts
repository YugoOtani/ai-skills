/** テスト観点の選んだ案を、仕様のJSONに書く。VS Codeには触らない */
import { readJson, writeJson } from "../shared/jsonFile";

/** 保存のたびに読み直し、選んだところだけを書き換える。観点が変わっていたら、書かずに false を返す */
export function saveChoice(file: string, viewpoint: string, choice: string): boolean {
  // 利用者が選んだ案が、今の仕様のテスト観点にもう残っていなければ、保存しない
  const spec = readJson(file);
  const target = spec?.テスト観点?.find((candidate: any) => candidate.観点 === viewpoint);
  if (!target?.選択肢?.some(([name]: [string]) => name === choice)) return false;

  // 利用者が選んだ案を、テスト観点の答えとして仕様に残す
  target.選んだ案 = choice;
  writeJson(file, spec);
  return true;
}
