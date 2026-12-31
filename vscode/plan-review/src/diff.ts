import { execFile } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { ChangedFile, Place, PlanView, Statement, Step } from "./plan";

export const SCHEME = "plan-review";
export const OPEN_SOURCE = "planReview.openSource";
const BASE = "plan-base";
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SOURCE_PLACE = /^(.+?):(\d+)-(\d+)$/;
const runFile = promisify(execFile);

/** 右側。断片の差分とwhy、または今のコードを開く */
export class CodePane implements vscode.Disposable {
  private readonly comments = vscode.comments.createCommentController(SCHEME, "Plan Review");
  private readonly registrations: vscode.Disposable[];
  private threads: vscode.CommentThread[] = [];

  constructor(private view: PlanView) {
    const provider = { provideTextDocumentContent: (uri: vscode.Uri) => readCommitted(this.view.作業場所, uri) };
    this.registrations = [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
      vscode.commands.registerCommand(OPEN_SOURCE, (file: string, first: number, last: number) => this.openBase(file, first, last)),
    ];
  }

  replaceView(view: PlanView): void {
    this.view = view;
  }

  async openStep(step: Step, fileName: string): Promise<void> {
    const file = step.ファイル.find((changed) => changed.ファイル === fileName) ?? step.ファイル[0];
    const before = committedUri(`${step.コミット}^`, file.ファイル);
    const after = committedUri(step.コミット, file.ファイル);
    const title = `${step.番号}. ${step.変更内容}`;
    this.showWhys(step, file, after);
    await vscode.commands.executeCommand("vscode.diff", before, after, title, openOptions(firstChange(file)));
  }

  /** 計画で変わらない場所は、リポジトリの今のコードを見せる */
  async openCurrent(place: Place): Promise<void> {
    const uri = vscode.Uri.file(path.join(this.view.リポジトリ, place.ファイル));
    const document = await vscode.workspace.openTextDocument(uri);
    const line = document.getText().split(/\r?\n/).findIndex((text) => text.trim() === place.先頭.trim());
    await vscode.window.showTextDocument(document, openOptions(Math.max(line, 0)));
  }

  dispose(): void {
    this.comments.dispose();
    this.registrations.forEach((registration) => registration.dispose());
  }

  private showWhys(step: Step, file: ChangedFile, uri: vscode.Uri): void {
    this.threads.forEach((thread) => thread.dispose());
    this.threads = step.文.filter((statement) => statement.ファイル === file.ファイル).map((statement) => this.whyThread(statement, uri));
  }

  private whyThread(statement: Statement, uri: vscode.Uri): vscode.CommentThread {
    const [first, last] = statement.行;
    const range = new vscode.Range(first - 1, 0, last - 1, 0);
    const why = { author: { name: "why" }, body: whyText(statement, this.view.仕様), mode: vscode.CommentMode.Preview };
    const thread = this.comments.createCommentThread(uri, range, [why]);
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
    thread.state = vscode.CommentThreadState.Resolved;
    thread.canReply = false;
    thread.label = " ";
    return thread;
  }

  /** whyの根拠は、計画を作り始めたときの行番号で書かれている */
  private async openBase(file: string, first: number, last: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(committedUri(BASE, file));
    const selection = new vscode.Range(first - 1, 0, last - 1, Number.MAX_SAFE_INTEGER);
    await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Two, preview: true, selection });
  }
}

function committedUri(revision: string, file: string): vscode.Uri {
  return vscode.Uri.from({ scheme: SCHEME, path: `/${file}`, query: revision });
}

/** 足したファイルの左側と、消したファイルの右側は、空にする */
async function readCommitted(work: string, uri: vscode.Uri): Promise<string> {
  const file = uri.path.slice(1);
  const { stdout: listed } = await runFile("git", ["-C", work, "ls-tree", "--name-only", uri.query, "--", file]);
  if (!listed.trim()) return "";
  const { stdout } = await runFile("git", ["-C", work, "show", `${uri.query}:${file}`], { maxBuffer: MAX_FILE_BYTES });
  return stdout;
}

function openOptions(line: number): vscode.TextDocumentShowOptions {
  return { viewColumn: vscode.ViewColumn.Two, preview: true, selection: new vscode.Range(line, 0, line, 0) };
}

/** 差分の右側で、最初に変わる行。0始まり */
function firstChange(file: ChangedFile): number {
  const added = file.行.find(([kind]) => kind === "+");
  const context = file.行.find(([kind]) => kind === " ");
  const line = (added ?? context)?.[1] ?? 1;
  return line - 1;
}

function whyText(statement: Statement, specs: PlanView["仕様"]): vscode.MarkdownString {
  const text = new vscode.MarkdownString(statement.なぜ);
  const sources = (statement.もと ?? []).map((source) => `- ${sourceText(source, specs)}`);
  if (sources.length) text.appendMarkdown(`\n\n${sources.join("\n")}`);
  text.isTrusted = { enabledCommands: [OPEN_SOURCE] };
  return text;
}

function sourceText(source: string, specs: PlanView["仕様"]): string {
  const place = SOURCE_PLACE.exec(source);
  if (place) return sourceLink(source, [place[1], Number(place[2]), Number(place[3])]);
  const [question, answer] = specs[source] ?? [];
  return question ? `${source}: ${question} **${answer}**` : source;
}

function sourceLink(label: string, target: [file: string, first: number, last: number]): string {
  return `[${label}](command:${OPEN_SOURCE}?${encodeURIComponent(JSON.stringify(target))})`;
}
