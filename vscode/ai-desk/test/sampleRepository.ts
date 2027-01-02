/** 付属の見本を .ai/ に並べたリポジトリ。見本のコードはコミットし、その番号をJSONに入れる */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { TestContext } from "node:test";
import { ArtifactStore } from "../src/domain/artifacts/artifactStore";
import { readJson, writeJson } from "../src/domain/shared/jsonFile";

export const SKILLS = path.resolve(__dirname, "../../../../plugins/my-skills/skills");
export const FEATURE = "見本";
const EXAMPLES = path.join(SKILLS, "taskify/examples");

export const git = (folder: string, ...args: string[]): string =>
  execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { encoding: "utf8" }).trim();

export function sampleStore(t: TestContext): ArtifactStore {
  // 見本のコードだけを、一時フォルダのリポジトリにコミットする
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-desk-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(EXAMPLES, "repo"), root, { recursive: true });
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "始め");

  // 見本の成果物を、本物のコミットの番号に替えて並べる
  const store = new ArtifactStore(root, { python: "python3", skills: SKILLS });
  const commit = git(root, "rev-parse", "--short", "HEAD");
  const files: [string, string][] = [["onboarding", store.files.onboardingFile], ["spec", store.files.specFile(FEATURE)], ["tasks", store.files.tasksFile(FEATURE)]];
  files.forEach(([name, file]) => writeJson(file, { ...readJson(path.join(EXAMPLES, `${name}.json`)), コミット: commit }));
  return store;
}
