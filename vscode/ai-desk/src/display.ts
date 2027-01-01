/** 今どの画面を出しているか。開いたことの記録、変わった文の判定、押されたときの動き */
import * as vscode from "vscode";
import { saveChoice } from "./choices";
import { CodePane } from "./code";
import { PlanView } from "./plan";
import { Page, Press, ScreenPanel, Target } from "./panel";
import { Reader } from "./reader";
import { Lack, lacksOf, quote, REPOSITORY, Skill, SKILL_OF } from "./request";
import { Children, Content, FLOW, FRAGILE, KNOWLEDGE, onboardingPages, parsePlace, PLAN, RELATED, Screen, SCREENS, SPEC, TESTS } from "./screens";
import { flowHtml, fragileHtml, knowledgeHtml, missingHtml, problemHtml, requestHtml, specHtml, testsHtml } from "./screens/documents";
import { planHtml } from "./screens/planScreen";
import { PAGES, SOURCE_PAGE } from "./screens/repository";
import { termsOf, Writer } from "./screens/text";
import { contentOf } from "./status";
import { Source, Store } from "./store";

export type Shown = { kind: "成果物"; feature: string; screen: string; child?: string } | { kind: "解説"; page: string } | { kind: "依頼" };

interface Handlers {
  onSeen(): void;
  onPage(page: string): void;
  run(action: () => Promise<void>): void;
  onCreate(skill: Skill, feature?: string): void;
  onRequest(request: string): Promise<void>;
  onFix(target: string): void;
}

const MISSING: Source = { exists: false, problems: [] };
const FIRST_PAGE = Object.keys(PAGES)[0];
const GROUP_LABELS: Record<string, string> = { 図にない変更: "そのほか" };

type ContentPress = Exclude<Press, { target: unknown } | { create: unknown } | { request: unknown } | { fix: unknown } | { go: unknown }>;

export class Display implements vscode.Disposable {
  private readonly panel: ScreenPanel;
  private shown: Shown | undefined;
  /** この画面を開く前に見ていた中身。変わった文は、これと比べる */
  private before: Content | undefined;
  /** 既存の処理で選んでいる矢印 */
  private arrow = 0;
  /** 足りないものがあるのに「作る」を押したか */
  private isLackShown = false;
  private target: Target | null = null;
  private plan: { view: PlanView; reader: Reader } | undefined;

  constructor(private readonly store: Store, private readonly code: CodePane, media: vscode.Uri, private readonly handlers: Handlers) {
    this.panel = new ScreenPanel(media, {
      onPress: (press) => handlers.run(() => this.press(press)),
      onVisible: () => this.showAgain(),
      onClose: () => (this.shown = undefined),
    });
  }

  dispose(): void {
    this.panel.dispose();
  }

  get active(): boolean {
    return this.panel.active;
  }

  /** 選んでいる文の場所。選んでいなければ undefined */
  get askedPlace(): string | undefined {
    return this.shown && this.target ? `${placeOf(this.shown)} ${this.target.key}${quote(this.target.text)}` : undefined;
  }

  async open(shown: Shown, node?: string): Promise<void> {
    if (shown.kind === "成果物" && shown.screen === RELATED && shown.child !== undefined) return this.openRelated(shown, shown.child);
    this.shown = shown;
    this.before = this.seenContent(shown) ?? this.content(shown);
    this.arrow = 0;
    this.plan = undefined;
    this.isLackShown = false;
    this.target = null;
    this.panel.open({ ...this.page(shown), node });
    this.markSeen(shown);
    await this.openFirstCode(shown);
  }

  /** ファイルが変わったあとに呼ぶ。見えている間だけ、見たことにする */
  refresh(): void {
    if (!this.shown) return;
    this.before ??= this.content(this.shown);
    this.panel.update(this.page(this.shown));
    if (this.panel.visible) this.markSeen(this.shown);
  }

  private showAgain(): void {
    this.refresh();
    this.handlers.onSeen();
  }

  // ---- 中身 ----
  private source(shown: Shown): Source {
    if (shown.kind === "依頼") return MISSING;
    if (shown.kind === "解説") return this.store.onboarding;
    return this.store.feature(shown.feature)?.sources[screenOf(shown.screen).source] ?? MISSING;
  }

