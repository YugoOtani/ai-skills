import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { ChangedFile, Place as PlanPlace, PlanView, Statement, Step } from "./plan";
import { Place } from "./screens";

export const SCHEME = "ai-desk-plan";
export const OPEN_SOURCE = "aiDesk.openSource";
const BASE = "plan-base";
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SOURCE_PLACE = /^(.+?):(\d+)-(\d+)$/;
const runFile = promisify(execFile);

/** 右の列。今のコードか、断片の差分とwhyを開く */
export class CodePane implements vscode.Disposable {
  private readonly comments = vscode.comments.createCommentController(SCHEME, "ai-desk");
  private readonly highlight = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor("editor.rangeHighlightBackground") });
  private readonly registrations: vscode.Disposable[];
  private threads: vscode.CommentThread[] = [];

  constructor(private readonly root: string) {
    const provider = { provideTextDocumentContent: (uri: vscode.Uri) => readCommitted(workOf(uri), uri) };
    this.registrations = [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
      vscode.commands.registerCommand(OPEN_SOURCE, (work: string, file: string, first: number, last: number) => this.openBase(work, file, first, last)),
    ];
  }

  /** 今のコードの、決まった範囲 */
  async openPlace({ file, start, end }: Place): Promise<void> {
    await this.openLines(file, start, end);
  }

  async openStep(view: PlanView, step: Step, fileName: string): Promise<void> {
    const file = step.ファイル.find((changed) => changed.ファイル === fileName) ?? step.ファイル[0];
    const before = committedUri(view.作業場所, `${step.コミット}^`, file.ファイル);
    const after = committedUri(view.作業場所, step.コミット, file.ファイル);
    const title = `${step.番号}. ${step.変更内容}`;
    this.showWhys(view, step, file, after);
    await vscode.commands.executeCommand("vscode.diff", before, after, title, openOptions(firstChange(file)));
  }

  /** 計画で変わらない場所は、リポジトリの今のコードを見せる */
  async openCurrent(place: PlanPlace): Promise<void> {
    const document = await vscode.workspace.openTextDocument(this.uriOf(place.ファイル));
    const found = document.getText().split(/\r?\n/).findIndex((text) => text.trim() === place.先頭.trim());
    const start = Math.max(found, 0) + 1;
    await this.openLines(place.ファイル, start, start + place.コード.length - 1);
  }

  dispose(): void {
    this.comments.dispose();
    this.highlight.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  private uriOf(file: string): vscode.Uri {
    return vscode.Uri.file(path.join(this.root, file));
  }

  private async openLines(file: string, start: number, end: number): Promise<void> {
    const editor = await vscode.window.showTextDocument(this.uriOf(file), openOptions(start - 1));
    const lastLine = Math.min(end, editor.document.lineCount) - 1;
    const range = new vscode.Range(start - 1, 0, Math.max(lastLine, start - 1), 0);
    vscode.window.visibleTextEditors.forEach((other) => other.setDecorations(this.highlight, []));
    editor.setDecorations(this.highlight, [range]);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private showWhys(view: PlanView, step: Step, file: ChangedFile, uri: vscode.Uri): void {
    this.threads.forEach((thread) => thread.dispose());
    this.threads = step.文.filter((statement) => statement.ファイル === file.ファイル).map((statement) => this.whyThread(view, statement, uri));
  }

  private whyThread(view: PlanView, statement: Statement, uri: vscode.Uri): vscode.CommentThread {
    const [first, last] = statement.行;
    const range = new vscode.Range(first - 1, 0, last - 1, 0);
    const why = { author: { name: "why" }, body: whyText(statement, view), mode: vscode.CommentMode.Preview };
    const thread = this.comments.createCommentThread(uri, range, [why]);
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
    thread.state = vscode.CommentThreadState.Resolved;
    thread.canReply = false;
    thread.label = " ";
    return thread;
  }

  /** whyの根拠は、計画を作り始めたときの行番号で書かれている */
  private async openBase(work: string, file: string, first: number, last: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(committedUri(work, BASE, file));
    const selection = new vscode.Range(first - 1, 0, last - 1, Number.MAX_SAFE_INTEGER);
    await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Two, preview: true, selection });
  }
}

/** 作業場所は計画ごとに違うので、URIに入れておく */
function committedUri(work: string, revision: string, file: string): vscode.Uri {
  return vscode.Uri.from({ scheme: SCHEME, path: `/${file}`, query: revision, fragment: work });
}

const workOf = (uri: vscode.Uri): string => uri.fragment;

/** 足したファイルの左側と、消したファイルの右側は、空にする */
async function readCommitted(work: string, uri: vscode.Uri): Promise<string> {
  const file = uri.path.slice(1);
  const { stdout: listed } = await runFile("git", ["-C", work, "ls-tree", "--name-only", uri.query, "--", file]);
  if (!listed.trim()) return "";
  const { stdout } = await runFile("git", ["-C", work, "show", `${uri.query}:${file}`], { maxBuffer: MAX_FILE_BYTES });
  return stdout;
}

function openOptions(line: number): vscode.TextDocumentShowOptions {
  return { viewColumn: vscode.ViewColumn.Two, preview: true, preserveFocus: true, selection: new vscode.Range(line, 0, line, 0) };
}

/** 差分の右側で、最初に変わる行。0始まり */
function firstChange(file: ChangedFile): number {
  const added = file.行.find(([kind]) => kind === "+");
  const context = file.行.find(([kind]) => kind === " ");
  const line = (added ?? context)?.[1] ?? 1;
  return line - 1;
}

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
