import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { adoptedWhys, CodePane, stepAt, urisByDecision } from "./code";
import { ListedComment, namesToSend } from "./commentList";
import { addComment, appendComment, closeComment, Comment, dropComment, isNewReply, isOnCode, isReplied, PLAN_CODE } from "./comments";
import { basesOf, cancelRejection, decisionOf, rejectStep } from "./decisions";
import { Display } from "./display";
import { EditTarget, Outcome, saveEdit } from "./edit";
import { excludeAiFolder } from "./exclude";
import { removeNote } from "./keptNotes";
import { PlanView, Step } from "./plan";
import { Lines } from "./lines";
import { CodeNotes, lastLineOf } from "./notes";
import { chooseFeature } from "./picker";
import { askText, codePlace, commentText, createText, fixText, QUESTIONS, remakeText, SKILL_OF } from "./request";
import { requestTarget } from "./requestFile";
import { hasUnread } from "./status";
import { Change, Store } from "./store";
import { TextChange } from "./textPath";
import { typeInTerminal } from "./terminal";
import { fileOf, PLAN_SCHEME } from "./uris";
import { CommentTree, Node, RepositoryTree, ScreenTree, statusDecorations } from "./tree";

const SELECTED_FEATURE = "selectedFeature";
const OTHER_UNREAD = "aiDesk.otherUnread";
const HAS_FEATURES = "aiDesk.hasFeatures";
const ACTIVE = "aiDesk.active";
const HAS_FEATURE = "aiDesk.hasSelectedFeature";
const HAS_OPEN_COMMENTS = "aiDesk.hasOpenComments";
const UNDECIDED = "aiDesk.undecidedSteps";
const ADOPTED = "aiDesk.adoptedSteps";
const REJECTED = "aiDesk.rejectedSteps";
const ADOPT_ALL = "まとめて採用";
const HAS_CODE_REPLY = "aiDesk.hasCodeReply";
/** 一覧の上のアイコンは、マウスを重ねるまで出ない。用があることは、名前の横の丸でいつも見せる */
const DOT = "🟠";
const RELOAD_DELAY = 300;
const HOME = /^~(?=\/|$)/;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const root = rootFolder();
  if (!root) return;
  const desk = new Desk(root, context.workspaceState, context.extensionUri);
  context.subscriptions.push(desk);
  await reportErrors(() => desk.start());
}

/** .ai/ のあるフォルダ。なければ先頭 */
function rootFolder(): string | undefined {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  return folders.find((folder) => fs.existsSync(path.join(folder, ".ai"))) ?? folders[0];
}

class Desk implements vscode.Disposable {
  private readonly store: Store;
  private readonly screens: ScreenTree;
  private readonly repository: RepositoryTree;
  private readonly comments: CommentTree;
  private readonly screenView: vscode.TreeView<Node>;
  private readonly repositoryView: vscode.TreeView<string>;
  private readonly commentView: vscode.TreeView<ListedComment>;
  private readonly display: Display;
  private readonly notes: CodeNotes;
  private readonly code: CodePane;
  private readonly disposables: vscode.Disposable[];
  private saving: Promise<unknown> = Promise.resolve();
  private pending: Change[] = [];
  private reloadTimer: NodeJS.Timeout | undefined;

