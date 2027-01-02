/** コミットの時点のファイルを読む。VS Codeには触らない */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const runFile = promisify(execFile);

/** コミットの時点の、1つのファイル */
export interface CommittedFile {
  work: string;
  revision: string;
  file: string;
}

/** その時点にないファイルは、空にする */
export async function readCommitted({ work, revision, file }: CommittedFile): Promise<string> {
  const { stdout: listed } = await runFile("git", ["-C", work, "ls-tree", "--name-only", revision, "--", file]);
  if (!listed.trim()) return "";
  const { stdout } = await runFile("git", ["-C", work, "show", `${revision}:${file}`], { maxBuffer: MAX_FILE_BYTES });
  return stdout;
}

const loaded = new Map<string, Promise<string[]>>();

/** コミットの中身は変わらないので、1回だけ読む。読めなければ空にし、次にまた試す */
export function committedLines(base: CommittedFile): Promise<string[]> {
  const key = JSON.stringify([base.work, base.revision, base.file]);
  const lines = loaded.get(key) ?? readCommitted(base).then((text) => text.split("\n"));
  loaded.set(key, lines);
  return lines.catch(() => {
    loaded.delete(key);
    return [];
  });
}