  private content(shown: Shown): Content | undefined {
    if (shown.kind === "依頼") return undefined;
    if (shown.kind === "解説") return this.store.onboarding.data && onboardingPages(this.store.onboarding.data)[shown.page];
    const feature = this.store.feature(shown.feature);
    const content = feature && contentOf(screenOf(shown.screen), feature);
    return shown.child === undefined ? content : (content as Children | undefined)?.[shown.child];
  }

  private seenContent(shown: Shown): Content | undefined {
    const record = this.store.record.read();
    if (shown.kind === "依頼") return undefined;
    if (shown.kind === "解説") return record.見た解説[shown.page];
    const seen = record.見た中身[shown.feature]?.[shown.screen];
    return shown.child === undefined ? seen : (seen as Children | undefined)?.[shown.child];
  }

  private markSeen(shown: Shown): void {
    const content = this.content(shown);
    if (content === undefined || shown.kind === "依頼") return;
    if (shown.kind === "解説") this.store.record.markPageSeen(shown.page, content);
    else if (shown.child === undefined) this.store.record.markSeen(shown.feature, shown.screen, content);
    else this.store.record.markChildSeen(shown.feature, shown.screen, shown.child, contentOf(screenOf(shown.screen), this.store.feature(shown.feature)!) as Children);
    this.handlers.onSeen();
  }

  // ---- 表示 ----
  private page(shown: Shown): Page {
    const lacks = this.isLackShown ? this.lacks(shown) : [];
    if (shown.kind === "依頼") return { key: shown.kind, title: "機能を足す", html: requestHtml(lacks) };
    const { data, problems } = this.source(shown);
    const problem = problems.length ? problemHtml(problems[0]) : "";
    const isReady = data !== undefined && this.content(shown) !== undefined;
    const body = isReady ? this.body(shown, data) : problem ? "" : missingHtml(lacks);
    const name = shown.kind === "解説" ? shown.page : (shown.child ?? shown.screen);
    return { key: JSON.stringify(shown), title: GROUP_LABELS[name] ?? name, html: problem + body };
  }

  private body(shown: Exclude<Shown, { kind: "依頼" }>, data: any): string {
    const writer = new Writer(termsOf(this.store.onboarding.data), this.before);
    if (shown.kind === "解説") return PAGES[shown.page](data, writer);
    if (shown.screen === FLOW) return flowHtml(this.scene(shown, data), this.arrow, writer);
    if (shown.screen === PLAN) return planHtml(data, this.readerOf(data, shown.child!), writer);
    const renderers: Record<string, () => string> = {
      [SPEC]: () => specHtml(data, writer),
      [TESTS]: () => testsHtml(data, writer),
      [KNOWLEDGE]: () => knowledgeHtml(data.前提知識, writer),
      [FRAGILE]: () => fragileHtml(data.壊しやすいところ, writer),
    };
    return renderers[shown.screen]();
  }

  private lacks(shown: Shown): Lack[] {
    const spec = shown.kind === "成果物" ? this.store.feature(shown.feature)?.sources.仕様 : undefined;
    return lacksOf(skillOf(shown), this.store.onboarding, spec ?? MISSING);
  }

  private scene(shown: Shown & { kind: "成果物" }, tasks: any): any {
    return tasks.既存の処理.find((scene: any) => scene.場面 === shown.child);
  }

  /** 計画が新しくなったら、読んでいた断片を探して続ける */
  private readerOf(view: PlanView, group: string): Reader {
    if (this.plan?.view === view) return this.plan.reader;
    const reader = this.plan?.reader ?? new Reader(view);
    if (this.plan) reader.replaceView(view);
    if (reader.tab !== group || !this.plan) reader.selectTab(group);
    this.plan = { view, reader };
    return reader;
  }

  // ---- 操作 ----
  private async press(press: Press): Promise<void> {
    const { shown } = this;
    if (!shown) return;
    if ("target" in press) this.target = press.target;
    else if ("create" in press) this.create(shown);
    else if ("request" in press) await this.request(shown, press.request);
    else if ("fix" in press) this.handlers.onFix(targetOf(shown));
    else if ("go" in press) await this.go(shown, press.go);
    else await this.pressContent(shown, press);
  }

  /** 足りないものがあれば、ターミナルに入れずに画面に並べる */
  private isReady(shown: Shown): boolean {
    this.isLackShown = this.lacks(shown).length > 0;
    this.panel.update(this.page(shown));
    return !this.isLackShown;
  }

