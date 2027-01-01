/** .ai/ を読み、スキルの検査を呼び、最後に正しかった内容を持つ。VS Codeには触らない */
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Comment, readComments } from "./comments";
import { KeptNote, readNotes } from "./keptNotes";
import { readJson, SeenRecord } from "./record";
import { SourceName } from "./screens";

const AI_FOLDER = ".ai";
const JSON_SUFFIX = ".json";
const PLAN_FILE = "plan.json";
const UNRELATED_FILE = /\.(html|md|tmp)$/;
const PLAN_NUMBER = /^(.+)-(\d+)$/;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** 成果物1つ分。検査に通らない間は、data に前の内容を残す */
export interface Source {
  exists: boolean;
  data?: any;
  problems: string[];
}

export type Answers = Record<string, string>;

export interface Feature {
  name: string;
  sources: Record<SourceName, Source>;
  basedOn: Record<string, Answers>;
  comments: Comment[];
}

export interface Tools {
  python: string;
  skills: string;
}

const MISSING: Source = { exists: false, problems: [] };

/** .ai/ の中の、変わったファイルが関わるもの */
export type Change = { kind: "全部" } | { kind: "記録" } | { kind: "機能"; name: string } | { kind: "関係ない" };

export class Store {
  readonly record: SeenRecord;
  onboarding: Source = MISSING;
  private readonly features = new Map<string, Feature>();
  /** 遅れて終わった古い読み込みで、新しい結果を上書きしない */
  private readonly latestLoad = new Map<string, number>();
  private readonly loading = new Map<string, Promise<void>>();
  private loadCount = 0;

  constructor(readonly root: string, private readonly tools: Tools) {
    this.record = new SeenRecord(this.inAi("ui", "state.json"));
  }

  get names(): string[] {
    const planNames = this.planFolders().map((folder) => this.featureOfPlan(folder));
    return [...new Set([...this.jsonNames("specs"), ...this.jsonNames("tasks"), ...planNames])].sort((a, b) => a.localeCompare(b, "ja"));
  }

  feature(name: string): Feature | undefined {
    return this.features.get(name);
  }

  /** 画面に出す名前。仕様がまだなければ、ファイル名を使う */
  titleOf(name: string): string {
    return this.features.get(name)?.sources.仕様.data?.機能 ?? name;
  }

  async loadAll(first?: string): Promise<void> {
    const names = this.names;
    this.forgetExcept(names);
    if (first && names.includes(first)) await this.load(first);
    await this.loadOnboarding();
    for (const name of names.filter((candidate) => candidate !== first)) await this.load(name);
  }

  /** 計画は読むのに時間がかかるので、仕様とタスクを先に使えるようにして onDocuments で知らせる */
  load(name: string, onDocuments: () => void = () => {}): Promise<void> {
    const loading = this.loadSources(name, onDocuments);
    this.loading.set(name, loading);
    return loading;
  }

  private async loadSources(name: string, onDocuments: () => void): Promise<void> {
    const isLatest = this.beginLoad(name);
    const before = this.features.get(name)?.sources;
    const planLoading = this.loadPlan(name, before?.計画);
    const [spec, tasks] = await Promise.all([this.loadSpec(name, before?.仕様), this.loadTasks(name, before?.タスク)]);
    if (!isLatest()) return;
    const documents = { 仕様: spec, タスク: blameSpec(spec, tasks, before?.タスク) };
    this.put(name, { ...documents, 計画: before?.計画 ?? MISSING });
    onDocuments();
    const plan = await planLoading;
    if (isLatest()) this.put(name, { ...documents, 計画: blameSpec(spec, plan, before?.計画) });
  }

  private put(name: string, sources: Feature["sources"]): void {
    if (this.names.includes(name)) this.features.set(name, { name, sources, basedOn: this.readBasedOn(name), comments: this.commentsOf(name) });
    else this.features.delete(name);
  }

  /** 書き換えたあとに呼ぶ。解説の用語は、仕様とタスクの検査にも使うが、そちらはファイルの変化で読み直す */
  async reload(feature: string | undefined): Promise<void> {
    if (feature === undefined) return this.loadOnboarding();
    void this.load(feature);
    await this.settled(feature);
  }

  /** ファイルの変化で別の読み込みが始まると、先の結果は捨てられる。最後の読み込みまで待つ */
  private async settled(name: string): Promise<void> {
    const last = this.loading.get(name);
    await last;
    if (last !== this.loading.get(name)) await this.settled(name);
  }

  /** 断片をリポジトリに当てるか、外す。できなければ、理由を投げる */
  async moveSteps(operation: "adopt" | "withdraw", feature: string, keys: string[]): Promise<void> {
    await this.runSkill("plan-impl/scripts/review.py", [operation, this.newestPlan(feature)!, ...keys]);
  }

  /** 控えとコメントを読み直す */
  refreshRecords(): void {
    this.features.forEach((feature) => Object.assign(feature, { basedOn: this.readBasedOn(feature.name), comments: this.commentsOf(feature.name) }));
  }

  /** 変わったファイルから、読み直すものを決める。フォルダごと消えたときは、フォルダだけが届く */
  changeOf(file: string): Change {
    if (UNRELATED_FILE.test(file)) return { kind: "関係ない" };
    const [top, second, third] = path.relative(this.inAi(), file).split(path.sep);
    const isWholeFolder = !top || (top === "plans" && !second) || (top === "docs" && !third && !second?.endsWith(JSON_SUFFIX));
    if (isWholeFolder) return { kind: "全部" };
    if (top === "ui") return { kind: "記録" };
    if (top === "plans" && second) return { kind: "機能", name: this.featureOfPlan(second) };
    if (top === "docs" && second === `onboarding${JSON_SUFFIX}`) return { kind: "全部" };
    if (top === "docs" && (second === "specs" || second === "tasks") && third) return { kind: "機能", name: path.basename(third, JSON_SUFFIX) };
    return { kind: "関係ない" };
  }

