/** 書き換えを検査するための、成果物の写し。VS Codeには触らない */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readText, writeText } from "../shared/jsonFile";

export class EditDraft {
  /** 読んだときの中身。入れ替える前に、変わっていないかを確かめる */
  private readonly originals = new Map<string, string>();
  /** 本物のファイルから、写しのファイルへ。検査に通ったあとで入れ替える */
  private readonly results = new Map<string, string>();

  private constructor(private readonly folder: string) {}

  /** 写しは、終わったら消す */
  static async use<T>(action: (draft: EditDraft) => Promise<T>): Promise<T> {
    // 本物の成果物に触れずに書き換えを試せる、一時フォルダを用意する
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-edit-"));

    // 書き換えの結果にかかわらず、終わったら一時フォルダを消す
    try {
      return await action(new EditDraft(folder));
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }

  /** 本物と同じ名前で置く。仕様とタスクは同じ名前なので、フォルダも付ける */
  pathOf(original: string): string {
    return path.join(this.folderOf(path.dirname(original)), path.basename(original));
  }

  folderOf(original: string): string {
    return path.join(this.folder, path.basename(original));
  }

  /** 写して、中身を返す。本物がなければ undefined */
  copyIn(original: string): any {
    // 本物のファイルがなければ、写しを作らない
    const text = readText(original);
    if (text === undefined) return undefined;

    // 保存する前に本物が変わったことに気づけるように、写した時点の中身を控える
    this.originals.set(original, text);

    // 本物の写しを作り、検査に通ったときに本物と入れ替わるようにする
    this.replaceLater(original, this.pathOf(original));
    writeText(this.pathOf(original), text);
    return JSON.parse(text);
  }

  /** もう写したものは、書き換えが入っているので写し直さない */
  copyMissing(original: string): void {
    if (!this.originals.has(original)) this.copyIn(original);
  }

  replaceLater(original: string, made: string): void {
    this.results.set(original, made);
  }

  /** 写したあとに、本物が変わったか */
  get isOutdated(): boolean {
    return [...this.originals].some(([original, text]) => readText(original) !== text);
  }

  replaceOriginals(): void {
    const made = [...this.results].filter(([, file]) => fs.existsSync(file));
    made.forEach(([original, file]) => writeText(original, readText(file)!));
  }
}
