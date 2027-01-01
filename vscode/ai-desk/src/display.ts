/** 今どの画面を出しているか。開いたことの記録、変わった文の判定、押されたときの動き */
import * as vscode from "vscode";
import { ArrowPlace, arrowsAt, Cursor } from "./arrows";
import { saveChoice } from "./choices";
import { addComment, appendComment, closeComment, Comment, CommentPlace, commentsOn, dropComment } from "./comments";
import { CodePane } from "./code";
import { commentsInPlan, decisionOf, stepOf } from "./decisions";
import { EditTarget, Outcome } from "./edit";
import { KeptNote, notesOn, PlacedNote, removeNote } from "./keptNotes";
import { Lines } from "./lines";
import { PlanView } from "./plan";
import { Page, Press, ScreenPanel, Target } from "./panel";
import { Reader } from "./reader";
import { Lack, lacksOf, quote, REPOSITORY, Skill, SKILL_OF } from "./request";
import { Children, Content, FLOW, FRAGILE, isEmpty, KNOWLEDGE, labelOf, ONBOARDING_PAGES, onboardingPages, parsePlace, Place, PLAN, RELATED, Screen, SCREENS, SPEC, TESTS } from "./screens";
import { flowHtml, fragileHtml, knowledgeHtml, missingHtml, problemHtml, requestHtml, specHtml, testsHtml } from "./screens/documents";
import { planHtml } from "./screens/planScreen";
import { PAGES, SOURCE_PAGE } from "./screens/repository";
import { termsOf, Writer } from "./screens/text";
import { contentOf } from "./status";
import { Source, Store } from "./store";
import { itemAt, TextChange } from "./textPath";

export type Shown = { kind: "成果物"; feature: string; screen: string; child?: string } | { kind: "解説"; page: string } | { kind: "依頼" };

interface Handlers {
  onSeen(): void;
  onPage(page: string): void;
  /** キーかコメントの一覧から、ほかの画面や場面へ移った */
  onScene(screen: string, child?: string): void;
  run(action: () => Promise<void>): void;
  onCreate(skill: Skill, feature?: string): void;
  onRequest(request: string): Promise<void>;
  onFix(target: string): void;
  /** コメントか、残した質問が変わった */
  onNotesChanged(): void;
  onFocus(): void;
  /** 書き換えを保存して、読み直す */
  onEdit(target: EditTarget, change: TextChange): Promise<Outcome>;
}

/** 開いたときに見せる、画面の中の場所 */
type Spot = Pick<Page, "node" | "comment">;

const JOINT = " の";
const CAN_MOVE = "aiDesk.canMove";
const NOWHERE = { file: "", start: 0, end: 0 };
const MISSING: Source = { exists: false, problems: [] };
const FIRST_PAGE = Object.keys(PAGES)[0];
const GROUP_LABELS: Record<string, string> = { 図にない変更: "そのほか" };

type ContentPress = Exclude<Press, { target: unknown } | { create: unknown } | { request: unknown } | { fix: unknown } | { go: unknown } | { remove: unknown } | { add: unknown } | { append: unknown } | { close: unknown } | { drop: unknown } | { edit: unknown }>;

type CommentPress = Extract<Press, { add: unknown } | { append: unknown } | { close: unknown } | { drop: unknown }>;

export class Display implements vscode.Disposable {
  private readonly panel: ScreenPanel;
  private shown: Shown | undefined;
  /** コードのそばの説明を、これに関わる分に絞る。関連する処理は画面がないので、shown とは別に持つ */
  private focused: Shown | undefined;
  /** この画面を開く前に見ていた中身。変わった文は、これと比べる */
  private before: Content | undefined;
  /** この画面を開いている間に、本人が書き換えた文。変わった文とみなさない */
  private ownTexts: string[] = [];
  /** 既存の処理で選んでいる矢印 */
  private arrow = 0;
  /** 足りないものがあるのに「作る」を押したか */
  private isLackShown = false;
  private target: Target | null = null;
  /** エディタのカーソルと、それが当たる矢印 */
  private cursor: Cursor | undefined;
  private here: number[] = [];
  private plan: { view: PlanView; reader: Reader } | undefined;