  constructor(private readonly root: string, private readonly memory: vscode.Memento, extension: vscode.Uri) {
    const settings = vscode.workspace.getConfiguration("aiDesk");
    const skills = settings.get("skillsPath", "").replace(HOME, os.homedir());
    this.store = new Store(root, { python: settings.get("pythonPath", "python3"), skills });
    this.screens = new ScreenTree(this.store);
    this.repository = new RepositoryTree(this.store);
    this.comments = new CommentTree(this.store);
    this.screens.feature = memory.get<string>(SELECTED_FEATURE);
    this.screenView = vscode.window.createTreeView("aiDesk.screens", { treeDataProvider: this.screens });
    this.repositoryView = vscode.window.createTreeView("aiDesk.repository", { treeDataProvider: this.repository });
    this.commentView = vscode.window.createTreeView("aiDesk.comments", { treeDataProvider: this.comments });
    const lines = new Lines();
    this.notes = new CodeNotes(root, lines, memory, {
      onRemoveNote: (note) => this.change(() => removeNote(this.store.notesFile(this.screens.feature!), note)),
      onAdd: (place, body) => this.change((file) => addComment(file, place, body)),
      onAppend: (number, body) => this.change((file) => appendComment(file, number, body)),
      onClose: (number) => this.change((file) => closeComment(file, number)),
      onDrop: (number) => this.change((file) => dropComment(file, number)),
      onEdit: (source, change) => this.edit({ source, feature: this.screens.feature }, change),
    });
    this.code = new CodePane(root, this.notes);
    this.display = new Display(this.store, this.code, lines, vscode.Uri.joinPath(extension, "media"), {
      onSeen: () => this.refreshLists(),
      onPage: (page) => void this.repositoryView.reveal(page, { select: true, focus: false }),
      onScene: (screen, child) => {
        const node = this.screens.nodeOf(screen, child);
        if (node) void this.screenView.reveal(node, { select: true, focus: false });
      },
      run: (action) => void reportErrors(action),
      onCreate: (skill, name) => this.type(createText(this.prefix, skill, name)),
      onRequest: (request) => this.sendRequest(request),
      onFix: (target) => this.type(fixText(this.prefix, target)),
      onNotesChanged: () => this.refreshRecords(),
      onFocus: () => this.showNotes(),
      onEdit: (target, change) => this.edit(target, change),
    });
    const choose = () => reportErrors(async () => this.choose());
    this.disposables = [
      this.screenView,
      this.repositoryView,
      this.commentView,
      this.display,
      this.code,
      this.notes,
      vscode.window.onDidChangeTextEditorSelection((event) => this.followCursor(event.textEditor)),
      vscode.window.registerFileDecorationProvider(statusDecorations),
      vscode.commands.registerCommand("aiDesk.chooseFeature", choose),
      vscode.commands.registerCommand("aiDesk.chooseFeatureUnread", choose),
      vscode.commands.registerCommand("aiDesk.open", (node: Node) => reportErrors(() => this.open(node))),
      vscode.commands.registerCommand("aiDesk.openPage", (page: string) => reportErrors(() => this.display.open({ kind: "解説", page }))),
      vscode.commands.registerCommand("aiDesk.addFeature", () => reportErrors(() => this.display.open({ kind: "依頼" }))),
      vscode.commands.registerCommand("aiDesk.remake", (node: Node) => this.remake(node)),
      ...Object.entries(QUESTIONS).map(([name, question]) => vscode.commands.registerCommand(`aiDesk.ask.${name}`, () => this.ask(question))),
      vscode.commands.registerCommand("aiDesk.comment", () => this.compose()),
      vscode.commands.registerCommand("aiDesk.edit", () => this.display.edit()),
      vscode.commands.registerCommand("aiDesk.next", () => reportErrors(() => this.display.move(1))),
      vscode.commands.registerCommand("aiDesk.previous", () => reportErrors(() => this.display.move(-1))),
      vscode.commands.registerCommand("aiDesk.adopt", (uri: vscode.Uri) => this.decide(uri, (step, view) => this.adopt(step, view))),
      vscode.commands.registerCommand("aiDesk.reject", (uri: vscode.Uri) => this.decide(uri, (step) => this.reject(step))),
      vscode.commands.registerCommand("aiDesk.undoDecision", (uri: vscode.Uri) => this.decide(uri, (step, view) => this.undo(step, view))),
      vscode.commands.registerCommand("aiDesk.sendComments", () => this.sendComments()),
      vscode.commands.registerCommand("aiDesk.openComment", (listed: ListedComment) => reportErrors(() => this.openComment(listed))),
      vscode.commands.registerCommand("aiDesk.dropListedComment", (listed: ListedComment) => this.changeListed(listed, dropComment)),
      vscode.commands.registerCommand("aiDesk.closeListedComment", (listed: ListedComment) => this.changeListed(listed, closeComment)),
      vscode.commands.registerCommand("aiDesk.openCodeReply", () => reportErrors(() => this.openCodeReply())),
      this.watch(),
    ];
  }

  async start(): Promise<void> {
    void vscode.commands.executeCommand("setContext", ACTIVE, true);
    if (fs.existsSync(this.store.inAi())) await excludeAiFolder(this.root);
    await this.store.loadAll(this.screens.feature);
    this.forgetMissingFeature();
    this.refresh();
  }

