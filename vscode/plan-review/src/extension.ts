import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { CodePane } from "./diff";
import { DiagramPane, Selection } from "./diagram";
import { PlanView } from "./plan";
import { Reader } from "./reader";
import { ReviewServer } from "./server";

const PLANS_FOLDER = ".ai/plans";
const PLAN_FILE = "plan.json";
const RELOAD_DELAY = 300;
const ACTIVE = "planReview.active";
let session: ReviewSession | undefined;

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("planReview.start", () => reportErrors(() => start(context))),
    vscode.commands.registerCommand("planReview.next", () => reportErrors(async () => session?.move(1))),
    vscode.commands.registerCommand("planReview.previous", () => reportErrors(async () => session?.move(-1))),
  );
}

export async function deactivate(): Promise<void> {
  await session?.close();
}

async function start(context: vscode.ExtensionContext): Promise<void> {
  const plan = await choosePlan();
  if (!plan) return;
  await session?.close();
  session = await ReviewSession.open(plan, context.extensionUri);
  await session.show();
}

async function choosePlan(): Promise<vscode.Uri | undefined> {
  const files = (await Promise.all((vscode.workspace.workspaceFolders ?? []).map(plansIn))).flat();
  if (!files.length) throw new Error(".ai/plans/ に計画がありません。/plan-impl で作ってください");
  if (files.length === 1) return files[0];
  const items = files.map((file) => ({ label: path.basename(path.dirname(file.fsPath)), description: vscode.workspace.asRelativePath(file), file }));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: "読む計画を選ぶ" });
  return picked?.file;
}

async function plansIn(folder: vscode.WorkspaceFolder): Promise<vscode.Uri[]> {
  const root = vscode.Uri.joinPath(folder.uri, PLANS_FOLDER);
  const names = (await namesIn(root)).filter(([, type]) => type === vscode.FileType.Directory).map(([name]) => name);
  const hasPlan = await Promise.all(names.map(async (name) => (await namesIn(vscode.Uri.joinPath(root, name))).some(([file]) => file === PLAN_FILE)));
  return names.filter((_, index) => hasPlan[index]).map((name) => vscode.Uri.joinPath(root, name, PLAN_FILE));
}

/** フォルダがなければ、空とみなす */
async function namesIn(folder: vscode.Uri): Promise<[string, vscode.FileType][]> {
  return vscode.workspace.fs.readDirectory(folder).then((entries) => entries, () => []);
}

class ReviewSession {
  private readonly reader: Reader;
  private readonly code: CodePane;
  private readonly diagram: DiagramPane;
  private readonly watcher: vscode.FileSystemWatcher;
  private reloadTimer: NodeJS.Timeout | undefined;
  private closed = false;

  static async open(plan: vscode.Uri, extension: vscode.Uri): Promise<ReviewSession> {
    const settings = vscode.workspace.getConfiguration("planReview");
    const script = vscode.Uri.joinPath(extension, "python", "review.py").fsPath;
    const planImpl = settings.get("planImplPath", "").replace(/^~(?=\/|$)/, os.homedir());
    const server = await ReviewServer.start(path.dirname(plan.fsPath), { python: settings.get("pythonPath", "python3"), script, planImpl });
    const view = await server.view();
    return new ReviewSession(plan, extension, server, view);
  }

  private constructor(plan: vscode.Uri, extension: vscode.Uri, private readonly server: ReviewServer, private view: PlanView) {
    const media = vscode.Uri.joinPath(extension, "media");
    this.reader = new Reader(view);
    this.code = new CodePane(view);
    this.diagram = new DiagramPane(media, view.機能, (selection) => reportErrors(() => this.select(selection)), () => void this.close());
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(plan.fsPath), PLAN_FILE));
    this.watcher.onDidChange(() => this.reloadSoon());
    this.watcher.onDidCreate(() => this.reloadSoon());
    void vscode.commands.executeCommand("setContext", ACTIVE, true);
  }

  async show(): Promise<void> {
    this.warnAboutDiagram();
    await this.openStep();
  }

  async move(offset: number): Promise<void> {
    if (this.reader.move(offset)) return this.openStep();
    void vscode.window.showInformationMessage(offset > 0 ? "最後の断片です" : "最初の断片です");
  }

  /** 同じ計画をすぐ開き直せるように、サーバーが止まるまで待つ */
  async close(): Promise<void> {
    if (this.closed) return this.server.stop();
    this.closed = true;
    clearTimeout(this.reloadTimer);
    this.watcher.dispose();
    this.code.dispose();
    this.diagram.dispose();
    void vscode.commands.executeCommand("setContext", ACTIVE, false);
    await this.server.stop();
  }

  private async select(selection: Selection): Promise<void> {
    if ("tab" in selection) return this.openPlace(this.reader.selectTab(selection.tab));
    if ("place" in selection) return this.openPlace(this.reader.selectPlace(selection.place));
    const step = this.view.手順.find((candidate) => candidate.印 === selection.step);
    if (!step) return;
    this.reader.goTo(step);
    this.reader.file = selection.file ?? this.reader.file;
    await this.openStep();
  }

  private async openPlace(hasStep: boolean): Promise<void> {
    if (hasStep) return this.openStep();
    this.diagram.show(this.view, this.reader);
    if (this.reader.place) await this.code.openCurrent(this.reader.place);
  }

  private async openStep(): Promise<void> {
    this.diagram.show(this.view, this.reader);
    await this.code.openStep(this.reader.step, this.reader.file);
  }

  /** build は続けて何度も書くことがあるので、落ち着いてから1回だけ読み直す */
  private reloadSoon(): void {
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => reportErrors(() => this.reload()), RELOAD_DELAY);
  }

  private async reload(): Promise<void> {
    const view = await this.server.reload();
    if (this.closed || view.版 === this.view.版) return;
    this.view = view;
    this.code.replaceView(view);
    this.reader.replaceView(view);
    await this.show();
    void vscode.window.showInformationMessage("計画が新しくなったので、読み直しました");
  }

  private warnAboutDiagram(): void {
    if (!this.view.図の問題.length) return;
    void vscode.window.showWarningMessage(`図がコードと合わないので、断片を順に並べます。${this.view.図の問題.join("。")}`);
  }
}

async function reportErrors(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(`Plan Review: ${error instanceof Error ? error.message : error}`);
  }
}
