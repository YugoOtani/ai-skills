/** コードのそばの説明。whatと壊しやすいところは行の上、例とwhyと残した質問は行の下の枠に出す */
import * as vscode from "vscode";
import { codePlace } from "../../domain/code/codePlace";
import { CommentPlace } from "../../domain/comments/commentFile";
import { KeptNote } from "../../domain/comments/keptNoteFile";
import { EditTarget, Outcome } from "../../domain/editing/textEdit";
import { TextChange } from "../../domain/editing/textPath";
import { EXPLAINED_FILES, NOTES_SHOWN, setContext } from "../shared/contextKeys";
import { DocumentLines } from "./documentLines";
import { fileOf } from "./documentUris";
import { Explained, ExplainedCode, LocatedRemark } from "./explainedCode";
import { BoxComment, boxesOf } from "./noteBoxes";
import { NoteThreads } from "./noteThreads";
import { lastLineOf } from "./selectedLines";
import { Origin, StepWhy } from "./stepWhys";
import { editWhat } from "./whatInput";
import { WhyEdits } from "./whyEdits";

const CONTROLLER = "ai-desk";
const ASK = "直してほしいこと";
const EDIT_WHAT = "aiDesk.editWhat";
const SETTLE_DELAY = 200;
const WARNING_ICON = "$(warning) ";

interface NoteHandlers {
  onRemoveNote(note: KeptNote): void;
  onAdd(place: CommentPlace, body: string): void;
  onAppend(number: number, body: string): void;
  onClose(number: number): void;
  onDrop(number: number): void;
  onEdit(source: EditTarget["source"], change: TextChange): Promise<Outcome>;
}

export class CodeNotes implements vscode.Disposable, vscode.CodeLensProvider {
  private readonly lensChange = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.lensChange.event;
  private readonly explained: ExplainedCode;
  private readonly threads: NoteThreads;
  private readonly whyEdits: WhyEdits;
  private readonly timers = new Map<vscode.TextDocument, NodeJS.Timeout>();
  private readonly registrations: vscode.Disposable[];
  private isShown: boolean;

  constructor(private readonly root: string, lines: DocumentLines, private readonly memory: vscode.Memento, private readonly handlers: NoteHandlers) {
    // コードのそばに説明とコメントの枠を出し、枠の中でwhyを書き換えられるようにする
    this.explained = new ExplainedCode(root, lines);
    this.threads = new NoteThreads(createController());
    this.whyEdits = new WhyEdits(this.threads, handlers.onEdit, (document) => this.sync(document));

    // コードのそばの説明を出すか消すかを、利用者が前に選んだ状態に戻す
    this.isShown = memory.get(NOTES_SHOWN, true);
    setContext(NOTES_SHOWN, this.isShown);

    // ファイルの開閉や編集と、利用者の操作に、コードのそばの説明を合わせる
    this.registrations = [vscode.languages.registerCodeLensProvider({ scheme: "file" }, this), ...this.watchDocuments(), ...this.registerCommands()];
  }

  dispose(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.threads.dispose();
    this.lensChange.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  private watchDocuments(): vscode.Disposable[] {
    return [
      vscode.workspace.onDidOpenTextDocument((document) => void this.sync(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document)),
      vscode.workspace.onDidChangeTextDocument(({ document }) => this.syncSoon(document)),
    ];
  }

  private registerCommands(): vscode.Disposable[] {
    const { handlers, whyEdits } = this;
    const commands: Record<string, (argument: any) => unknown> = {
      "aiDesk.hideNotes": () => this.toggle(false),
      "aiDesk.showNotes": () => this.toggle(true),
      "aiDesk.removeNote": ({ note }: BoxComment) => note && handlers.onRemoveNote(note),
      "aiDesk.saveComment": ({ thread, text }: vscode.CommentReply) => text.trim() && this.withNumber(thread, (number) => handlers.onAppend(number, text)),
      "aiDesk.closeComment": (thread: vscode.CommentThread) => this.withNumber(thread, (number) => handlers.onClose(number)),
      "aiDesk.dropComment": (thread: vscode.CommentThread) => this.withNumber(thread, (number) => handlers.onDrop(number)),
      [EDIT_WHAT]: (origin: Origin) => editWhat(origin, (change) => handlers.onEdit("タスク", change)),
      "aiDesk.editWhy": (why: BoxComment) => whyEdits.start(why),
      "aiDesk.saveWhy": (why: BoxComment) => whyEdits.finish(why),
      "aiDesk.cancelWhy": (why: BoxComment) => whyEdits.cancel(why),
    };
    return Object.entries(commands).map(([name, run]) => vscode.commands.registerCommand(name, run));
  }

  // ---- 出すものを変える ----
  /** 機能や画面を切り替えたときと、データが変わったときに呼ぶ */
  show(explained: Explained | undefined): void {
    this.explained.replace(explained);
    this.redraw();
  }

  /** 差分は1つずつ見るので、前の断片の分は消える */
  showStep(uri: vscode.Uri, key: string, whys: StepWhy[]): void {
    this.explained.replaceStep(uri, key, whys);
    this.redraw();
  }

  private async toggle(isShown: boolean): Promise<void> {
    // コードのそばの説明とコメントを、まとめて出すか消す
    this.isShown = isShown;
    setContext(NOTES_SHOWN, isShown);
    this.redraw();

    // 説明を出すか消すかの選択を、VS Codeを開き直しても残す
    await this.memory.update(NOTES_SHOWN, isShown);
  }

  // ---- 描く ----
  async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    return this.isShown ? (await this.explained.remarksAbove(document)).map(lensOf) : [];
  }