  dispose(): void {
    clearTimeout(this.reloadTimer);
    this.disposables.forEach((disposable) => disposable.dispose());
  }

  // ---- 操作 ----
  private choose(): void {
    chooseFeature(this.store, this.screens.feature, (feature) => void reportErrors(() => this.select(feature)), () => this.refresh());
  }

  private async select(feature: string | undefined): Promise<void> {
    this.screens.feature = feature;
    await this.memory.update(SELECTED_FEATURE, feature);
    this.refresh();
  }

  private async open(node: Node): Promise<void> {
    const child = node.kind === "項目" ? node.child.name : undefined;
    await this.display.open({ kind: "成果物", feature: this.screens.feature!, screen: node.row.screen.name, child });
  }

  /** 一度に1つずつ保存する。続けて保存したとき、先の書き換えを消さないように */
  private edit(target: EditTarget, change: TextChange): Promise<Outcome> {
    const saving = this.saving.then(() => this.saveAndReload(target, change));
    this.saving = saving.catch(() => undefined);
    return saving;
  }

  private async saveAndReload(target: EditTarget, change: TextChange): Promise<Outcome> {
    const outcome = await saveEdit(this.store, target, change);
    if (outcome.kind !== "保存した") return outcome;
    await this.store.reload(target.feature);
    this.refreshRecords();
    return outcome;
  }

  // ---- 計画の採否 ----
  private decide(uri: vscode.Uri, action: (step: Step, view: PlanView) => Promise<void>): void {
    const view: PlanView | undefined = this.store.feature(this.screens.feature ?? "")?.sources.計画.data;
    const step = view && stepAt(view, uri);
    if (step) void reportErrors(() => action(step, view));
  }

  /** 土台の断片がないと当てる場所がないので、見せてから一緒に採用する */
  private async adopt(step: Step, view: PlanView): Promise<void> {
    const bases = basesOf(step, view);
    const comments = this.store.commentsOf(this.screens.feature!);
    const rejected = bases.filter((base) => decisionOf(base, view, comments) === "不採用");
    if (rejected.length) throw new Error(`土台の断片が不採用になっています: ${rejected.map((base) => `「${base.変更内容}」`).join("、")}`);
    if (bases.length && !(await confirmBases(bases))) return;
    await this.moveSteps("adopt", [...bases, step]);
  }

  /** 書き換えの保存と同じ列に並べる。計画のファイルを同時に触らないように */
  private moveSteps(operation: "adopt" | "withdraw", steps: Step[]): Promise<void> {
    const feature = this.screens.feature!;
    const moving = this.saving.then(async () => {
      this.requireSaved(steps);
      try {
        await this.store.moveSteps(operation, feature, steps.map((step) => step.印));
      } finally {
        await this.store.reload(feature); // 途中で止まっても、そこまでの採用は残っている
        this.refreshRecords();
      }
    });
    this.saving = moving.catch(() => undefined);
    return moving;
  }

  /** 保存していない変更があるファイルを書き換えると、エディタの中身と食い違う */
  private requireSaved(steps: Step[]): void {
    const files = steps.flatMap((step) => step.ファイル.map((file) => file.ファイル));
    const unsaved = vscode.workspace.textDocuments.find((document) => document.isDirty && document.uri.scheme === "file" && files.includes(fileOf(document.uri, this.root) ?? ""));
    if (unsaved) throw new Error(`${fileOf(unsaved.uri, this.root)} に保存していない変更があります`);
  }

  private async reject(step: Step): Promise<void> {
    const file = this.store.commentsFile(this.screens.feature!);
    const reason = await vscode.window.showInputBox({ title: step.変更内容, placeHolder: "不採用にする理由", ignoreFocusOut: true });
    if (reason === undefined) return;
    rejectStep(file, step, reason);
    this.refreshRecords();
  }

  private async undo(step: Step, view: PlanView): Promise<void> {
    const feature = this.screens.feature!;
    const comments = this.store.commentsOf(feature);
    if (decisionOf(step, view, comments) === "採用") return this.moveSteps("withdraw", [step]);
    cancelRejection(this.store.commentsFile(feature), step, comments);
    this.refreshRecords();
  }

