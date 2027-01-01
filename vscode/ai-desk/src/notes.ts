/** コードのそばの説明。whatと壊しやすいところは行の上、例とwhyと残した質問は行の下の枠に出す */
import * as vscode from "vscode";
import { Base } from "./baseText";
import { CODE, Comment, CommentPlace, isReplied, isUnanswered, PLAN_CODE } from "./comments";
import { EditTarget, Outcome } from "./edit";
import { KeptNote, codePlaceOf } from "./keptNotes";
import { findBlock } from "./lineMap";
import { Lines } from "./lines";
import { codePlace } from "./request";
import { Remark, RemarkKind, remarksOf, within } from "./remarks";
import { Place } from "./screens";
import { TextChange } from "./textPath";
import { baseOf, fileOf, isBeforeSide, PLAN_SCHEME } from "./uris";

export const CONTROLLER = "ai-desk";
/** 長くなるので、行の上でなく枠に出す説明 */
const IN_BOX: RemarkKind[] = ["例", "why"];
const SHOWN = "aiDesk.notesShown";
const EXPLAINED_FILES = "aiDesk.explainedFiles";
const SETTLE_DELAY = 200;
const WARNING_ICON = "$(warning) ";

/** 選んでいる機能の、説明のもと */
export interface Explained {
  feature: string;
  tasks: any;
  notes: KeptNote[];
  comments: Comment[];
  adopted: AdoptedWhy[];
  /** 開いている場面や処理が指すコード。絞らないなら undefined */
  focus: Place[] | undefined;
}

/** 計画の差分に付けるwhy。行は1始まり */
export interface StepWhy {
  start: number;
  end: number;
  body: vscode.MarkdownString;
  origin: Origin;
}

/** 採用した断片のwhy。行は base の時点の番号 */
export interface AdoptedWhy extends StepWhy {
  base: Base;
}

/** 書き換えるときの、元の文と場所 */
type Origin = NonNullable<Remark["origin"]>;

/** 枠の中の1つ分。contextValue が note ならごみ箱、why なら鉛筆（例にも付ける）が付く */
interface BoxComment extends vscode.Comment {
  note?: KeptNote;
  /** whyか例の、書き換えるもと */
  why?: { source: EditTarget["source"]; origin: Origin };
}

interface Handlers {
  onRemoveNote(note: KeptNote): void;
  onAdd(place: CommentPlace, body: string): void;
  onAppend(number: number, body: string): void;
  onClose(number: number): void;
  onDrop(number: number): void;
  onEdit(source: EditTarget["source"], change: TextChange): Promise<Outcome>;
}

const ASKED = "asked";
const ANSWERED = "answered";
const ASK = "直してほしいこと";
const EDIT_WHAT = "aiDesk.editWhat";
const NOW_IN_FILE = "今のファイルの文";
const TALKERS: Record<string, string> = { 本人: "自分" };

interface Box {
  key: string;
  start: number;
  end: number;
  comments: BoxComment[];
  /** コメントの枠なら、その中身。書き足せる */
  talk?: Comment;
}

interface Entry {
  start: number;
  end: number;
  comment: BoxComment;
}

interface Located extends Remark {
  lineNow: number;
}

export class CodeNotes implements vscode.Disposable, vscode.CodeLensProvider {
  private readonly controller = vscode.comments.createCommentController(CONTROLLER, "ai-desk");
  private readonly lensChange = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.lensChange.event;
  private readonly threads = new Map<vscode.TextDocument, Map<string, vscode.CommentThread>>();
  private readonly numbers = new WeakMap<vscode.CommentThread, number>();
  private readonly talkStates = new WeakMap<vscode.CommentThread, string>();
  private readonly timers = new Map<vscode.TextDocument, NodeJS.Timeout>();
  private readonly registrations: vscode.Disposable[];
  private explained: Explained | undefined;
  private remarks: Remark[] = [];
  private step: { uri: string; key: string; whys: StepWhy[] } | undefined;
  private isShown: boolean;
  /** whyを書き換えている枠。終わるまで、データが変わっても作り直さない */
  private readonly editing = new Map<vscode.CommentThread, { why: BoxComment; before: string; others: readonly vscode.Comment[] }>();

