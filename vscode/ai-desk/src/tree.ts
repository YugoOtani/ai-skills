/** 左の一覧。行の作り方と、点や古い印の付け方 */
import * as path from "node:path";
import * as vscode from "vscode";
import { onboardingContent, parsePlace, Place, readingOf, RELATED, SCREENS, TASKS } from "./screens";
import { ChildRow, contentOf, onboardingStatus, Row, rowsOf, Status } from "./status";
import { Store } from "./store";

const STATUS_SCHEME = "ai-desk-status";
const UNREAD_COLOR = new vscode.ThemeColor("aiDesk.unread");
const PROBLEM_COLOR = new vscode.ThemeColor("list.warningForeground");
const MISSING_COLOR = new vscode.ThemeColor("disabledForeground");
const PROBLEM_MARK = "⚠";
const OLD_MARK = "↻";
const UNREAD_MARK = "●";
const NO_ICON = new vscode.ThemeIcon("blank"); // 指定しないと、ファイルのアイコンが付く
const MAX_MARKS = 2; // FileDecoration の印は2字まで
const LABELS: Record<string, string> = { 図にない変更: "そのほか" };

export type Node =
  | { kind: "画面"; row: Row }
  | { kind: "項目"; row: Row; child: ChildRow }
  | { kind: "コード"; parent: Node; index: number; label: string; place: Place };

export interface Selected {
  feature?: string;
  screen?: string;
  child?: string;
}

export class ScreenTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  selected: Selected = {};

  constructor(private readonly store: () => Store | undefined) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.rows().map((row) => ({ kind: "画面", row }));
    if (node.kind === "画面") return node.row.children.map((child) => ({ kind: "項目", row: node.row, child }));
    if (node.kind === "項目" && this.isOpenTask(node)) return this.readingNodes(node);
    return [];
  }

  getParent(node: Node): Node | undefined {
    if (node.kind === "項目") return { kind: "画面", row: node.row };
    return node.kind === "コード" ? node.parent : undefined;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === "コード") return this.codeItem(node);
    const { name, status } = node.kind === "画面" ? { name: node.row.screen.name, status: node.row.status } : node.child;
    const open = this.isOpen(node);
    const item = new vscode.TreeItem(LABELS[name] ?? name, open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    // 開閉の記憶は id ごとに残る。閉じたときは別の id にして、次に選んだときに必ず開く
    item.id = `${this.idOf(node)}${open ? "#開く" : ""}`;
    item.command = { command: "aiDesk.open", title: "開く", arguments: [node] };
    decorate(item, this.idOf(node), status);
    return item;
  }

  /** 選んだ行。読み直したあとも、選んだ状態を戻すために使う */
  selectedNode(): Node | undefined {
    const row = this.rows().find((candidate) => candidate.screen.name === this.selected.screen);
    const child = row?.children.find((candidate) => candidate.name === this.selected.child);
    if (!row) return undefined;
    return child ? { kind: "項目", row, child } : { kind: "画面", row };
  }

  private rows(): Row[] {
    const store = this.store();
    const feature = store?.feature(this.selected.feature ?? "");
    return store && feature ? rowsOf(feature, store.record.read()) : [];
  }

  /** 選んでいる画面の下だけを開く */
  private isOpen(node: Node): boolean {
    if (node.kind === "画面") return node.row.screen.name === this.selected.screen && node.row.children.length > 0;
    return node.kind === "項目" && this.isOpenTask(node) && this.readingNodes(node).length > 0;
  }

  private isOpenTask(node: Node): boolean {
    return node.kind === "項目" && node.row.screen.name === TASKS && this.selected.screen === TASKS && node.child.name === this.selected.child;
  }

  private readingNodes(node: Node): Node[] {
    const tasks = this.store()?.feature(this.selected.feature ?? "")?.sources.タスク.data;
    if (node.kind !== "項目" || !tasks) return [];
    return readingOf(tasks, node.child.name).map(({ label, place }, index) => ({ kind: "コード", parent: node, index, label, place }));
  }

  private codeItem(node: Node & { kind: "コード" }): vscode.TreeItem {
    const item = new vscode.TreeItem(node.label);
    item.id = this.idOf(node);
    item.iconPath = NO_ICON;
    item.tooltip = `${node.place.file}:${node.place.start}-${node.place.end}`;
    item.command = { command: "aiDesk.open", title: "開く", arguments: [node] };
    return item;
  }

  private idOf(node: Node): string {
    if (node.kind === "コード") return `${this.idOf(node.parent)}/${node.index}`;
    const names = [this.selected.feature ?? "", node.row.screen.name, ...(node.kind === "項目" ? [node.child.name] : [])];
    return names.map(encodeURIComponent).join("/");
  }
}

