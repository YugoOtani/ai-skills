/** 成果物を読み、スキルの検査を呼び、最後に正しかった内容を持つ。VS Codeには触らない */
import * as fs from "node:fs";
import { Comment, readComments } from "../comments/commentFile";
import { KeptNote, readNotes } from "../comments/keptNoteFile";
import { PlanView } from "../plan/planView";
import { readJson } from "../shared/jsonFile";
import { AiFolder } from "./aiFolder";
import { SourceName } from "./screenCatalog";
import { SeenRecord } from "./seenRecord";
import { ONBOARDING_SCRIPT, REVIEW_SCRIPT, SkillScripts, SPEC_SCRIPT, TASKS_SCRIPT, Tools } from "./skillScripts";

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

export const MISSING: Source = { exists: false, problems: [] };

export class ArtifactStore {
  readonly files: AiFolder;
  readonly scripts: SkillScripts;
  readonly record: SeenRecord;
  onboarding: Source = MISSING;
  private readonly features = new Map<string, Feature>();
  /** 遅れて終わった古い読み込みで、新しい結果を上書きしない */
  private readonly latestLoad = new Map<string, number>();
  private readonly loading = new Map<string, Promise<void>>();
  private loadCount = 0;

  constructor(readonly root: string, tools: Tools) {
    this.files = new AiFolder(root);
    this.scripts = new SkillScripts(root, tools);
    this.record = new SeenRecord(this.files.recordFile);
  }

  // ---- 読んだもの ----
  get names(): string[] {
    return this.files.featureNames;
  }

  feature(name: string): Feature | undefined {
    return this.features.get(name);
  }

  planOf(name: string | undefined): PlanView | undefined {
    return name === undefined ? undefined : this.feature(name)?.sources.計画.data;
  }

  /** 画面に出す名前。仕様がまだなければ、ファイル名を使う */
  titleOf(name: string): string {
    return this.feature(name)?.sources.仕様.data?.機能 ?? name;
  }

  /** 「残して」と頼んだ質問。リポジトリの解説の分は、解説の名前で呼ぶ */
  notesOf(name: string): KeptNote[] {
    return readNotes(this.files.notesFile(name));
  }

  /** 閉じていないコメント。リポジトリの解説の分は、解説の名前で呼ぶ */
  commentsOf(name: string): Comment[] {
    return readComments(this.files.commentsFile(name));
  }

  // ---- 読み直す ----
  async loadAll(first?: string): Promise<void> {
    // ファイルがなくなった機能の、読み込み済みの内容を捨てる
    const names = this.names;
    this.forgetExcept(names);

    // 利用者が選んでいる機能の成果物を、ほかの機能やリポジトリの解説より先に読み込む
    if (first && names.includes(first)) await this.load(first);

    // リポジトリの解説と、利用者が選んでいない機能の成果物も読み込む
    await this.loadOnboarding();
    for (const name of names.filter((candidate) => candidate !== first)) await this.load(name);
  }

  /** 計画は読むのに時間がかかるので、仕様とタスクを先に使えるようにして onDocuments で知らせる */
  load(name: string, onDocuments: () => void = () => {}): Promise<void> {
    const loading = this.loadSources(name, onDocuments);
    this.loading.set(name, loading);
    return loading;
  }

  /** 書き換えたあとに呼ぶ。解説の用語は、仕様とタスクの検査にも使うが、そちらはファイルの変化で読み直す */
  async reload(feature: string | undefined): Promise<void> {
    // 機能の指定がない書き換えは、リポジトリの解説の書き換えとして読み直す
    if (feature === undefined) return this.loadOnboarding();

    // 書き換えた機能の最新の内容が、使えるようになるまで待つ
    void this.load(feature);
    await this.settled(feature);
  }

  /** 控えとコメントを読み直す */
  refreshRecords(): void {
    this.features.forEach((feature) => Object.assign(feature, this.recordsOf(feature.name)));
  }

  // ---- 計画 ----
  /** 断片をリポジトリに当てるか、外す。できなければ、理由を投げる */
  async moveSteps(operation: "adopt" | "withdraw", feature: string, keys: string[]): Promise<void> {
    await this.scripts.run(REVIEW_SCRIPT, [operation, this.files.newestPlan(feature)!, ...keys]);
  }