  constructor(private readonly root: string, private readonly lines: Lines, private readonly memory: vscode.Memento, private readonly handlers: Handlers) {
    this.controller.options = { placeHolder: ASK, prompt: ASK };
    this.isShown = memory.get(SHOWN, true);
    this.tellShown();
    this.registrations = [
      vscode.languages.registerCodeLensProvider({ scheme: "file" }, this),
      vscode.workspace.onDidOpenTextDocument((document) => void this.sync(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document)),
      vscode.workspace.onDidChangeTextDocument(({ document }) => this.syncSoon(document)),
      vscode.commands.registerCommand("aiDesk.hideNotes", () => this.toggle(false)),
      vscode.commands.registerCommand("aiDesk.showNotes", () => this.toggle(true)),
      vscode.commands.registerCommand("aiDesk.removeNote", ({ note }: BoxComment) => note && handlers.onRemoveNote(note)),
      vscode.commands.registerCommand("aiDesk.saveComment", ({ thread, text }: vscode.CommentReply) => text.trim() && this.withNumber(thread, (number) => handlers.onAppend(number, text))),
      vscode.commands.registerCommand(EDIT_WHAT, (origin: Origin) => this.editWhat(origin)),
      vscode.commands.registerCommand("aiDesk.editWhy", (why: BoxComment) => this.startWhy(why)),
      vscode.commands.registerCommand("aiDesk.saveWhy", (why: BoxComment) => this.saveWhy(why)),
      vscode.commands.registerCommand("aiDesk.cancelWhy", (why: BoxComment) => this.endWhy(this.threadOf(why))),
      vscode.commands.registerCommand("aiDesk.closeComment", (thread: vscode.CommentThread) => this.withNumber(thread, handlers.onClose)),
      vscode.commands.registerCommand("aiDesk.dropComment", (thread: vscode.CommentThread) => this.withNumber(thread, handlers.onDrop)),
    ];
  }

  dispose(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.controller.dispose();
    this.lensChange.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  /** 機能や画面を切り替えたときと、データが変わったときに呼ぶ */
  show(explained: Explained | undefined): void {
    this.explained = explained;
    const remarks = remarksOf(explained?.tasks);
    this.remarks = explained?.focus ? within(explained.focus, remarks) : remarks;
    this.redraw();
  }

  /** 差分は1つずつ見るので、前の断片の分は消える */
  showStep(uri: vscode.Uri, key: string, whys: StepWhy[]): void {
    this.step = { uri: uri.toString(), key, whys };
    this.redraw();
  }

  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    if (!this.isShown) return [];
    const located = await this.located(document);
    return located.filter((remark) => !IN_BOX.includes(remark.kind)).map(lensOf);
  }

  private async toggle(isShown: boolean): Promise<void> {
    this.isShown = isShown;
    this.tellShown();
    this.redraw();
    await this.memory.update(SHOWN, isShown);
  }

  private tellShown(): void {
    void vscode.commands.executeCommand("setContext", SHOWN, this.isShown);
  }

  private redraw(): void {
    void vscode.commands.executeCommand("setContext", EXPLAINED_FILES, this.explainedFiles());
    this.lensChange.fire();
    vscode.workspace.textDocuments.forEach((document) => void this.sync(document));
  }

  private explainedFiles(): string[] {
    const noted = [...this.codeNotes(false).map(({ place }) => place.file), ...this.comments(CODE).map((comment) => comment.場所.ファイル!)];
    const adopted = (this.explained?.adopted ?? []).map((why) => why.base.file);
    const files = new Set([...this.remarks.map((remark) => remark.file), ...noted, ...adopted]);
    return [...files].map((file) => vscode.Uri.joinPath(vscode.Uri.file(this.root), file).fsPath);
  }

  // ---- 位置 ----
  /** コードが変わっていない行の説明だけを、今の行番号で返す */
  private async located(document: vscode.TextDocument): Promise<Located[]> {
    const file = fileOf(document.uri, this.root);
    const remarks = document.uri.scheme === "file" ? this.remarks.filter((remark) => remark.file === file) : [];
    if (!remarks.length) return [];
    const base: Base = { work: this.root, revision: this.explained!.tasks.コミット, file: file! };
    const map = await this.lines.map(document, base);
    return remarks.flatMap((remark) => {
      const lineNow = map.lineNow(remark.line);
      return lineNow === undefined ? [] : [{ ...remark, lineNow }];
    });
  }

  private codeNotes(isPlan: boolean) {
    const { feature, notes } = this.explained ?? { feature: "", notes: [] };
    return notes.flatMap((note) => {
      const place = codePlaceOf(note, feature);
      return place && place.isPlan === isPlan ? [{ note, place }] : [];
    });
  }

  private noteEntries(document: vscode.TextDocument): Entry[] {
    const file = fileOf(document.uri, this.root);
    const placed = this.codeNotes(document.uri.scheme === PLAN_SCHEME).filter(({ place }) => place.file === file);
    const lines = placed.length ? document.getText().split("\n") : [];
    return placed.flatMap(({ note, place }) => {
      const line = findBlock(lines, note.文, place.start);
      return line === undefined ? [] : [{ start: line, end: line, comment: noteComment(note) }];
    });
  }