  private create(shown: Shown): void {
    if (this.isReady(shown)) this.handlers.onCreate(skillOf(shown), shown.kind === "成果物" ? shown.feature : undefined);
  }

  private async request(shown: Shown, request: string): Promise<void> {
    if (request.trim() && this.isReady(shown)) await this.handlers.onRequest(request);
  }

  private async go(shown: Shown, to: Lack["go"]): Promise<void> {
    if (to === "解説") {
      await this.open({ kind: "解説", page: FIRST_PAGE });
      this.handlers.onPage(FIRST_PAGE);
    } else if (shown.kind === "成果物") await this.open({ ...shown, screen: SPEC, child: undefined });
  }

  private async pressContent(shown: Shown, press: ContentPress): Promise<void> {
    if ("module" in press) return this.openModule(press.module);
    if ("code" in press) return this.openPlace(press.code);
    if ("choice" in press) return this.choose(shown, press.viewpoint, press.choice);
    if ("step" in press) this.selectStep(press.step, press.file);
    else this.selectPlace(press.place);
    this.panel.update(this.page(shown));
    await this.openSelectedCode(shown, "step" in press);
  }

  private async openModule(module: string): Promise<void> {
    await this.open({ kind: "解説", page: SOURCE_PAGE }, module);
    this.handlers.onPage(SOURCE_PAGE);
  }

  private async openPlace(text: string): Promise<void> {
    const place = parsePlace(text);
    if (place) await this.code.openPlace(place);
  }

  /** 関連する処理は、画面を作らずにコードを直接開く */
  private async openRelated(shown: Shown & { kind: "成果物" }, name: string): Promise<void> {
    this.markSeen(shown);
    const item: any = this.content({ ...shown, child: name });
    if (item) await this.openPlace(item.場所);
  }

  private async choose(shown: Shown, index: number, choice: string): Promise<void> {
    if (shown.kind !== "成果物") return;
    const viewpoint = this.store.feature(shown.feature)?.sources.仕様.data?.テスト観点[index]?.観点;
    const isSaved = saveChoice(this.store.specFile(shown.feature), viewpoint, choice);
    await this.store.load(shown.feature, () => this.refresh());
    this.refresh();
    if (!isSaved) throw new Error("このテスト観点は書き換わっていたので、保存していません。もう一度選んでください");
  }

  private selectPlace(index: number): void {
    this.arrow = index;
    this.plan?.reader.selectPlace(index);
  }

  private selectStep(key: string, file?: string): void {
    const step = this.plan?.view.手順.find((candidate) => candidate.印 === key);
    if (!this.plan || !step) return;
    this.plan.reader.goTo(step);
    this.plan.reader.file = file ?? this.plan.reader.file;
  }

  /** 図を開いたら、最初に選ばれている矢印のコードも出す */
  private async openFirstCode(shown: Shown): Promise<void> {
    if (shown.kind === "成果物" && (shown.screen === FLOW || shown.screen === PLAN)) await this.openSelectedCode(shown, false);
  }

  private async openSelectedCode(shown: Shown, isStepChosen: boolean): Promise<void> {
    if (shown.kind !== "成果物" || this.content(shown) === undefined) return;
    if (shown.screen === FLOW) return this.openPlace(this.scene(shown, this.source(shown).data).手順[this.arrow]?.場所 ?? "");
    if (!this.plan) return;
    const { view, reader } = this.plan;
    if (isStepChosen || reader.listed.length) await this.code.openStep(view, reader.step, reader.file);
    else if (reader.place) await this.code.openCurrent(reader.place);
  }
}

const screenOf = (name: string): Screen => SCREENS.find((screen) => screen.name === name)!;

function skillOf(shown: Shown): Skill {
  if (shown.kind === "解説") return "onboarding";
  return shown.kind === "依頼" ? "spec-qa" : SKILL_OF[screenOf(shown.screen).source];
}

function targetOf(shown: Shown): string {
  if (shown.kind !== "成果物") return REPOSITORY;
  return `${shown.feature} の${screenOf(shown.screen).source}`;
}

function placeOf(shown: Shown): string {
  if (shown.kind === "依頼") return shown.kind;
  if (shown.kind === "解説") return `${REPOSITORY}の${shown.page}`;
  return `${shown.feature} の${shown.screen}${shown.child === undefined ? "" : `「${shown.child}」の`}`;
}
