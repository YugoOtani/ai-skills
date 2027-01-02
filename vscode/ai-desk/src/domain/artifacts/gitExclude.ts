/** .ai/ を、リポジトリの .gitignore を変えずに、Gitの対象から外す */
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const PATTERN = ".ai/";

export async function excludeAiFolder(root: string): Promise<void> {
  // Gitのリポジトリでないか、.ai/ がすでにGitの対象から外れていれば、何も変えない
  const file = await excludeFileOf(root);
  if (!file || (await isIgnored(root))) return;

  // リポジトリの info/exclude に .ai/ を足し、もとからある指定はそのまま残す
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const separator = before && !before.endsWith("\n") ? "\n" : "";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${separator}${PATTERN}\n`);
}

/** Gitのリポジトリでなければ undefined */
async function excludeFileOf(root: string): Promise<string | undefined> {
  return run("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: root }).then(({ stdout }) => path.resolve(root, stdout.trim()), () => undefined);
}

async function isIgnored(root: string): Promise<boolean> {
  return run("git", ["check-ignore", "-q", PATTERN], { cwd: root }).then(() => true, () => false);
}