  private showDecisions(): void {
    const { feature } = this.screens;
    const plan = feature === undefined ? undefined : this.store.feature(feature)?.sources.計画.data;
    const uris = urisByDecision(plan, feature === undefined ? [] : this.store.commentsOf(feature));
    Object.entries({ [UNDECIDED]: uris.未決, [ADOPTED]: uris.採用, [REJECTED]: uris.不採用 }).forEach(([name, list]) => void vscode.commands.executeCommand("setContext", name, list));
  }

  // ---- コメントと残した質問 ----
  /** コードに付けたものは、選んでいる機能のものになる */
  private change(write: (file: string) => void): void {
    void reportErrors(async () => {
      write(this.store.commentsFile(this.screens.feature!));
      this.refreshRecords();
    });
  }

  private compose(): void {
    const editor = vscode.window.activeTextEditor;
    if (this.display.active) this.display.compose();
    else if (editor && this.screens.feature !== undefined && fileOf(editor.document.uri, this.root) !== undefined) void reportErrors(() => this.notes.compose(editor));
  }

  private newCodeReplies(): Comment[] {
    const { feature } = this.screens;
    const seen = this.store.record.read().見た返事[feature ?? ""];
    return feature === undefined ? [] : this.store.commentsOf(feature).filter((comment) => isOnCode(comment) && isNewReply(comment, seen));
  }

  /** まだ見ていない返事を、1つずつ開く */
  private async openCodeReply(): Promise<void> {
    const comment = this.newCodeReplies()[0];
    if (comment) await this.openCodeComment(this.screens.feature!, comment);
  }

  private async openComment({ name, comment }: ListedComment): Promise<void> {
    if (isOnCode(comment)) await this.openCodeComment(name, comment);
    else await this.display.openComment(name, comment);
  }

  private changeListed({ name, comment }: ListedComment, write: (file: string, number: number) => void): void {
    void reportErrors(async () => {
      write(this.store.commentsFile(name), comment.番号);
      this.refreshRecords();
    });
  }

  private sendComments(): void {
    const names = namesToSend(this.comments.listed);
    if (names.length) this.type(commentText(this.prefix, names));
  }

  private async openCodeComment(feature: string, comment: Comment): Promise<void> {
    const { ファイル: file, 行: lines, キー: key, 側: side } = comment.場所;
    const plan = this.store.feature(feature)?.sources.計画.data;
    const step = comment.場所.画面 === PLAN_CODE ? plan?.手順.find((candidate: any) => candidate.印 === key) : undefined;
    if (step) await this.code.openStep(plan, step, file!, side === "前" ? undefined : lines![0]);
    else if (comment.場所.画面 !== PLAN_CODE) await this.code.openCommented(comment.場所);
    else void vscode.window.showWarningMessage(`ai-desk: コメントを付けた断片が、計画にありません。${comment.やりとり.at(-1)!.文}`);
    await this.notes.openTalk(comment.番号);
    if (isReplied(comment)) this.store.record.markRepliesSeen(feature, [comment]);
    this.refreshLists();
  }

  private followCursor({ document, selection }: vscode.TextEditor): void {
    if (fileOf(document.uri, this.root) === undefined) return;
    void reportErrors(() => this.display.follow({ document, line: selection.active.line + 1 }));
  }

  // ---- ターミナル ----
  private get prefix(): string {
    return vscode.workspace.getConfiguration("aiDesk").get("skillPrefix", "/");
  }

  private type(text: string): void {
    typeInTerminal(text, this.root);
  }

  private async sendRequest(request: string): Promise<void> {
    const target = requestTarget(this.root, request, new Date());
    await excludeAiFolder(this.root);
    this.type(createText(this.prefix, "spec-qa", target));
  }

  private remake({ row: { screen } }: Node): void {
    this.type(remakeText(this.prefix, SKILL_OF[screen.source], this.screens.feature!, screen.name));
  }

  private ask(question: string): void {
    const place = this.display.active ? this.display.askedPlace : this.selectedCode();
    if (place) this.type(askText(place, question));
  }