  private redraw(): void {
    // 説明のあるファイルにだけ、説明の表示を切り替えるアイコンを出す
    setContext(EXPLAINED_FILES, this.explained.files);

    // 開いているすべてのファイルで、行の上の説明と行の下の枠を今の内容にする
    this.lensChange.fire();
    vscode.workspace.textDocuments.forEach((document) => void this.sync(document));
  }

  /** 枠を、今のデータと文に合わせる。待つ間に文が変わったら、次の回に任せる */
  private async sync(document: vscode.TextDocument): Promise<void> {
    // リポジトリの外のファイルには、説明やコメントの枠を出さない
    if (fileOf(document.uri, this.root) === undefined) return;

    // 説明が付く行を、今のファイルの文に合わせて決める
    const { version } = document;
    const entries = this.isShown ? await this.explained.entriesIn(document) : [];

    // 行を決めている間にファイルが閉じられるか編集されたら、古い位置に枠を出さない
    if (document.isClosed || document.version !== version) return;

    // 説明とコメントの枠を、決まった行に出す。説明を消しているときは、枠もすべて消す
    this.threads.show(document, this.isShown ? [...boxesOf(entries), ...this.explained.talkBoxesIn(document)] : []);
  }

  private syncSoon(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.set(document, setTimeout(() => void this.sync(document), SETTLE_DELAY));
  }

  private forget(document: vscode.TextDocument): void {
    clearTimeout(this.timers.get(document));
    this.timers.delete(document);
    this.threads.forget(document);
  }

  // ---- コメント ----
  /** 行を選んでいなければ、カーソルのある行に付ける。枠の入力欄にはフォーカスを移せず、文字がコードに入るので使わない */
  async compose({ document, selection }: vscode.TextEditor): Promise<void> {
    // コメントを付ける場所を、利用者が選んでいる行に決める。選んでいなければ、カーソルのある行に決める
    const place = this.explained.placeOf(document, selection.start.line, lastLineOf(selection));

    // 利用者に、直してほしいことを書いてもらう。空のままか、やめたときは、コメントを付けない
    const text = await vscode.window.showInputBox({ title: codePlace(place.ファイル!, ...place.行!), placeHolder: ASK, ignoreFocusOut: true });
    if (!text?.trim()) return;

    // 付けたコメントが見えるように、コードのそばの説明を出した状態にして、コメントを残す
    await this.ensureShown();
    this.handlers.onAdd(place, text);
  }

  /** 一覧から選んだコメントの枠を開く */
  async openTalk(number: number): Promise<void> {
    // 選んだコメントの枠が、開いているファイルに出ている状態にする
    await this.ensureShown();
    await Promise.all(vscode.workspace.textDocuments.map((document) => this.sync(document)));

    // 選んだコメントのやりとりを、読めるように開く
    this.threads.expandTalk(number);
  }

  private async ensureShown(): Promise<void> {
    if (!this.isShown) await this.toggle(true);
  }

  private withNumber(thread: vscode.CommentThread, action: (number: number) => void): void {
    const number = this.threads.numberOf(thread);
    if (number !== undefined) action(number);
  }
}

function createController(): vscode.CommentController {
  const controller = vscode.comments.createCommentController(CONTROLLER, "ai-desk");
  controller.options = { placeHolder: ASK, prompt: ASK };
  return controller;
}

function lensOf({ kind, lineNow, text, origin }: LocatedRemark): vscode.CodeLens {
  // 説明の文を行の上に出し、壊しやすいところには警告の印を付ける
  const title = `${kind === "注意" ? WARNING_ICON : ""}${text.replace(/`/g, "").replace(/\$\(/g, "\\$(")}`;

  // 書き換えられる説明は、行の上の文を押すと書き換えられるようにする
  return new vscode.CodeLens(new vscode.Range(lineNow - 1, 0, lineNow - 1, 0), { title, command: origin ? EDIT_WHAT : "", arguments: [origin], tooltip: text });
}