  constructor(private readonly store: Store, private readonly code: CodePane, private readonly lines: Lines, media: vscode.Uri, private readonly handlers: Handlers) {
    this.panel = new ScreenPanel(media, {
      onPress: (press) => handlers.run(() => this.press(press)),
      onVisible: () => this.showAgain(),
      onClose: () => this.close(),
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

  /** 選んでいる文にコメントを書く欄を開く */
  compose(): void {
    if (this.shown && this.shown.kind !== "依頼") this.panel.compose();
  }

  /** 右クリックした文を書き換える */
  edit(): void {
    this.panel.edit();
  }

  /** 次か前の、断片か矢印へ移る */
  async move(offset: number): Promise<void> {
    const { shown } = this;
    if (shown?.kind !== "成果物" || this.content(shown) === undefined) return;
    if (shown.screen === FLOW) await this.moveArrow(shown, this.arrow + offset);
    else if (shown.screen === PLAN) await this.moveStep(shown, offset);
  }

  async open(shown: Shown, spot: Spot = {}): Promise<void> {
    this.plan = undefined;
    await this.openScreen(shown, spot);
  }

  /** コメントを付けた文のある画面を開き、その枠を見せる。コードに付けたものは、ここでは開かない */
  async openComment(name: string, comment: Comment): Promise<void> {
    const spot = { comment: comment.番号 };
    if (name === REPOSITORY) return this.openCommentedPage(comment.場所.画面, spot);
    const shown = this.commentedScreen(name, comment);
    if (shown.screen !== PLAN || shown.child === undefined) await this.open(shown, spot);
    else await this.openScreen(this.readCommented(shown, shown.child, comment), spot);
    this.handlers.onScene(shown.screen, this.shown?.kind === "成果物" ? this.shown.child : shown.child);
  }

  private async openCommentedPage(page: string, spot: Spot): Promise<void> {
    if (!ONBOARDING_PAGES.includes(page)) throw new Error(goneText(page));
    await this.open({ kind: "解説", page }, spot);
    this.handlers.onPage(page);
  }

  /** 項目がなくなっていれば、commentsOn と同じく先頭の項目にする */
  private commentedScreen(feature: string, { 場所 }: Comment): Shown & { kind: "成果物" } {
    const screen = SCREENS.find((candidate) => candidate.name === 場所.画面);
    const shown = { kind: "成果物" as const, feature, screen: 場所.画面 };
    const content = screen && this.content(shown);
    if (!screen || (content !== undefined && isEmpty(content))) throw new Error(goneText(場所.画面));
    if (!screen.hasChildren || content === undefined) return shown;
    const names = Object.keys(content as Children);
    return { ...shown, child: names.find((name) => name === 場所.項目) ?? names[0] };
  }

  /** 断片に付いたコメントなら、その断片が並ぶ場面にする */
  private readCommented(shown: Shown & { kind: "成果物" }, child: string, comment: Comment): Shown {
    const view: PlanView = this.source(shown).data;
    const reader = new Reader(view);
    const step = stepOf(view, comment);
    reader.selectTab(child);
    if (step) reader.goTo(step);
    this.plan = { view, reader };
    return { ...shown, child: reader.tab };
  }

  private async openScreen(shown: Shown, spot: Spot = {}): Promise<void> {
    this.focus(shown);
    if (shown.kind === "成果物" && shown.screen === RELATED && shown.child !== undefined) return this.openRelated(shown, shown.child);
    this.setShown(shown);
    this.before = this.seenContent(shown) ?? this.content(shown);
    this.ownTexts = [];
    this.arrow = 0;
    this.isLackShown = false;
    this.target = null;
    this.here = [];
    await this.code.makeRoom(() => this.panel.open({ ...this.page(shown), ...spot }));
    this.markSeen(shown);
    await this.openFirstCode(shown);
    await this.markHere();
  }

  /** エディタでカーソルを動かしたときに呼ぶ */
  async follow(cursor: Cursor): Promise<void> {
    this.cursor = cursor;
    await this.markHere();
  }

  /** ファイルが変わったあとに呼ぶ。見えている間だけ、見たことにする */
  refresh(): void {
    if (!this.shown) return;
    this.before ??= this.content(this.shown);
    this.panel.update(this.page(this.shown));
    if (this.panel.visible) this.markSeen(this.shown);
    void this.markHere();
  }

  /** 開いている場面や処理が指すコード。コードを指さない画面なら undefined */
  focusIn(feature: string): Place[] | undefined {
    const { focused } = this;
    if (focused?.kind !== "成果物" || focused.feature !== feature || focused.child === undefined) return undefined;
    const item: any = this.content(focused);
    const codes: any[] | undefined = { [FLOW]: item?.手順, [RELATED]: item && [item] }[focused.screen];
    return codes?.flatMap((code) => parsePlace(code.場所) ?? []);
  }

  private focus(shown: Shown | undefined): void {
    this.focused = shown;
    this.handlers.onFocus();
  }

  private close(): void {
    this.setShown(undefined);
    this.focus(undefined);
  }

  private setShown(shown: Shown | undefined): void {
    this.shown = shown;
    this.code.hasScreen = shown !== undefined;
    const canMove = shown?.kind === "成果物" && (shown.screen === FLOW || shown.screen === PLAN);
    void vscode.commands.executeCommand("setContext", CAN_MOVE, canMove);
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
    const comments = this.comments(shown);
    if (comments.length) this.store.record.markRepliesSeen(notesNameOf(shown)!, comments);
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
    const extra = { notes: this.notes(shown), comments: this.comments(shown), here: this.here };
    if (shown.kind === "依頼") return { key: shown.kind, title: "機能を足す", html: requestHtml(lacks), ...extra };
    const { data, problems } = this.source(shown);
    const problem = problems.length ? problemHtml(problems[0]) : "";
    const isReady = data !== undefined && this.content(shown) !== undefined;
    const body = isReady ? this.body(shown, data) : problem ? "" : missingHtml(lacks);
    const name = shown.kind === "解説" ? shown.page : shown.child === undefined ? shown.screen : labelOf(screenOf(shown.screen), data, shown.child);
    return { key: JSON.stringify(shown), title: GROUP_LABELS[name] ?? name, html: problem + body, ...extra };
  }

  private notes(shown: Shown): PlacedNote[] {
    const name = notesNameOf(shown);
    return name === undefined ? [] : notesOn(screenPlaceOf(shown), name, this.store.notesOf(name));
  }

  private body(shown: Exclude<Shown, { kind: "依頼" }>, data: any): string {
    const writer = new Writer(termsOf(this.store.onboarding.data), this.before, this.ownTexts);
    if (shown.kind === "解説") return PAGES[shown.page](data, writer);
    if (shown.screen === FLOW) return this.flow(shown, data, writer);
    if (shown.screen === PLAN) return planHtml(data, this.readerOf(data, shown.child!), writer, (step) => decisionOf(step, data, this.store.commentsOf(shown.feature)));
    const renderers: Record<string, () => string> = {
      [SPEC]: () => specHtml(data, writer),
      [TESTS]: () => testsHtml(data, writer),
      [KNOWLEDGE]: () => knowledgeHtml(data.前提知識, writer),
      [FRAGILE]: () => fragileHtml(data.壊しやすいところ, writer),
    };
    return renderers[shown.screen]();
  }

  private flow(shown: Shown & { kind: "成果物" }, tasks: any, writer: Writer): string {
    const scene = this.scene(shown, tasks);
    return flowHtml(scene, this.arrow, [FLOW, itemAt(tasks.既存の処理.indexOf(scene), scene, "場面")], writer);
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

  private comments(shown: Shown): Comment[] {
    const name = notesNameOf(shown);
    if (name === undefined || shown.kind === "依頼") return [];
    if (shown.kind === "解説") return commentsOn(shown.page, undefined, [], this.store.commentsOf(name));
    const names = shown.child === undefined ? [] : Object.keys(this.content({ ...shown, child: undefined }) ?? {});
    const comments = this.store.commentsOf(name);
    const plan = shown.screen === PLAN ? this.source(shown).data : undefined;
    if (!plan || !names.includes(shown.child!)) return commentsOn(shown.screen, shown.child, names, comments);
    return commentsInPlan(plan, this.readerOf(plan, shown.child!).listed, shown.child!, names, comments);
  }

  // ---- 図とエディタ ----
  private async markHere(): Promise<void> {
    const { shown, cursor } = this;
    const places = shown ? this.arrowPlaces(shown) : [];
    const here = cursor && places.length ? await arrowsAt(cursor, places, this.lines, this.store.root) : [];
    if (this.shown !== shown || this.cursor !== cursor) return;
    this.here = here;
    this.panel.mark(here);
  }

  private arrowPlaces(shown: Shown): ArrowPlace[] {
    if (shown.kind !== "成果物" || shown.child === undefined || this.content(shown) === undefined) return [];
    const { data } = this.source(shown);
    if (shown.screen === FLOW) return flowPlaces(this.scene(shown, data), { work: this.store.root, revision: data.コミット });
    return shown.screen === PLAN ? planPlaces(data, shown.child) : [];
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
    else if ("remove" in press) this.removeNote(shown, press.remove);
    else if ("edit" in press) await this.saveEdit(shown, press.edit, press.id);
    else if ("add" in press || "append" in press || "close" in press || "drop" in press) this.changeComment(shown, press);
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

  private changeComment(shown: Shown, press: CommentPress): void {
    const file = this.store.commentsFile(notesNameOf(shown)!);
    if ("add" in press) addComment(file, commentPlaceOf(shown, press.add), press.body);
    else if ("append" in press) appendComment(file, press.append, press.body);
    else if ("close" in press) closeComment(file, press.close);
    else dropComment(file, press.drop);
    this.handlers.onNotesChanged();
  }

  /** 保存の途中で失敗しても、入力欄が待ったままにならないようにする */
  private async saveEdit(shown: Shown, change: TextChange, id: string): Promise<void> {
    if (shown.kind === "依頼") return;
    this.ownTexts.push(change.after.trim());
    const target: EditTarget = shown.kind === "解説" ? { source: "解説", screen: shown.page } : { source: screenOf(shown.screen).source, feature: shown.feature, screen: shown.screen };
    const outcome = await this.handlers.onEdit(target, change).catch((error): Outcome => ({ kind: "断った", reason: String(error?.message ?? error) }));
    this.panel.answerEdit(id, outcome);
  }

  private removeNote(shown: Shown, note: KeptNote): void {
    removeNote(this.store.notesFile(notesNameOf(shown)!), note);
    this.handlers.onNotesChanged();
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
    await this.showSelected(shown, "step" in press);
  }

  private async showSelected(shown: Shown, isStepChosen: boolean): Promise<void> {
    this.focus(shown);
    this.panel.update(this.page(shown));
    await this.openSelectedCode(shown, isStepChosen);
  }

  private async moveArrow(shown: Shown & { kind: "成果物" }, arrow: number): Promise<void> {
    const { length } = this.scene(shown, this.source(shown).data).手順;
    if (arrow >= 0 && arrow < length) await this.pressContent(shown, { place: arrow });
  }

  private async moveStep(shown: Shown & { kind: "成果物" }, offset: number): Promise<void> {
    const reader = this.plan?.reader;
    if (!reader?.move(offset)) return;
    if (reader.tab === shown.child) return this.showSelected(shown, true);
    await this.openScreen({ ...shown, child: reader.tab });
    this.handlers.onScene(shown.screen, reader.tab);
  }

  private async openModule(module: string): Promise<void> {
    await this.open({ kind: "解説", page: SOURCE_PAGE }, { node: module });
    this.handlers.onPage(SOURCE_PAGE);
  }

  private async openPlace(text: string): Promise<void> {
    const place = parsePlace(text);
    if (place) await this.code.openPlace(place);
  }

  /** 関連する処理は、画面を閉じてコードだけを開く。前の画面が残ると、コードと食い違って見える */
  private async openRelated(shown: Shown & { kind: "成果物" }, name: string): Promise<void> {
    this.markSeen(shown);
    const item: any = this.content({ ...shown, child: name });
    const place = item && parsePlace(item.場所);
    if (!place) return;
    this.setShown(undefined);
    await this.panel.close();
    await this.code.openAlone(place);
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

const goneText = (screen: string): string => `コメントを付けた画面「${screen}」は、もうありません`;

const screenOf = (name: string): Screen => SCREENS.find((screen) => screen.name === name)!;

function skillOf(shown: Shown): Skill {
  if (shown.kind === "解説") return "onboarding";
  return shown.kind === "依頼" ? "spec-qa" : SKILL_OF[screenOf(shown.screen).source];
}

function targetOf(shown: Shown): string {
  if (shown.kind !== "成果物") return REPOSITORY;
  return `${shown.feature} の${screenOf(shown.screen).source}`;
}

function commentPlaceOf(shown: Shown, { key, text }: Target): CommentPlace {
  if (shown.kind === "依頼") throw new Error("ここにはコメントを付けられません");
  const at = { キー: key, 文: text };
  if (shown.kind === "解説") return { 画面: shown.page, ...at };
  return { 画面: shown.screen, ...(shown.child === undefined ? {} : { 項目: shown.child }), ...at };
}

/** 残した質問と、コメントのファイルの名前 */
function notesNameOf(shown: Shown): string | undefined {
  if (shown.kind === "依頼") return undefined;
  return shown.kind === "解説" ? REPOSITORY : shown.feature;
}

function placeOf(shown: Shown): string {
  if (shown.kind === "依頼") return shown.kind;
  return `${notesNameOf(shown)}${JOINT}${screenPlaceOf(shown)}`;
}

/** 機能の名前を除いた、画面の呼び名 */
function screenPlaceOf(shown: Shown): string {
  if (shown.kind === "依頼") return shown.kind;
  if (shown.kind === "解説") return shown.page;
  return `${shown.screen}${shown.child === undefined ? "" : `「${shown.child}」の`}`;
}

type Revision = Omit<ArrowPlace["base"], "file">;

/** 場所が読めない矢印も、番号がずれないように残す */
function flowPlaces(scene: any, revision: Revision): ArrowPlace[] {
  return scene.手順.map((arrow: any) => {
    const { file, start, end } = parsePlace(arrow.場所) ?? NOWHERE;
    return { base: { ...revision, file }, start, end };
  });
}

/** 計画の図の行番号は、全部の断片を当てたあとのもの */
function planPlaces(view: PlanView, group: string): ArrowPlace[] {
  const revision = { work: view.作業場所, revision: view.手順.at(-1)!.コミット };
  const calls = view.場面.find((scene) => scene.場面 === group)?.手順 ?? [];
  return calls.map((call) => ({ base: { ...revision, file: call.ファイル }, start: call.開始, end: call.開始 + call.コード.length - 1 }));
}
