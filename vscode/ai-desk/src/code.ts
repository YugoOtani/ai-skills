import * as path from "node:path";
import * as vscode from "vscode";
import { readCommitted } from "./baseText";
import { Comment, CommentPlace } from "./comments";
import { Decision, decisionOf } from "./decisions";
import { findBlock } from "./lineMap";
import { AdoptedWhy, CodeNotes, StepWhy } from "./notes";
import { ChangedFile, Place as PlanPlace, PlanView, Statement, Step } from "./plan";
import { Place } from "./screens";
import { itemAt } from "./textPath";
import { baseOf, committedUri, PLAN_SCHEME } from "./uris";

export const OPEN_SOURCE = "aiDesk.openSource";
const BASE = "plan-base";
const SOURCE_PLACE = /^(.+?):(\d+)-(\d+)$/;

/** コードの列。今のコードか、断片の差分とwhyを開く */
export class CodePane implements vscode.Disposable {
  private readonly highlight = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor("editor.rangeHighlightBackground") });
  private readonly registrations: vscode.Disposable[];
  /** 差分を開いている断片 */
  private opened: { work: string; key: string; file: string } | undefined;

  /** 成果物の画面が左の列にあるか */
  hasScreen = false;
  /** 最後に開いたコードと、その開き直し方 */
  private last: { uri: vscode.Uri; reopen: () => Promise<void> } | undefined;

  constructor(private readonly root: string, private readonly notes: CodeNotes) {
    const provider = { provideTextDocumentContent: (uri: vscode.Uri) => readCommitted(baseOf(uri)) };
    this.registrations = [
      vscode.workspace.registerTextDocumentContentProvider(PLAN_SCHEME, provider),
      vscode.commands.registerCommand(OPEN_SOURCE, (work: string, file: string, first: number, last: number) => this.openBase(work, file, first, last)),
    ];
  }

  /** コードだけを見ていた列に画面を開くとき、コードを右の列へ移す */
  async makeRoom(openScreen: () => void): Promise<void> {
    const { last } = this;
    const tab = last && shownTab(last.uri, vscode.ViewColumn.One);
    openScreen();
    if (!last || !tab) return;
    await last.reopen(); // 先に右で開く。保存していない変更があっても、閉じるときに聞かれない
    await vscode.window.tabGroups.close(tab, true);
  }

  /** 画面を閉じたあと、コードを左の列に開く。左に別のファイルがあって右の列が残れば、前のコードは閉じる */
  async openAlone(place: Place): Promise<void> {
    const old = this.last && shownTab(this.last.uri, vscode.ViewColumn.Two);
    await this.openPlace(place);
    if (old && !old.isDirty) await vscode.window.tabGroups.close(old, true);
  }

  /** 今のコードの、決まった範囲 */
  async openPlace({ file, start, end }: Place): Promise<void> {
    await this.openLines(file, start, end);
  }

  /** コメントを付けた行。文が動いていれば付いていき、なければ元の行を見せる */
  async openCommented({ ファイル: file, 行: lines, 文: text }: CommentPlace): Promise<void> {
    const [first, last] = lines!;
    const document = await vscode.workspace.openTextDocument(this.uriOf(file!));
    const start = findBlock(document.getText().split("\n"), text, first) ?? Math.min(first, document.lineCount);
    await this.openPlace({ file: file!, start, end: start + last - first });
  }

  /** line は、差分の右側で見せる行。なければ、最初に変わる行 */
  async openStep(view: PlanView, step: Step, fileName: string, line?: number): Promise<void> {
    const file = step.ファイル.find((changed) => changed.ファイル === fileName) ?? step.ファイル[0];
    const before = committedUri({ work: view.作業場所, revision: `${step.コミット}^`, file: file.ファイル });
    const after = afterUri(view, step, file);
    this.opened = { work: view.作業場所, key: step.印, file: file.ファイル };
    const title = `${step.番号}. ${step.変更内容}`;
    this.notes.showStep(after, step.印, whysOf(view, step, file));
    await this.show(after, async () => void (await vscode.commands.executeCommand("vscode.diff", before, after, title, this.openOptions(line === undefined ? firstChange(file) : line - 1))));
  }

  /** 計画が読み直されたら、開いている差分のwhyも新しくする */
  refreshWhys(view: PlanView | undefined): void {
    const { opened } = this;
    if (!opened || view?.作業場所 !== opened.work) return;
    const step = view.手順.find((candidate) => candidate.印 === opened.key);
    const file = step?.ファイル.find((changed) => changed.ファイル === opened.file);
    if (step && file) this.notes.showStep(afterUri(view, step, file), step.印, whysOf(view, step, file));
  }

  /** 計画で変わらない場所は、リポジトリの今のコードを見せる */
  async openCurrent(place: PlanPlace): Promise<void> {
    const document = await vscode.workspace.openTextDocument(this.uriOf(place.ファイル));
    const found = document.getText().split(/\r?\n/).findIndex((text) => text.trim() === place.先頭.trim());
    const start = Math.max(found, 0) + 1;
    await this.openLines(place.ファイル, start, start + place.コード.length - 1);
  }

  dispose(): void {
    this.highlight.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  private uriOf(file: string): vscode.Uri {
    return vscode.Uri.file(path.join(this.root, file));
  }

  private async show(uri: vscode.Uri, reopen: () => Promise<void>): Promise<void> {
    this.last = { uri, reopen };
    await reopen();
  }

  private get column(): vscode.ViewColumn {
    return this.hasScreen ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private openOptions(line: number): vscode.TextDocumentShowOptions {
    return { viewColumn: this.column, preview: true, preserveFocus: true, selection: new vscode.Range(line, 0, line, 0) };
  }

  private openLines(file: string, start: number, end: number): Promise<void> {
    return this.show(this.uriOf(file), () => this.showLines(file, start, end));
  }

  private async showLines(file: string, start: number, end: number): Promise<void> {
    const editor = await vscode.window.showTextDocument(this.uriOf(file), this.openOptions(start - 1));
    const lastLine = Math.min(end, editor.document.lineCount) - 1;
    const range = new vscode.Range(start - 1, 0, Math.max(lastLine, start - 1), 0);
    vscode.window.visibleTextEditors.forEach((other) => other.setDecorations(this.highlight, []));
    editor.setDecorations(this.highlight, [range]);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  /** whyの根拠は、計画を作り始めたときの行番号で書かれている */
  private async openBase(work: string, file: string, first: number, last: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(committedUri({ work, revision: BASE, file }));
    const selection = new vscode.Range(first - 1, 0, last - 1, Number.MAX_SAFE_INTEGER);
    await this.show(document.uri, async () => void (await vscode.window.showTextDocument(document, { viewColumn: this.column, preview: true, selection })));
  }
}

const afterUri = (view: PlanView, step: Step, file: ChangedFile): vscode.Uri => committedUri({ work: view.作業場所, revision: step.コミット, file: file.ファイル });

/** 差分の右側を開いているURIから、断片を探す */
export const stepAt = (view: PlanView, uri: vscode.Uri): Step | undefined => view.手順.find((step) => step.ファイル.some((file) => afterUri(view, step, file).toString() === uri.toString()));

/** 採否ごとの、差分の右側のURI。エディタの右上に出すアイコンを決める */
export function urisByDecision(view: PlanView | undefined, comments: Comment[]): Record<Decision, string[]> {
  const urisOf = (wanted: Decision) => (view?.手順 ?? []).filter((step) => decisionOf(step, view!, comments) === wanted).flatMap((step) => step.ファイル.map((file) => afterUri(view!, step, file).toString()));
  return { 未決: urisOf("未決"), 採用: urisOf("採用"), 不採用: urisOf("不採用") };
}

/** 採用した断片のwhy。行は、断片を当てた時点のもの */
export function adoptedWhys(view: PlanView | undefined): AdoptedWhy[] {
  const adopted = (view?.手順 ?? []).filter((step) => view!.採用.includes(step.印));
  return adopted.flatMap((step) => step.ファイル.flatMap((file) => whysOf(view!, step, file).map((why) => ({ ...why, base: { work: view!.作業場所, revision: step.コミット, file: file.ファイル } }))));
}

/** その列の一番前に出ているタブが、このファイルか差分なら返す */
function shownTab(uri: vscode.Uri, column: vscode.ViewColumn): vscode.Tab | undefined {
  const tab = vscode.window.tabGroups.all.find((group) => group.viewColumn === column)?.activeTab;
  return tab && uriOfTab(tab)?.toString() === uri.toString() ? tab : undefined;
}

function uriOfTab({ input }: vscode.Tab): vscode.Uri | undefined {
  if (input instanceof vscode.TabInputText) return input.uri;
  return input instanceof vscode.TabInputTextDiff ? input.modified : undefined;
}

/** 差分の右側で、最初に変わる行。0始まり */
function firstChange(file: ChangedFile): number {
  const added = file.行.find(([kind]) => kind === "+");
  const context = file.行.find(([kind]) => kind === " ");
  const line = (added ?? context)?.[1] ?? 1;
  return line - 1;
}

const whysOf = (view: PlanView, step: Step, file: ChangedFile): StepWhy[] =>
  step.文.flatMap((statement, index) => {
    if (statement.ファイル !== file.ファイル) return [];
    const path = ["手順", itemAt(view.手順.indexOf(step), step, "変更内容"), "文", itemAt(index, statement, "文"), "なぜ"];
    return [{ start: statement.行[0], end: statement.行[1], body: whyText(statement, view), origin: { raw: statement.なぜ, paths: [path] } }];
  });

function whyText(statement: Statement, view: PlanView): vscode.MarkdownString {
  const text = new vscode.MarkdownString(statement.なぜ);
  const sources = (statement.もと ?? []).map((source) => `- ${sourceText(source, view)}`);
  if (sources.length) text.appendMarkdown(`\n\n${sources.join("\n")}`);
  text.isTrusted = { enabledCommands: [OPEN_SOURCE] };
  return text;
}

function sourceText(source: string, view: PlanView): string {
  const place = SOURCE_PLACE.exec(source);
  if (place) return sourceLink(source, [view.作業場所, place[1], Number(place[2]), Number(place[3])]);
  const [question, answer] = view.仕様[source] ?? [];
  return question ? `${source}: ${question} **${answer}**` : source;
}

function sourceLink(label: string, target: [work: string, file: string, first: number, last: number]): string {
  return `[${label}](command:${OPEN_SOURCE}?${encodeURIComponent(JSON.stringify(target))})`;
}
