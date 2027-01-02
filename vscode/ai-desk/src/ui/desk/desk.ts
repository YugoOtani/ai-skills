/** 全体の組み立て。部品をつなぎ、変化があったら表示を新しくする */
import * as os from "node:os";
import * as vscode from "vscode";
import { Change } from "../../domain/artifacts/aiFolder";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { excludeAiFolder } from "../../domain/artifacts/gitExclude";
import { Tools } from "../../domain/artifacts/skillScripts";
import { addComment, appendComment, closeComment, dropComment } from "../../domain/comments/commentFile";
import { ListedComment } from "../../domain/comments/commentList";
import { EditTarget, Outcome, saveEdit } from "../../domain/editing/textEdit";
import { TextChange } from "../../domain/editing/textPath";
import { QUESTIONS } from "../../domain/requests/terminalText";
import { CodeNotes } from "../code/codeNotes";
import { CodePane } from "../code/codePane";
import { DocumentLines } from "../code/documentLines";
import { fileOf } from "../code/documentUris";
import { Explained } from "../code/explainedCode";
import { urisByDecision } from "../code/stepUris";
import { adoptedWhys } from "../code/stepWhys";
import { DeskLists } from "../lists/deskLists";
import { chooseFeature } from "../lists/featurePicker";
import { ScreenNode } from "../lists/screenTree";
import { ScreenDisplay } from "../screen/screenDisplay";
import { ACTIVE, ADOPTED_STEPS, REJECTED_STEPS, setContext, UNDECIDED_STEPS } from "../shared/contextKeys";
import { reportErrors } from "../shared/errorReport";
import { FeatureSelection } from "../shared/featureSelection";
import { AiFolderWatcher } from "./aiFolderWatcher";
import { CommentActions } from "./commentActions";
import { SaveQueue } from "./saveQueue";
import { selectedCode } from "./selectedCode";
import { StepActions } from "./stepActions";
import { TerminalRequests } from "./terminalRequests";

const HOME = /^~(?=\/|$)/;

