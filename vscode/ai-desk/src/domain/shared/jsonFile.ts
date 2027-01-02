/** JSONと文のファイルの読み書き。VS Codeには触らない */
import * as fs from "node:fs";
import * as path from "node:path";

const INDENT = 1;

/** ファイルがなければ undefined */
export function readText(file: string): string | undefined {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
}

/** ファイルがなければ undefined */
export function readJson(file: string): any {
  const text = readText(file);
  return text === undefined ? undefined : JSON.parse(text);
}

export const jsonText = (data: unknown): string => `${JSON.stringify(data, null, INDENT)}\n`;

export const writeJson = (file: string, data: unknown): void => writeText(file, jsonText(data));

/** 文をファイルに保存する。フォルダがなければ作る */
export function writeText(file: string, text: string): void {
  // 書きかけの中身が読まれないように、一時ファイルに書き終えてから本物と置き換える
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.tmp`;
  fs.writeFileSync(draft, text);
  fs.renameSync(draft, file);
}