  private async entries(document: vscode.TextDocument): Promise<Entry[]> {
    const located = await this.located(document);
    const explanations = located.filter((remark) => IN_BOX.includes(remark.kind)).map(({ kind, lineNow, text, origin }) => ({ start: lineNow, end: lineNow, comment: whyComment(new vscode.MarkdownString(text), { source: "タスク", origin: origin! }, kind) }));
    const isStep = this.step?.uri === document.uri.toString();
    const stepWhys = isStep ? this.step!.whys.map(({ start, end, body, origin }) => ({ start, end, comment: whyComment(body, { source: "計画", origin }) })) : [];
    return [...explanations, ...stepWhys, ...(await this.adoptedEntries(document)), ...this.noteEntries(document)];
  }

  /** 断片ごとに元のファイルが違う。Gitをたくさん同時に動かさないように、1つずつ突き合わせる */
  private async adoptedEntries(document: vscode.TextDocument): Promise<Entry[]> {
    const file = document.uri.scheme === "file" ? fileOf(document.uri, this.root) : undefined;
    const whys = (this.explained?.adopted ?? []).filter((why) => why.base.file === file);
    const entries: Entry[] = [];
    for (const { base, start, end, body, origin } of whys) {
      const range = (await this.lines.map(document, base)).wholeNow(start, end);
      if (range) entries.push({ start: range[0], end: range[1], comment: whyComment(body, { source: "計画", origin }) });
    }
    return entries;
  }

  // ---- コメント ----
  /** 行を選んでいなければ、カーソルのある行に付ける。枠の入力欄にはフォーカスを移せず、文字がコードに入るので使わない */
  async compose({ document, selection }: vscode.TextEditor): Promise<void> {
    const place = this.placeOf(document, selection.start.line, lastLineOf(selection));
    const text = await vscode.window.showInputBox({ title: codePlace(place.ファイル!, ...place.行!), placeHolder: ASK, ignoreFocusOut: true });
    if (!text?.trim()) return;
    if (!this.isShown) await this.toggle(true);
    this.handlers.onAdd(place, text);
  }

  /** 一覧から選んだコメントの枠を開く */
  async openTalk(number: number): Promise<void> {
    if (!this.isShown) await this.toggle(true);
    await Promise.all(vscode.workspace.textDocuments.map((document) => this.sync(document)));
    const threads = [...this.threads.values()].flatMap((inDocument) => [...inDocument.values()]);
    threads.filter((thread) => this.numbers.get(thread) === number).forEach((thread) => (thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded));
  }

  private placeOf(document: vscode.TextDocument, first: number, last: number): CommentPlace {
    const at = { ファイル: fileOf(document.uri, this.root)!, 行: [first + 1, last + 1] as [number, number], 文: textIn(document, first, last) };
    if (document.uri.scheme !== PLAN_SCHEME) return { 画面: CODE, ...at };
    return { 画面: PLAN_CODE, キー: this.step?.key ?? "", ...at, ...(isBeforeSide(document.uri) ? { 側: "前" as const } : {}) };
  }

  private withNumber(thread: vscode.CommentThread, action: (number: number) => void): void {
    const number = this.numbers.get(thread);
    if (number !== undefined) action(number);
  }

  private comments(screen: string): Comment[] {
    return (this.explained?.comments ?? []).filter((comment) => comment.場所.画面 === screen);
  }

  /** 文が見つからなくても、見失わないように元の行に出す。計画の差分は、付けた断片を開いているときだけ */
  private talkBoxes(document: vscode.TextDocument): Box[] {
    const isPlan = document.uri.scheme === PLAN_SCHEME;
    const file = fileOf(document.uri, this.root);
    const isSide = ({ 場所 }: Comment) => !isPlan || isBeforeSide(document.uri) === (場所.側 === "前");
    const isStep = ({ 場所 }: Comment) => !isPlan || (this.step?.key === 場所.キー && baseOf(document.uri).revision !== "");
    const comments = this.comments(isPlan ? PLAN_CODE : CODE).filter((comment) => comment.場所.ファイル === file && isSide(comment));
    const lines = comments.length ? document.getText().split("\n") : [];
    return comments.flatMap((comment) => {
      const [first, last] = comment.場所.行!;
      const found = findBlock(lines, comment.場所.文, first) ?? (isStep(comment) ? Math.min(first, lines.length) : undefined);
      return found === undefined ? [] : [talkBox(comment, found, Math.min(found + last - first, lines.length))];
    });
  }

