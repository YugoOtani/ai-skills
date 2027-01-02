/** コードの列。今のコードか、断片の差分とwhyを開く */
import * as path from "node:path";
import * as vscode from "vscode";
import { CodePlace } from "../../domain/code/codePlace";
import { readCommitted } from "../../domain/code/committedFile";
import { findBlock } from "../../domain/code/lineMap";
import { CommentPlace } from "../../domain/comments/commentFile";
import { ChangedFile, firstChangedLine, PlanPlace, PlanView, Step } from "../../domain/plan/planView";
import { CodeNotes } from "./codeNotes";
import { baseOf, committedUri, PLAN_SCHEME } from "./documentUris";
import { afterUri, beforeUri } from "./stepUris";
import { OPEN_SOURCE, whysOf } from "./stepWhys";

const BASE = "plan-base";

export class CodePane implements vscode.Disposable {
  private readonly highlight = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor("editor.rangeHighlightBackground") });
  private readonly registrations: vscode.Disposable[];
  /** 差分を開いている断片 */
  private openedStep: { work: string; key: string; file: string } | undefined;
  /** 最後に開いたコードと、その開き直し方 */
  private last: { uri: vscode.Uri; reopen: () => Promise<void> } | undefined;

  /** 成果物の画面が左の列にあるか */
  hasScreen = false;

  constructor(private readonly root: string, private readonly notes: CodeNotes) {
    const provider = { provideTextDocumentContent: (uri: vscode.Uri) => readCommitted(baseOf(uri)) };
    this.registrations = [
      vscode.workspace.registerTextDocumentContentProvider(PLAN_SCHEME, provider),
      vscode.commands.registerCommand(OPEN_SOURCE, (work: string, file: string, first: number, last: number, revision?: string) => this.openBase(work, file, first, last, revision)),
    ];
  }

  dispose(): void {
    this.highlight.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  // ---- 列の入れ替え ----
  /** コードだけを見ていた列に画面を開くとき、コードを右の列へ移す */
  async makeRoom(openScreen: () => void): Promise<void> {
    // 成果物の画面を左の列に開く。左の列にコードが出ていなければ、コードは移さない
    const { last } = this;
    const tab = last && shownTab(last.uri, vscode.ViewColumn.One);
    openScreen();
    if (!last || !tab) return;

    // 左の列に出ていたコードを、右の列へ移す
    await last.reopen(); // 先に右で開く。保存していない変更があっても、閉じるときに聞かれない
    await vscode.window.tabGroups.close(tab, true);
  }

  /** 画面を閉じたあと、コードを左の列に開く。左に別のファイルがあって右の列が残れば、前のコードは閉じる */
  async openAlone(place: CodePlace): Promise<void> {
    // 画面を閉じて空いた左の列に、コードを開く
    const old = this.last && shownTab(this.last.uri, vscode.ViewColumn.Two);
    await this.openPlace(place);

    // 右の列に残った前のコードを閉じる。保存していない変更があれば、閉じない
    if (old && !old.isDirty) await vscode.window.tabGroups.close(old, true);
  }

  // ---- 今のコード ----
  /** 今のコードの、決まった範囲 */
  async openPlace({ file, start, end }: CodePlace): Promise<void> {
    await this.show(this.uriOf(file), () => this.showLines(file, start, end));
  }

  /** コメントを付けた行。文が動いていれば付いていき、なければ元の行を見せる */
  async openCommented({ ファイル: file, 行: lines, 文: text }: CommentPlace): Promise<void> {
    // コメントを付けた文が、今のファイルのどの行にあるかを決める。文がなければ元の行にする
    const [first, last] = lines!;
    const document = await vscode.workspace.openTextDocument(this.uriOf(file!));
    const start = findBlock(document.getText().split("\n"), text, first) ?? Math.min(first, document.lineCount);

    // コメントを付けたときと同じ行数のコードを見せる
    await this.openPlace({ file: file!, start, end: start + last - first });
  }

  /** 計画で変わらない場所は、リポジトリの今のコードを見せる */
  async openCurrent(place: PlanPlace): Promise<void> {
    // 計画の図の場所が、今のファイルのどの行にあるかを決める。見つからなければ、ファイルの先頭にする
    const document = await vscode.workspace.openTextDocument(this.uriOf(place.ファイル));
    const found = document.getText().split(/\r?\n/).findIndex((text) => text.trim() === place.先頭.trim());
    const start = Math.max(found, 0) + 1;

    // 図の場所のコードを、リポジトリの今のファイルで見せる
    await this.openPlace({ file: place.ファイル, start, end: start + place.コード.length - 1 });
  }

  // ---- 計画 ----
  /** line は、差分の右側で見せる行。なければ、最初に変わる行 */
  async openStep(view: PlanView, step: Step, fileName: string, line?: number): Promise<void> {
    // 断片の差分を見せるファイルを決める。指定されたファイルを断片が変えていなければ、断片の最初のファイルにする
    const file = step.ファイル.find((changed) => changed.ファイル === fileName) ?? step.ファイル[0];
    this.openedStep = { work: view.作業場所, key: step.印, file: file.ファイル };

    // 断片の差分を、変更した理由と一緒に見せる
    this.showWhys(view, step, file);
    await this.show(afterUri(view, step, file), () => this.showDiff(view, step, file, line ?? firstChangedLine(file)));
  }

  /** 計画が読み直されたら、開いている差分のwhyも新しくする */
  refreshWhys(view: PlanView | undefined): void {
    // 開いている差分が、読み直した計画のものでなければ、whyを変えない
    const { openedStep: opened } = this;
    if (!opened || view?.作業場所 !== opened.work) return;

    // 読み直した計画にも同じ断片が残っていれば、開いている差分のwhyを新しくする
    const step = view.手順.find((candidate) => candidate.印 === opened.key);
    const file = step?.ファイル.find((changed) => changed.ファイル === opened.file);
    if (step && file) this.showWhys(view, step, file);
  }

  private showWhys(view: PlanView, step: Step, file: ChangedFile): void {
    this.notes.showStep(afterUri(view, step, file), step.印, whysOf(view, step, file));
  }

  /** whyの根拠の行番号は、計画では作り始めたとき、タスクでは「コミット」の時点のもの */
  private async openBase(work: string, file: string, first: number, last: number, revision?: string): Promise<void> {
    // whyの根拠になったコードを、行番号が指す時点のファイルで用意する
    const document = await vscode.workspace.openTextDocument(committedUri({ work, revision: revision ?? BASE, file }));

    // 根拠の行を選んだ状態で見せる
    const selection = new vscode.Range(first - 1, 0, last - 1, Number.MAX_SAFE_INTEGER);
    await this.show(document.uri, async () => void (await vscode.window.showTextDocument(document, { viewColumn: this.column, preview: true, selection })));
  }

  // ---- エディタに出す ----
  private async show(uri: vscode.Uri, reopen: () => Promise<void>): Promise<void> {
    this.last = { uri, reopen };
    await reopen();
  }

  private async showDiff(view: PlanView, step: Step, file: ChangedFile, line: number): Promise<void> {
    const title = `${step.番号}. ${step.変更内容}`;
    await vscode.commands.executeCommand("vscode.diff", beforeUri(view, step, file), afterUri(view, step, file), title, this.openOptions(line));
  }

  private async showLines(file: string, start: number, end: number): Promise<void> {
    // 指定された範囲のコードを開く
    const editor = await vscode.window.showTextDocument(this.uriOf(file), this.openOptions(start));

    // 指定された範囲の行だけに色を付け、見える位置に出す。ファイルの終わりを超える行は除く
    const lastLine = Math.min(end, editor.document.lineCount) - 1;
    const range = new vscode.Range(start - 1, 0, Math.max(lastLine, start - 1), 0);
    this.highlightOnly(editor, range);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private highlightOnly(editor: vscode.TextEditor, range: vscode.Range): void {
    vscode.window.visibleTextEditors.forEach((other) => other.setDecorations(this.highlight, []));
    editor.setDecorations(this.highlight, [range]);
  }

  /** line は1始まり */
  private openOptions(line: number): vscode.TextDocumentShowOptions {
    return { viewColumn: this.column, preview: true, preserveFocus: true, selection: new vscode.Range(line - 1, 0, line - 1, 0) };
  }

  private get column(): vscode.ViewColumn {
    return this.hasScreen ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private uriOf(file: string): vscode.Uri {
    return vscode.Uri.file(path.join(this.root, file));
  }
}

/** その列の一番前に出ているタブが、このファイルか差分なら返す */
function shownTab(uri: vscode.Uri, column: vscode.ViewColumn): vscode.Tab | undefined {
  // エディタの指定された列で、指定されたファイルか差分が一番前に出ているかを確かめる
  const tab = vscode.window.tabGroups.all.find((group) => group.viewColumn === column)?.activeTab;
  return tab && uriOfTab(tab)?.toString() === uri.toString() ? tab : undefined;
}

function uriOfTab({ input }: vscode.Tab): vscode.Uri | undefined {
  if (input instanceof vscode.TabInputText) return input.uri;
  return input instanceof vscode.TabInputTextDiff ? input.modified : undefined;
}