/** リポジトリの解説。機能を切り替えても変わらない */
export class RepositoryTree implements vscode.TreeDataProvider<"解説"> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: () => Store | undefined) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(node?: "解説"): "解説"[] {
    return node || !this.store() ? [] : ["解説"];
  }

  getTreeItem(): vscode.TreeItem {
    const store = this.store()!;
    const item = new vscode.TreeItem("リポジトリの解説");
    item.id = "解説";
    item.command = { command: "aiDesk.openRepository", title: "開く" };
    decorate(item, "解説", onboardingStatus(store.onboarding, store.record.read()));
    return item;
  }
}

// ---- 開いたことの記録 ----
export function markSeen(store: Store, featureName: string, screenName: string, childName?: string): void {
  const feature = store.feature(featureName);
  const screen = SCREENS.find((candidate) => candidate.name === screenName);
  const content = feature && screen && contentOf(screen, feature);
  if (!content) return;
  if (!screen.hasChildren) store.record.markSeen(featureName, screenName, content);
  else if (childName !== undefined) store.record.markChildSeen(featureName, screenName, childName, content as Record<string, unknown>);
}

export function markRepositorySeen(store: Store): void {
  if (store.onboarding.data) store.record.markOnboardingSeen(onboardingContent(store.onboarding.data));
}

/** 画面を押したとき、一緒に開く項目。関連する処理はコードが直接開くので、選ぶまで待つ */
export function firstChildOf(row: Row): string | undefined {
  return row.screen.name === RELATED ? undefined : row.children[0]?.name;
}

/** 関連する処理は、押すとコードを直接開く */
export function codeOf(store: Store, feature: string, row: Row, child: string): Place | undefined {
  if (row.screen.name !== RELATED) return undefined;
  const items: any[] = store.feature(feature)?.sources.タスク.data?.関連する処理 ?? [];
  return parsePlace(items.find((item) => item.見出し === child)?.場所 ?? "");
}

export async function openCode(root: string, place: Place): Promise<void> {
  const selection = new vscode.Range(place.start - 1, 0, place.start - 1, 0);
  const editor = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, place.file)), { selection, preserveFocus: true });
  editor.revealRange(new vscode.Range(place.start - 1, 0, place.end - 1, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

// ---- 点と印 ----
/** 状態を場所の名前に入れる。状態が変わると別の場所になり、印が付け直される */
function decorate(item: vscode.TreeItem, id: string, status: Status): void {
  item.iconPath = NO_ICON;
  item.resourceUri = vscode.Uri.from({ scheme: STATUS_SCHEME, path: `/${id}`, query: marksOf(status) || (status.missing ? "missing" : "") });
  item.tooltip = [...status.problems.slice(0, 1), ...(status.old ? ["仕様の答えが変わりました"] : [])].join("\n") || undefined;
}

function marksOf(status: Status): string {
  return [status.problems.length ? PROBLEM_MARK : "", status.old ? OLD_MARK : "", status.unread ? UNREAD_MARK : ""].join("");
}

export const statusDecorations: vscode.FileDecorationProvider = {
  provideFileDecoration(uri) {
    if (uri.scheme !== STATUS_SCHEME || !uri.query) return undefined;
    if (uri.query === "missing") return { color: MISSING_COLOR };
    return { badge: uri.query.slice(0, MAX_MARKS), color: uri.query.startsWith(PROBLEM_MARK) ? PROBLEM_COLOR : UNREAD_COLOR };
  },
};