export class Desk implements vscode.Disposable {
  private readonly store: ArtifactStore;
  private readonly selection: FeatureSelection;
  private readonly lists: DeskLists;
  private readonly terminal: TerminalRequests;
  private readonly notes: CodeNotes;
  private readonly code: CodePane;
  private readonly display: ScreenDisplay;
  private readonly comments: CommentActions;
  private readonly steps: StepActions;
  private readonly saves = new SaveQueue();
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly root: string, memory: vscode.Memento, extension: vscode.Uri) {
    const lines = new DocumentLines();
    this.store = new ArtifactStore(root, toolsInSettings());
    this.selection = new FeatureSelection(this.store, memory);
    this.lists = new DeskLists(this.store, this.selection);
    this.terminal = new TerminalRequests(root, this.selection);
    this.notes = this.createNotes(lines, memory);
    this.code = new CodePane(root, this.notes);
    this.display = this.createDisplay(lines, vscode.Uri.joinPath(extension, "media"));
    this.comments = new CommentActions(this.store, this.selection, this.display, this.code, this.notes, { onChanged: () => this.refreshRecords(), onSeen: () => this.lists.refresh() });
    this.steps = new StepActions(this.store, this.selection, this.saves, () => this.refreshRecords());
    this.disposables = [
      this.lists,
      this.display,
      this.code,
      this.notes,
      vscode.window.onDidChangeTextEditorSelection((event) => this.followCursor(event.textEditor)),
      ...this.registerCommands(),
      new AiFolderWatcher(root, this.store.files, (changes) => void reportErrors(() => this.reload(changes))),
    ];
  }

  async start(): Promise<void> {
    setContext(ACTIVE, true);
    if (this.store.files.exists) await excludeAiFolder(this.root);
    await this.store.loadAll(this.selection.feature);
    this.selection.forgetMissing();
    this.refresh();
  }

  dispose(): void {
    this.disposables.forEach((disposable) => disposable.dispose());
  }

  // ---- 部品をつなぐ ----
  private createNotes(lines: DocumentLines, memory: vscode.Memento): CodeNotes {
    return new CodeNotes(this.root, lines, memory, {
      onRemoveNote: (note) => this.comments.removeNote(note),
      onAdd: (place, body) => this.comments.changeSelected((file) => addComment(file, place, body)),
      onAppend: (number, body) => this.comments.changeSelected((file) => appendComment(file, number, body)),
      onClose: (number) => this.comments.changeSelected((file) => closeComment(file, number)),
      onDrop: (number) => this.comments.changeSelected((file) => dropComment(file, number)),
      onEdit: (source, change) => this.edit({ source, feature: this.selection.feature }, change),
    });
  }

  private createDisplay(lines: DocumentLines, media: vscode.Uri): ScreenDisplay {
    return new ScreenDisplay(this.store, this.code, lines, media, {
      onSeen: () => this.lists.refresh(),
      onPage: (page) => this.lists.revealPage(page),
      onScene: (screen, child) => this.lists.revealScreen(screen, child),
      run: (action) => void reportErrors(action),
      onCreate: (skill, feature) => this.terminal.create(skill, feature),
      onRequest: (request) => this.terminal.createFromRequest(request),
      onFix: (target) => this.terminal.fix(target),
      onNotesChanged: () => this.refreshRecords(),
      onFocus: () => this.showNotes(),
      onEdit: (target, change) => this.edit(target, change),
    });
  }

  private registerCommands(): vscode.Disposable[] {
    const { display, comments, steps, terminal } = this;
    const commands: Record<string, (argument: any) => unknown> = {
      chooseFeature: () => this.chooseFeature(),
      chooseFeatureUnread: () => this.chooseFeature(),
      addFeature: () => reportErrors(() => display.open({ kind: "依頼" })),
      open: (node: ScreenNode) => reportErrors(() => this.openNode(node)),
      openPage: (page: string) => reportErrors(() => display.open({ kind: "解説", page })),
      remake: (node: ScreenNode) => terminal.remake(node),
      ...this.askCommands(),
      edit: () => display.edit(),
      next: () => reportErrors(() => display.move(1)),
      previous: () => reportErrors(() => display.move(-1)),
      adopt: (uri: vscode.Uri) => steps.adoptAt(uri),
      reject: (uri: vscode.Uri) => steps.rejectAt(uri),
      undoDecision: (uri: vscode.Uri) => steps.undoAt(uri),
      comment: () => this.composeComment(),
      sendComments: () => terminal.answerComments(this.lists.namesToSend),
      openComment: (listed: ListedComment) => reportErrors(() => comments.open(listed)),
      dropListedComment: (listed: ListedComment) => comments.changeListed(listed, dropComment),
      closeListedComment: (listed: ListedComment) => comments.changeListed(listed, closeComment),
      openCodeReply: () => reportErrors(() => comments.openCodeReply()),
    };
    return Object.entries(commands).map(([name, run]) => vscode.commands.registerCommand(`aiDesk.${name}`, run));
  }

  private askCommands(): Record<string, () => void> {
    return Object.fromEntries(Object.entries(QUESTIONS).map(([name, question]) => [`ask.${name}`, () => this.terminal.ask(this.askedPlace, question)]));
  }

  // ---- 操作 ----
  private async chooseFeature(): Promise<void> {
    await reportErrors(async () => chooseFeature(this.store, this.selection.feature, (feature) => void reportErrors(() => this.select(feature)), () => this.refresh()));
  }

  private async select(feature: string): Promise<void> {
    await this.selection.select(feature);
    this.refresh();
  }

  private async openNode(node: ScreenNode): Promise<void> {
    const child = node.kind === "項目" ? node.child.name : undefined;
    await this.display.open({ kind: "成果物", feature: this.selection.feature!, screen: node.row.screen.name, child });
  }

  /** 画面を操作していれば画面の文に、そうでなければエディタの行に付ける */
  private composeComment(): void {
    const editor = vscode.window.activeTextEditor;
    const canCommentOnCode = editor && this.selection.feature !== undefined && fileOf(editor.document.uri, this.root) !== undefined;
    if (this.display.active) this.display.compose();
    else if (canCommentOnCode) void reportErrors(() => this.notes.compose(editor));
  }

  private get askedPlace(): string | undefined {
    return this.display.active ? this.display.askedPlace : selectedCode(this.selection.feature);
  }

  private followCursor({ document, selection }: vscode.TextEditor): void {
    if (fileOf(document.uri, this.root) === undefined) return;
    void reportErrors(() => this.display.follow({ document, line: selection.active.line + 1 }));
  }

  private edit(target: EditTarget, change: TextChange): Promise<Outcome> {
    return this.saves.run(() => this.saveAndReload(target, change));
  }

  private async saveAndReload(target: EditTarget, change: TextChange): Promise<Outcome> {
    const outcome = await saveEdit(this.store, target, change);
    if (outcome.kind !== "保存した") return outcome;
    await this.store.reload(target.feature);
    this.refreshRecords();
    return outcome;
  }

  // ---- 新しくする ----
  private async reload(changes: Change[]): Promise<void> {
    if (changes.some((change) => change.kind === "全部")) await this.store.loadAll(this.selection.feature);
    else await Promise.all(changedFeatures(changes).map((name) => this.store.load(name, () => this.refresh())));
    this.store.refreshRecords();
    this.selection.forgetMissing();
    this.refresh();
  }

  private refreshRecords(): void {
    this.store.refreshRecords();
    this.refresh();
  }

  private refresh(): void {
    this.display.refresh();
    this.showNotes();
    this.showDecisions();
    this.lists.refresh();
  }

  private showNotes(): void {
    this.code.refreshWhys(this.store.planOf(this.selection.feature));
    this.notes.show(this.explained());
  }

  /** 場面や処理を開いている間は、採用した断片のwhyを出さない */
  private explained(): Explained | undefined {
    const { feature } = this.selection;
    if (feature === undefined) return undefined;
    const focus = this.display.focusIn(feature);
    const adopted = focus ? [] : adoptedWhys(this.store.planOf(feature));
    return { feature, tasks: this.store.feature(feature)?.sources.タスク.data, notes: this.store.notesOf(feature), comments: this.store.commentsOf(feature), adopted, focus };
  }

  /** エディタの右上に出す、採否のアイコン */
  private showDecisions(): void {
    const { feature } = this.selection;
    const uris = urisByDecision(this.store.planOf(feature), feature === undefined ? [] : this.store.commentsOf(feature));
    setContext(UNDECIDED_STEPS, uris.未決);
    setContext(ADOPTED_STEPS, uris.採用);
    setContext(REJECTED_STEPS, uris.不採用);
  }
}

function toolsInSettings(): Tools {
  const settings = vscode.workspace.getConfiguration("aiDesk");
  return { python: settings.get("pythonPath", "python3"), skills: settings.get("skillsPath", "").replace(HOME, os.homedir()) };
}

const changedFeatures = (changes: Change[]): string[] => [...new Set(changes.flatMap((change) => (change.kind === "機能" ? [change.name] : [])))];
