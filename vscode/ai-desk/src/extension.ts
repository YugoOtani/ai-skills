import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { excludeAiFolder } from "./exclude";
import { chooseFeature } from "./picker";
import { hasUnread } from "./status";
import { Change, Store } from "./store";
import { codeOf, firstChildOf, markRepositorySeen, markSeen, Node, openCode, RepositoryTree, ScreenTree, statusDecorations } from "./tree";

const SELECTED_FEATURE = "selectedFeature";
const OTHER_UNREAD = "aiDesk.otherUnread";
const RELOAD_DELAY = 300;
const HOME = /^~(?=\/|$)/;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const root = rootFolder();
  if (!root) return;
  const desk = new Desk(root, context.workspaceState);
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
  private readonly disposables: vscode.Disposable[];
  private pending: Change[] = [];
  private reloadTimer: NodeJS.Timeout | undefined;

  constructor(private readonly root: string, private readonly memory: vscode.Memento) {
    const settings = vscode.workspace.getConfiguration("aiDesk");
    const skills = settings.get("skillsPath", "").replace(HOME, os.homedir());
    this.store = new Store(root, { python: settings.get("pythonPath", "python3"), skills });
    this.screens = new ScreenTree(() => this.store);
    this.repository = new RepositoryTree(() => this.store);
    this.screens.selected = { feature: memory.get<string>(SELECTED_FEATURE) };
    this.screenView = vscode.window.createTreeView("aiDesk.screens", { treeDataProvider: this.screens });
    const choose = () => reportErrors(async () => this.choose());
    this.disposables = [
      this.screenView,
      vscode.window.registerTreeDataProvider("aiDesk.repository", this.repository),
      vscode.window.registerFileDecorationProvider(statusDecorations),
      vscode.commands.registerCommand("aiDesk.chooseFeature", choose),
      vscode.commands.registerCommand("aiDesk.chooseFeatureUnread", choose),
      vscode.commands.registerCommand("aiDesk.open", (node: Node) => reportErrors(() => this.open(node))),
      vscode.commands.registerCommand("aiDesk.openRepository", () => reportErrors(async () => this.openRepository())),
      this.watch(),
    ];
  }

  async start(): Promise<void> {
    if (fs.existsSync(this.store.inAi())) await excludeAiFolder(this.root);
    this.showTitle();
    await this.store.loadAll(this.screens.selected.feature);
    this.forgetMissingFeature();
    this.refresh();
  }

  dispose(): void {
    clearTimeout(this.reloadTimer);
    this.disposables.forEach((disposable) => disposable.dispose());
  }

  // ---- 操作 ----
  private choose(): void {
    chooseFeature(this.store, this.screens.selected.feature, (feature) => void reportErrors(() => this.select(feature)), () => this.refresh());
  }

  private async select(feature: string | undefined): Promise<void> {
    this.screens.selected = { feature };
    await this.memory.update(SELECTED_FEATURE, feature);
    this.showTitle();
    this.refresh();
  }

  private async open(node: Node): Promise<void> {
    if (node.kind === "コード") return openCode(this.root, node.place);
    const feature = this.screens.selected.feature!;
    const screen = node.row.screen.name;
    const child = node.kind === "項目" ? node.child.name : firstChildOf(node.row);
    this.screens.selected = { feature, screen, child };
    markSeen(this.store, feature, screen, child);
    this.refresh();
    await this.revealSelected();
    const place = child !== undefined && codeOf(this.store, feature, node.row, child);
    if (place) await openCode(this.root, place);
  }

  private openRepository(): void {
    markRepositorySeen(this.store);
    this.refresh();
  }

  // ---- 表示 ----
  private refresh(): void {
    this.screens.refresh();
    this.repository.refresh();
    void vscode.commands.executeCommand("setContext", OTHER_UNREAD, this.hasOtherUnread());
  }

  private showTitle(): void {
    this.screenView.title = this.screens.selected.feature ?? "機能";
  }

  private async revealSelected(): Promise<void> {
    const node = this.screens.selectedNode();
    if (node) await this.screenView.reveal(node, { select: true, focus: false });
  }

  private hasOtherUnread(): boolean {
    const record = this.store.record.read();
    const others = this.store.names.filter((name) => name !== this.screens.selected.feature && !record.片付けた機能.includes(name));
    return others.some((name) => {
      const feature = this.store.feature(name);
      return feature !== undefined && hasUnread(feature, record);
    });
  }

  private forgetMissingFeature(): void {
    const { feature } = this.screens.selected;
    if (feature === undefined || this.store.names.includes(feature)) return;
    this.screens.selected = {};
    this.showTitle();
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
    if (changes.some((change) => change.kind === "全部")) await this.store.loadAll(this.screens.selected.feature);
    else await Promise.all(changedFeatures(changes).map((name) => this.store.load(name)));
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