  // ---- 読み込みの順番 ----
  private async loadSources(name: string, onDocuments: () => void): Promise<void> {
    // 同じ機能の読み込みが重なったとき、最後に始めた読み込みだけを有効にする
    const isLatest = this.beginLoad(name);

    // 機能の仕様、タスク、計画の読み込みを同時に進める
    const before = this.feature(name)?.sources;
    const planLoading = this.loadPlan(name, before?.計画);
    const documents = await this.loadDocuments(name, before);

    // 計画の読み込みを待たずに、新しい仕様とタスクを使えるようにする。計画は前の内容のままにする
    if (!isLatest()) return;
    this.put(name, { ...documents, 計画: before?.計画 ?? MISSING });
    onDocuments();

    // 計画の読み込みが終わったら、新しい計画も使えるようにする
    const plan = await planLoading;
    if (isLatest()) this.put(name, { ...documents, 計画: blameSpec(documents.仕様, plan, before?.計画) });
  }

  private beginLoad(name: string): () => boolean {
    const id = ++this.loadCount;
    this.latestLoad.set(name, id);
    return () => this.latestLoad.get(name) === id;
  }

  /** ファイルの変化で別の読み込みが始まると、先の結果は捨てられる。最後の読み込みまで待つ */
  private async settled(name: string): Promise<void> {
    // 機能の、いま進んでいる読み込みが終わるのを待つ
    const last = this.loading.get(name);
    await last;

    // 待っている間に同じ機能の別の読み込みが始まっていたら、その読み込みの終わりも待つ
    if (last !== this.loading.get(name)) await this.settled(name);
  }

  private put(name: string, sources: Feature["sources"]): void {
    if (this.names.includes(name)) this.features.set(name, { name, sources, ...this.recordsOf(name) });
    else this.features.delete(name);
  }

  private forgetExcept(names: string[]): void {
    [...this.features.keys()].filter((name) => !names.includes(name)).forEach((name) => this.features.delete(name));
  }

  // ---- 1つずつの読み込み ----
  private async loadOnboarding(): Promise<void> {
    this.onboarding = await this.loadChecked(this.files.onboardingFile, ONBOARDING_SCRIPT, this.onboarding);
  }

  private async loadDocuments(name: string, before: Feature["sources"] | undefined): Promise<Pick<Feature["sources"], "仕様" | "タスク">> {
    // 仕様とタスクを、それぞれスキルの検査にかけて読み込む
    const [spec, tasks] = await Promise.all([
      this.loadChecked(this.files.specFile(name), SPEC_SCRIPT, before?.仕様),
      this.loadChecked(this.files.tasksFile(name), TASKS_SCRIPT, before?.タスク),
    ]);

    // 仕様の問題が原因でタスクの検査も通らないときは、問題を仕様だけに付ける
    return { 仕様: spec, タスク: blameSpec(spec, tasks, before?.タスク) };
  }

  private async loadChecked(file: string, script: string, before?: Source): Promise<Source> {
    // ファイルがない成果物を、未作成とする
    if (!fs.existsSync(file)) return MISSING;

    // 検査に通った成果物だけを新しい内容に替える。通らない成果物は、前の内容に問題を添える
    return keepingBefore(before, async () => {
      const output = await this.scripts.run(script, [file, "--check", "--repo", this.root]);
      const problems: string[] = JSON.parse(output).エラー;
      return { exists: true, data: problems.length ? before?.data : readJson(file), problems };
    });
  }

  private async loadPlan(name: string, before?: Source): Promise<Source> {
    // 計画のフォルダがない機能では、計画を未作成とする
    const folder = this.files.newestPlan(name);
    if (!folder) return MISSING;

    // 最新の計画を、断片の差分や採否を画面に出せる形で読み込む。読めなければ、前の内容に理由を添える
    return keepingBefore(before, async () => ({ exists: true, data: JSON.parse(await this.scripts.run(REVIEW_SCRIPT, ["view", folder])), problems: [] }));
  }

  private recordsOf(name: string): Pick<Feature, "basedOn" | "comments"> {
    return { basedOn: readBasedOn(this.files.basedOnFile(name)), comments: this.commentsOf(name) };
  }
}

/** 読めなければ、前の内容に理由を付ける */
async function keepingBefore(before: Source | undefined, load: () => Promise<Source>): Promise<Source> {
  try {
    return await load();
  } catch (error) {
    return { exists: true, data: before?.data, problems: [error instanceof Error ? error.message : String(error)] };
  }
}

/** 仕様が壊れると、仕様を読むタスクと計画の検査も通らない。原因の仕様だけに問題を付け、ほかは前のままにする */
const blameSpec = (spec: Source, source: Source, before?: Source): Source => (spec.problems.length && source.problems.length && before?.data ? before : source);

/** AIが書くファイルなので、読めなければ空とみなす */
function readBasedOn(file: string): Record<string, Answers> {
  try {
    return readJson(file) ?? {};
  } catch {
    return {};
  }
}