  // ---- 書き換える ----
  /** ほかで変わっていたら今の文を、検査に通らなければ理由を添えて、もう一度開く */
  private async editWhat({ raw, paths }: Origin): Promise<void> {
    let [before, value, prompt]: [string, string, string | undefined] = [raw, raw, undefined];
    for (;;) {
      const after = await vscode.window.showInputBox({ value, prompt, ignoreFocusOut: true, valueSelection: [value.length, value.length] });
      if (after === undefined || after.trim() === before) return;
      const outcome = await this.handlers.onEdit("タスク", { paths, before, after });
      if (outcome.kind === "保存した") return;
      value = after;
      prompt = outcome.kind === "違う" ? `${NOW_IN_FILE}: ${outcome.current}` : outcome.reason;
      before = outcome.kind === "違う" ? outcome.current : before;
    }
  }

  private threadOf(why: BoxComment): vscode.CommentThread | undefined {
    const isSame = (thread: vscode.CommentThread) => thread.comments.includes(why) || this.editing.get(thread)?.why === why;
    return [...this.threads.values()].flatMap((threads) => [...threads.values()]).find(isSame);
  }

  private startWhy(why: BoxComment): void {
    const thread = this.threadOf(why);
    if (!thread || this.editing.has(thread)) return;
    const { raw } = why.why!.origin;
    const input: BoxComment = { ...why, body: raw, mode: vscode.CommentMode.Editing };
    const others = thread.comments;
    this.editing.set(thread, { why: input, before: raw, others });
    thread.comments = others.map((comment) => (comment === why ? input : comment));
  }

  private async saveWhy(why: BoxComment): Promise<void> {
    const thread = this.threadOf(why);
    const state = thread && this.editing.get(thread);
    if (!state) return;
    const after = typeof why.body === "string" ? why.body : why.body.value;
    if (after.trim() === state.before) return this.endWhy(thread);
    const { source, origin } = why.why!;
    const outcome = await this.handlers.onEdit(source, { paths: origin.paths, before: state.before, after });
    if (outcome.kind === "保存した") return this.endWhy(thread);
    const isDifferent = outcome.kind === "違う";
    const notice: BoxComment = { author: { name: isDifferent ? NOW_IN_FILE : "保存できません" }, body: new vscode.MarkdownString(isDifferent ? outcome.current : outcome.reason), mode: vscode.CommentMode.Preview };
    const input: BoxComment = { ...why, body: after, mode: vscode.CommentMode.Editing };
    this.editing.set(thread, { ...state, why: input, before: isDifferent ? outcome.current : state.before });
    thread.comments = [notice, input, ...state.others.filter((comment) => (comment as BoxComment).why !== why.why)];
  }

  /** 枠を今のデータで作り直す。開いたままにする */
  private endWhy(thread: vscode.CommentThread | undefined): void {
    if (!thread || !this.editing.has(thread)) return;
    const line = thread.range?.end.line;
    const document = [...this.threads].find(([, threads]) => [...threads.values()].includes(thread))?.[0];
    this.editing.delete(thread);
    this.threads.forEach((threads) => [...threads].filter(([, other]) => other === thread).forEach(([key]) => threads.delete(key)));
    thread.dispose();
    if (document) void this.sync(document).then(() => this.expand(document, line));
  }

  private expand(document: vscode.TextDocument, line: number | undefined): void {
    const found = [...(this.threads.get(document)?.values() ?? [])].find((thread) => thread.range?.end.line === line && !this.numbers.has(thread));
    if (found) found.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
  }

  private remove(thread: vscode.CommentThread): void {
    this.editing.delete(thread);
    thread.dispose();
  }

  // ---- 枠 ----
  private syncSoon(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.set(document, setTimeout(() => void this.sync(document), SETTLE_DELAY));
  }

  private forget(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.delete(document);
    this.threads.get(document)?.forEach((thread) => this.remove(thread));
    this.threads.delete(document);
  }

  /** 中身が同じ枠は作り直さない。開いていた枠が閉じてしまうため */
  private async sync(document: vscode.TextDocument): Promise<void> {
    if (fileOf(document.uri, this.root) === undefined) return;
    const { version } = document;
    const entries = this.isShown ? await this.entries(document) : [];
    if (document.isClosed || document.version !== version) return;
    const before = this.threads.get(document) ?? new Map<string, vscode.CommentThread>();
    const shown = this.isShown ? [...boxesOf(entries), ...this.talkBoxes(document)] : [];
    const kept = [...before].filter(([, thread]) => this.editing.has(thread));
    const isKept = (box: Box) => kept.some(([key, thread]) => key === box.key || (!box.talk && thread.range?.end.line === box.end - 1));
    const boxes = new Map(shown.filter((box) => !isKept(box)).map((box) => [box.key, box]));
    [...before].filter(([key, thread]) => !boxes.has(key) && !this.editing.has(thread)).forEach(([, thread]) => this.remove(thread));
    this.threads.set(document, new Map([...kept, ...[...boxes].map(([key, box]) => [key, this.place(document.uri, box, before.get(key))] as const)]));
  }

