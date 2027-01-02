/** .ai/ の中の、ファイルの場所と名前。VS Codeには触らない */
import * as fs from "node:fs";
import * as path from "node:path";

const AI_FOLDER = ".ai";
const JSON_SUFFIX = ".json";
const PLAN_FILE = "plan.json";
const ONBOARDING_FILE = `onboarding${JSON_SUFFIX}`;
const UNRELATED_FILE = /\.(html|md|tmp)$/;
const PLAN_NUMBER = /^(.+)-(\d+)$/;

/** .ai/ の中の、変わったファイルが関わるもの */
export type Change = { kind: "全部" } | { kind: "記録" } | { kind: "機能"; name: string } | { kind: "関係ない" };

const EVERYTHING: Change = { kind: "全部" };
const RECORDS: Change = { kind: "記録" };
const UNRELATED: Change = { kind: "関係ない" };

export class AiFolder {
  constructor(private readonly root: string) {}

  get exists(): boolean {
    return fs.existsSync(this.inAi());
  }

  inAi(...parts: string[]): string {
    return path.join(this.root, AI_FOLDER, ...parts);
  }

  // ---- ファイルの場所 ----
  get onboardingFile(): string {
    return this.inAi("docs", ONBOARDING_FILE);
  }

  get recordFile(): string {
    return this.inAi("ui", "state.json");
  }

  specFile(feature: string): string {
    return this.inAi("docs", "specs", feature + JSON_SUFFIX);
  }

  tasksFile(feature: string): string {
    return this.inAi("docs", "tasks", feature + JSON_SUFFIX);
  }

  basedOnFile(feature: string): string {
    return this.inAi("ui", "based-on", feature + JSON_SUFFIX);
  }

  /** name は機能の名前。リポジトリの解説の分は、解説の名前で呼ぶ */
  notesFile(name: string): string {
    return this.inAi("ui", "notes", name + JSON_SUFFIX);
  }

  /** name は機能の名前。リポジトリの解説の分は、解説の名前で呼ぶ */
  commentsFile(name: string): string {
    return this.inAi("ui", "comments", name + JSON_SUFFIX);
  }

  // ---- 機能の名前 ----
  get featureNames(): string[] {
    const planNames = this.planFolders().map((folder) => this.featureOfPlan(folder));
    return [...new Set([...this.documentNames(), ...planNames])].sort((a, b) => a.localeCompare(b, "ja"));
  }

  /** 番号が一番大きい計画のフォルダ */
  newestPlan(feature: string): string | undefined {
    // 計画を作り直した順番を、フォルダ名の末尾の数字で決める。数字のない計画を最初とする
    const numberOf = (folder: string) => (folder === feature ? 0 : Number(PLAN_NUMBER.exec(folder)?.[2]));

    // 同じ機能の計画のうち、最後に作り直した計画だけを有効にする
    const folders = this.planFolders().filter((folder) => this.featureOfPlan(folder) === feature);
    const newest = folders.sort((a, b) => numberOf(b) - numberOf(a))[0];
    return newest && this.inAi("plans", newest);
  }

  /** 末尾の数字は作り直した計画の印。ただし、その名前の仕様かタスクがあれば、別の機能 */
  private featureOfPlan(folder: string): string {
    const numbered = PLAN_NUMBER.exec(folder);
    return numbered && !this.documentNames().includes(folder) ? numbered[1] : folder;
  }

  private planFolders(): string[] {
    return namesIn(this.inAi("plans")).filter((name) => fs.existsSync(this.inAi("plans", name, PLAN_FILE)));
  }

  /** 仕様かタスクがある機能 */
  private documentNames(): string[] {
    return [...this.jsonNames("specs"), ...this.jsonNames("tasks")];
  }

  private jsonNames(folder: string): string[] {
    return namesIn(this.inAi("docs", folder)).filter((name) => name.endsWith(JSON_SUFFIX)).map(withoutSuffix);
  }

  // ---- ファイルの変化 ----
  /** 変わったファイルから、読み直すものを決める */
  changeOf(file: string): Change {
    // HTMLやMarkdownや書きかけのファイルが変わっても、成果物を読み直さない
    if (UNRELATED_FILE.test(file)) return UNRELATED;

    // フォルダごと変わったときは、すべての成果物を読み直しの対象にする
    const parts = path.relative(this.inAi(), file).split(path.sep);
    if (isWholeFolder(parts)) return EVERYTHING;

    // 変わったファイルの置き場所から、読み直す対象を、拡張の記録か1つの機能に絞る
    const [top, second] = parts;
    if (top === "ui") return RECORDS;
    if (top === "plans") return { kind: "機能", name: this.featureOfPlan(second) };
    return top === "docs" ? documentChange(parts) : UNRELATED;
  }
}

/** フォルダごと消えたときは、フォルダだけが届く */
function isWholeFolder([top, second, third]: string[]): boolean {
  if (top === "docs") return !third && !second?.endsWith(JSON_SUFFIX);
  return !top || (top === "plans" && !second);
}

function documentChange([, second, third]: string[]): Change {
  // リポジトリの解説が変わったときは、すべての成果物を読み直しの対象にする
  if (second === ONBOARDING_FILE) return EVERYTHING;

  // 仕様かタスクのファイルが変わったときは、その機能だけを読み直しの対象にする
  const isFeature = (second === "specs" || second === "tasks") && Boolean(third);
  return isFeature ? { kind: "機能", name: withoutSuffix(third) } : UNRELATED;
}

const withoutSuffix = (file: string): string => path.basename(file, JSON_SUFFIX);

/** フォルダがなければ、空とみなす */
const namesIn = (folder: string): string[] => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
