import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { CodePane, SCHEME } from "./code";
import { Display } from "./display";
import { excludeAiFolder } from "./exclude";
import { chooseFeature } from "./picker";
import { askText, codePlace, createText, fixText, QUESTIONS, remakeText, SKILL_OF } from "./request";
import { requestTarget } from "./requestFile";
import { hasUnread } from "./status";
import { Change, Store } from "./store";
import { typeInTerminal } from "./terminal";
import { Node, RepositoryTree, ScreenTree, statusDecorations } from "./tree";

const SELECTED_FEATURE = "selectedFeature";
const OTHER_UNREAD = "aiDesk.otherUnread";
const HAS_FEATURES = "aiDesk.hasFeatures";
const ACTIVE = "aiDesk.active";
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
  private readonly screenView: vscode.TreeView<Node>;
  private readonly repositoryView: vscode.TreeView<string>;
  private readonly display: Display;
  private readonly disposables: vscode.Disposable[];
  private pending: Change[] = [];
  private reloadTimer: NodeJS.Timeout | undefined;

  constructor(private readonly root: string, private readonly memory: vscode.Memento, extension: vscode.Uri) {
    const settings = vscode.workspace.getConfiguration("aiDesk");
    const skills = settings.get("skillsPath", "").replace(HOME, os.homedir());
    this.store = new Store(root, { python: settings.get("pythonPath", "python3"), skills });
    this.screens = new ScreenTree(this.store);
    this.repository = new RepositoryTree(this.store);
    this.screens.feature = memory.get<string>(SELECTED_FEATURE);
    this.screenView = vscode.window.createTreeView("aiDesk.screens", { treeDataProvider: this.screens });
    this.repositoryView = vscode.window.createTreeView("aiDesk.repository", { treeDataProvider: this.repository });
    const code = new CodePane(root);
    this.display = new Display(this.store, code, vscode.Uri.joinPath(extension, "media"), {
      onSeen: () => this.refreshLists(),
      onPage: (page) => void this.repositoryView.reveal(page, { select: true, focus: false }),
      run: (action) => void reportErrors(action),
      onCreate: (skill, name) => this.type(createText(this.prefix, skill, name)),
      onRequest: (request) => this.sendRequest(request),
      onFix: (target) => this.type(fixText(this.prefix, target)),
    });
    const choose = () => reportErrors(async () => this.choose());
    this.disposables = [
      this.screenView,
      this.repositoryView,
      this.display,
      code,
      vscode.window.registerFileDecorationProvider(statusDecorations),
      vscode.commands.registerCommand("aiDesk.chooseFeature", choose),
      vscode.commands.registerCommand("aiDesk.chooseFeatureUnread", choose),
      vscode.commands.registerCommand("aiDesk.open", (node: Node) => reportErrors(() => this.open(node))),
      vscode.commands.registerCommand("aiDesk.openPage", (page: string) => reportErrors(() => this.display.open({ kind: "解説", page }))),
      vscode.commands.registerCommand("aiDesk.addFeature", () => reportErrors(() => this.display.open({ kind: "依頼" }))),
      vscode.commands.registerCommand("aiDesk.remake", (node: Node) => this.remake(node)),
      ...Object.entries(QUESTIONS).map(([name, question]) => vscode.commands.registerCommand(`aiDesk.ask.${name}`, () => this.ask(question))),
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
    const isEndAtLineHead = selection.end.character === 0 && selection.end.line > selection.start.line;
    const lastLine = selection.end.line + (isEndAtLineHead ? 0 : 1);
    const isPlan = document.uri.scheme === SCHEME;
    const file = isPlan ? document.uri.path.slice(1) : vscode.workspace.asRelativePath(document.uri, false);
    return `${isPlan ? `${this.screens.feature} の計画の` : ""}${codePlace(file, selection.start.line + 1, lastLine)}`;
  }

  // ---- 表示 ----
  private refresh(): void {
    this.display.refresh();
    this.refreshLists();
  }

  private refreshLists(): void {
    this.showTitle();
    this.screens.refresh();
    this.repository.refresh();
    void vscode.commands.executeCommand("setContext", HAS_FEATURES, this.store.names.length > 0);
    void vscode.commands.executeCommand("setContext", OTHER_UNREAD, this.hasOtherUnread());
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
    this.store.refreshBasedOn();
    this.forgetMissingFeature();
    this.refresh();
  }
}

function changedFeatures(changes: Change[]): string[] {
  return [...new Set(changes.flatMap((change) => (change.kind === "機能" ? [change.name] : [])))];
}

async function reportErrors(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(`ai-desk: ${error instanceof Error ? error.message : error}`);
  }
}