  private place(uri: vscode.Uri, box: Box, before?: vscode.CommentThread): vscode.CommentThread {
    const range = new vscode.Range(box.start - 1, 0, box.end - 1, 0);
    const thread = before ?? this.create(uri, range, box.comments);
    if (!thread.range?.isEqual(range)) thread.range = range;
    if (box.talk) this.showTalk(thread, box.talk, box.comments);
    return thread;
  }

  /** 返事が来ても枠は作り直さない。書きかけが消えてしまうため */
  private showTalk(thread: vscode.CommentThread, talk: Comment, comments: BoxComment[]): void {
    const state = `${talk.状態}${talk.やりとり.length}`;
    if (this.talkStates.get(thread) === state) return;
    this.talkStates.set(thread, state);
    this.numbers.set(thread, talk.番号);
    thread.comments = comments;
    thread.canReply = true;
    thread.state = vscode.CommentThreadState.Unresolved;
    thread.contextValue = isUnanswered(talk) ? ASKED : ANSWERED;
    thread.collapsibleState = isReplied(talk) ? vscode.CommentThreadCollapsibleState.Expanded : vscode.CommentThreadCollapsibleState.Collapsed;
  }

  private create(uri: vscode.Uri, range: vscode.Range, comments: BoxComment[]): vscode.CommentThread {
    const thread = this.controller.createCommentThread(uri, range, comments);
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
    thread.state = vscode.CommentThreadState.Resolved;
    thread.canReply = false;
    thread.label = " ";
    return thread;
  }
}

/** 同じ行に何枚も重ねると選べないので、1つの枠にまとめる。同じ中身が2か所にあれば、順番で区別する */
function boxesOf(entries: Entry[]): Box[] {
  const places = new Map<string, Entry[]>();
  entries.forEach((entry) => places.set(`${entry.end}`, [...(places.get(`${entry.end}`) ?? []), entry]));
  const boxes = [...places.values()].map((group) => ({ text: textOf(group), start: group[0].start, end: group[0].end, comments: group.map((entry) => entry.comment) }));
  return boxes.map(({ text, ...box }, index) => ({ ...box, key: `${boxes.slice(0, index).filter((other) => other.text === text).length}${text}` }));
}

const textOf = (entries: Entry[]): string => JSON.stringify(entries.map(({ comment }) => [comment.author.name, (comment.body as vscode.MarkdownString).value]));

/** 例も、whyと同じ鉛筆で書き換えられる */
const whyComment = (body: vscode.MarkdownString, why: BoxComment["why"], name: RemarkKind = "why"): BoxComment => ({ author: { name }, body, mode: vscode.CommentMode.Preview, contextValue: "why", why });

const noteComment = (note: KeptNote): BoxComment => ({ author: { name: note.問い }, body: new vscode.MarkdownString(note.答え), mode: vscode.CommentMode.Preview, contextValue: "note", note });

function talkBox(comment: Comment, start: number, end: number): Box {
  const comments = comment.やりとり.map(({ だれ, 文 }): BoxComment => ({ author: { name: TALKERS[だれ] ?? だれ }, body: new vscode.MarkdownString(文), mode: vscode.CommentMode.Preview }));
  return { key: `コメント${comment.番号}`, start, end, comments, talk: comment };
}

const textIn = (document: vscode.TextDocument, first: number, last: number): string =>
  Array.from({ length: last - first + 1 }, (_, offset) => document.lineAt(first + offset).text).join("\n");

/** 行の頭まで選んだときは、その行を含めない。0始まり */
export function lastLineOf({ start, end }: vscode.Selection): number {
  return end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
}

function lensOf({ kind, lineNow, text, origin }: Located): vscode.CodeLens {
  const title = `${kind === "注意" ? WARNING_ICON : ""}${text.replace(/`/g, "").replace(/\$\(/g, "\\$(")}`;
  return new vscode.CodeLens(new vscode.Range(lineNow - 1, 0, lineNow - 1, 0), { title, command: origin ? EDIT_WHAT : "", arguments: [origin], tooltip: text });
}