  /** 計画の差分なら、どの機能の計画かも付ける */
  private selectedCode(): string | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) return undefined;
    const { document, selection } = editor;
    const isPlan = document.uri.scheme === PLAN_SCHEME;
    const file = isPlan ? document.uri.path.slice(1) : vscode.workspace.asRelativePath(document.uri, false);
    return `${isPlan ? `${this.screens.feature} の計画の` : ""}${codePlace(file, selection.start.line + 1, lastLineOf(selection) + 1)}`;
  }

  // ---- 表示 ----
  private refresh(): void {
    this.display.refresh();
    this.showNotes();
    this.showDecisions();
    this.refreshLists();
  }

  private showNotes(): void {
    const { feature } = this.screens;
    const sources = feature === undefined ? undefined : this.store.feature(feature)?.sources;
    const tasks = sources?.タスク.data;
    this.code.refreshWhys(sources?.計画.data);
    const focus = feature === undefined ? undefined : this.display.focusIn(feature);
    const adopted = focus ? [] : adoptedWhys(sources?.計画.data);
    this.notes.show(feature === undefined ? undefined : { feature, tasks, notes: this.store.notesOf(feature), comments: this.store.commentsOf(feature), adopted, focus });
  }

  private refreshRecords(): void {
    this.store.refreshRecords();
    this.refresh();
  }

  private refreshLists(): void {
    this.showTitle();
    this.screens.refresh();
    this.repository.refresh();
    this.comments.feature = this.screens.feature;
    this.comments.refresh();
    void vscode.commands.executeCommand("setContext", HAS_FEATURES, this.store.names.length > 0);
    void vscode.commands.executeCommand("setContext", HAS_FEATURE, this.screens.feature !== undefined);
    this.showErrands();
  }

  /** 一覧の上のアイコンと丸 */
  private showErrands(): void {
    const errands = { [OTHER_UNREAD]: this.hasOtherUnread(), [HAS_CODE_REPLY]: this.newCodeReplies().length > 0 };
    const hasOpenComments = namesToSend(this.comments.listed).length > 0;
    Object.entries({ ...errands, [HAS_OPEN_COMMENTS]: hasOpenComments }).forEach(([name, isOn]) => void vscode.commands.executeCommand("setContext", name, isOn));
    this.screenView.description = Object.values(errands).some(Boolean) ? DOT : undefined;
    this.commentView.description = hasOpenComments ? DOT : undefined;
  }

  private showTitle(): void {
    const { feature } = this.screens;
    this.screenView.title = feature === undefined ? "機能" : this.store.titleOf(feature);
  }

  private hasOtherUnread(): boolean {
    const record = this.store.record.read();
    const others = this.store.names.filter((name) => name !== this.screens.feature && !record.片付けた機能.includes(name));
    return others.some((name) => {
      const feature = this.store.feature(name);
      return feature !== undefined && hasUnread(feature, record);
    });
  }

  private forgetMissingFeature(): void {
    const { feature } = this.screens;
    if (feature === undefined || this.store.names.includes(feature)) return;
    this.screens.feature = undefined;
  }

  // ---- ファイルの変化 ----
  private watch(): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.root, ".ai{,/**}"));
    const onChange = (uri: vscode.Uri) => this.reloadSoon(this.store.changeOf(uri.fsPath));
    watcher.onDidCreate(onChange);
    watcher.onDidChange(onChange);
    watcher.onDidDelete(onChange);
    return watcher;
  }

  /** 1回のビルドで続けて書かれるので、落ち着いてからまとめて読み直す */
  private reloadSoon(change: Change): void {
    if (change.kind === "関係ない") return;
    this.pending.push(change);
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => void reportErrors(() => this.reload()), RELOAD_DELAY);
  }

  private async reload(): Promise<void> {
    const changes = this.pending;
    this.pending = [];
    if (changes.some((change) => change.kind === "全部")) await this.store.loadAll(this.screens.feature);
    else await Promise.all(changedFeatures(changes).map((name) => this.store.load(name, () => this.refresh())));
    this.store.refreshRecords();
    this.forgetMissingFeature();
    this.refresh();
  }
}

function changedFeatures(changes: Change[]): string[] {
  return [...new Set(changes.flatMap((change) => (change.kind === "機能" ? [change.name] : [])))];
}

async function confirmBases(bases: Step[]): Promise<boolean> {
  const detail = bases.map((base) => `・${base.変更内容}`).join("\n");
  const message = `この断片が書き換えるコードは、まだ採用していない${bases.length}件が作ります`;
  return (await vscode.window.showInformationMessage(message, { modal: true, detail }, ADOPT_ALL)) === ADOPT_ALL;
}

async function reportErrors(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(`ai-desk: ${error instanceof Error ? error.message : error}`);
  }
}