  inAi(...parts: string[]): string {
    return path.join(this.root, AI_FOLDER, ...parts);
  }

  specFile(name: string): string {
    return this.inAi("docs", "specs", name + JSON_SUFFIX);
  }

  tasksFile(name: string): string {
    return this.inAi("docs", "tasks", name + JSON_SUFFIX);
  }

  get onboardingFile(): string {
    return this.inAi("docs", `onboarding${JSON_SUFFIX}`);
  }

  /** 「残して」と頼んだ質問。リポジトリの解説の分は、解説の名前で呼ぶ */
  notesOf(name: string): KeptNote[] {
    return readNotes(this.notesFile(name));
  }

  notesFile(name: string): string {
    return this.inAi("ui", "notes", name + JSON_SUFFIX);
  }

  /** 閉じていないコメント。リポジトリの解説の分は、解説の名前で呼ぶ */
  commentsOf(name: string): Comment[] {
    return readComments(this.commentsFile(name));
  }

  commentsFile(name: string): string {
    return this.inAi("ui", "comments", name + JSON_SUFFIX);
  }

  // ---- 名前 ----
  private jsonNames(folder: string): string[] {
    return namesIn(this.inAi("docs", folder)).filter((name) => name.endsWith(JSON_SUFFIX)).map((name) => path.basename(name, JSON_SUFFIX));
  }

  private planFolders(): string[] {
    return namesIn(this.inAi("plans")).filter((name) => fs.existsSync(this.inAi("plans", name, PLAN_FILE)));
  }

  /** 末尾の数字は作り直した計画の印。ただし、その名前の仕様かタスクがあれば、別の機能 */
  private featureOfPlan(folder: string): string {
    const numbered = PLAN_NUMBER.exec(folder);
    const isOwnFeature = [...this.jsonNames("specs"), ...this.jsonNames("tasks")].includes(folder);
    return numbered && !isOwnFeature ? numbered[1] : folder;
  }

  /** 番号が一番大きい計画 */
  newestPlan(name: string): string | undefined {
    const numberOf = (folder: string) => (folder === name ? 0 : Number(PLAN_NUMBER.exec(folder)?.[2]));
    const folders = this.planFolders().filter((folder) => this.featureOfPlan(folder) === name);
    const newest = folders.sort((a, b) => numberOf(b) - numberOf(a))[0];
    return newest && this.inAi("plans", newest);
  }

  // ---- 読み込み ----
  private beginLoad(name: string): () => boolean {
    const id = ++this.loadCount;
    this.latestLoad.set(name, id);
    return () => this.latestLoad.get(name) === id;
  }

  private forgetExcept(names: string[]): void {
    [...this.features.keys()].filter((name) => !names.includes(name)).forEach((name) => this.features.delete(name));
  }

  async loadOnboarding(): Promise<void> {
    this.onboarding = await this.loadChecked(this.onboardingFile, "onboarding/scripts/build.py", this.onboarding);
  }

  private loadSpec(name: string, before?: Source): Promise<Source> {
    return this.loadChecked(this.specFile(name), "spec-qa/scripts/build_spec.py", before);
  }

  private loadTasks(name: string, before?: Source): Promise<Source> {
    return this.loadChecked(this.tasksFile(name), "taskify/scripts/build_tasks.py", before);
  }

  private async loadChecked(file: string, script: string, before?: Source): Promise<Source> {
    if (!fs.existsSync(file)) return MISSING;
    try {
      const output = await this.runSkill(script, [file, "--check", "--repo", this.root]);
      const problems: string[] = JSON.parse(output).エラー;
      return { exists: true, data: problems.length ? before?.data : readJson(file), problems };
    } catch (error) {
      return { exists: true, data: before?.data, problems: [messageOf(error)] };
    }
  }

  private async loadPlan(name: string, before?: Source): Promise<Source> {
    const folder = this.newestPlan(name);
    if (!folder) return MISSING;
    try {
      return { exists: true, data: JSON.parse(await this.runSkill("plan-impl/scripts/review.py", ["view", folder])), problems: [] };
    } catch (error) {
      return { exists: true, data: before?.data, problems: [messageOf(error)] };
    }
  }

  private readBasedOn(name: string): Record<string, Answers> {
    try {
      return readJson(this.inAi("ui", "based-on", name + JSON_SUFFIX)) ?? {};
    } catch {
      return {};
    }
  }

  /** 検査は、問題があると終了コード1で終わる。標準出力があれば、それを結果とする */
  runSkill(script: string, args: string[]): Promise<string> {
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" };
    const command = [path.join(this.tools.skills, script), ...args];
    return new Promise((resolve, reject) => {
      execFile(this.tools.python, command, { env, cwd: this.root, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
        if (!error || stdout.trim()) resolve(stdout);
        else reject(new Error(lastLine(stderr) || error.message));
      });
    });
  }
}

/** 仕様が壊れると、仕様を読むタスクと計画の検査も通らない。原因の仕様だけに問題を付け、ほかは前のままにする */
const blameSpec = (spec: Source, source: Source, before?: Source): Source => (spec.problems.length && source.problems.length && before?.data ? before : source);

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** フォルダがなければ、空とみなす */
function namesIn(folder: string): string[] {
  return fs.existsSync(folder) ? fs.readdirSync(folder) : [];
}
