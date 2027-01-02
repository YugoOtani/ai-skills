/** 複数行の依頼文を、ファイルに置く。VS Codeには触らない */
import * as fs from "node:fs";
import * as path from "node:path";

const FOLDER = [".ai", "ui", "requests"];

/** 1行の依頼はそのまま、複数行ならファイルに保存して、その場所を返す */
export function requestTarget(root: string, request: string, now: Date): string {
  // 1行の依頼文は、ファイルに置かずにそのまま使う
  const text = request.trim();
  if (!/[\r\n]/.test(text)) return text;

  // 複数行の依頼文を、日時を名前にしたファイルに残す
  const name = `${stamp(now)}.md`;
  fs.mkdirSync(path.join(root, ...FOLDER), { recursive: true });
  fs.writeFileSync(path.join(root, ...FOLDER, name), `${text}\n`);

  // ターミナルに1行で入れられるように、依頼文をファイルの場所で表す
  return `${[...FOLDER, name].join("/")} の依頼`;
}

function stamp(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(two).join("");
  return `${day}-${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("")}`;
}
