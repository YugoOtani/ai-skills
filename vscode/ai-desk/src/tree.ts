/** 左の一覧。行の作り方と、点や古い印の付け方 */
import * as vscode from "vscode";
import { detailOf, labelOf, ListedComment, listedComments, placeLabel } from "./commentList";
import { isReplied, isUnanswered } from "./comments";
import { ChildRow, pageRows, Row, rowsOf, Status } from "./status";
import { REPOSITORY } from "./request";
import { FLOW, FRAGILE, KNOWLEDGE, PLAN, RELATED, SPEC, TESTS } from "./screens";
import { Store } from "./store";

const STATUS_SCHEME = "ai-desk-status";
const UNREAD_COLOR = new vscode.ThemeColor("aiDesk.unread");
const PROBLEM_COLOR = new vscode.ThemeColor("list.warningForeground");
const MISSING_COLOR = new vscode.ThemeColor("disabledForeground");
const PROBLEM_MARK = "⚠";
const OLD_MARK = "↻";
const UNREAD_MARK = "●";
const OPEN_COMMENT = new vscode.ThemeIcon("comment", new vscode.ThemeColor("charts.blue"));
const REPLIED_COMMENT = new vscode.ThemeIcon("comment", UNREAD_COLOR);
const MAX_MARKS = 2; // FileDecoration の印は2字まで
const LABELS: Record<string, string> = { 図にない変更: "そのほか" };
const SCENE_ICON = "arrow-swap";
const RELATED_ICON = "code";
const SCREEN_ICONS: Record<string, string> = { [SPEC]: "book", [TESTS]: "beaker", [KNOWLEDGE]: "mortar-board", [FLOW]: SCENE_ICON, [RELATED]: RELATED_ICON, [FRAGILE]: "flame", [PLAN]: "checklist" };
/** 場面でない項目。ほかは場面のアイコンにする */
const GROUP_ICONS: Record<string, string> = { 型: "symbol-structure", 図にない変更: "ellipsis" };
const PAGE_ICONS: Record<string, string> = { 何をする道具か: "info", 前提知識: "mortar-board", 用語集: "whole-word", アプリ以外のファイル: "settings-gear", UML: "type-hierarchy", ソースファイル: "file-code" };

export type Node =
  | { kind: "画面"; row: Row }
  | { kind: "項目"; row: Row; child: ChildRow };

export class ScreenTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  feature: string | undefined;

  constructor(private readonly store: Store) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.rows().map((row) => ({ kind: "画面", row }));
    return node.kind === "画面" ? node.row.children.map((child) => ({ kind: "項目", row: node.row, child })) : [];
  }

  getParent(node: Node): Node | undefined {
    return node.kind === "項目" ? { kind: "画面", row: node.row } : undefined;
  }

  nodeOf(screen: string, child?: string): Node | undefined {
    const row = this.rows().find((candidate) => candidate.screen.name === screen);
    if (child === undefined) return row && { kind: "画面", row };
    const found = row?.children.find((candidate) => candidate.name === child);
    return row && found && { kind: "項目", row, child: found };
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const { name, status } = node.kind === "画面" ? { name: node.row.screen.name, status: node.row.status } : { name: node.child.label, status: node.child.status };
    const hasChildren = this.getChildren(node).length > 0;
    const item = new vscode.TreeItem(LABELS[name] ?? name, hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    item.id = this.idOf(node); // 開閉はVS Codeが id ごとに覚える。変えると、閉じて位置がずれる
    item.iconPath = hasChildren ? vscode.ThemeIcon.Folder : new vscode.ThemeIcon(iconOf(node));
    // コマンドを付けると、行を押しても開閉しなくなる
    if (!hasChildren) item.command = { command: "aiDesk.open", title: "開く", arguments: [node] };
    if (node.kind === "画面" && node.row.status.old) item.contextValue = "old";
    decorate(item, this.idOf(node), status, node.kind === "項目" ? (LABELS[node.child.name] ?? node.child.name) : undefined);
    return item;
  }

  private rows(): Row[] {
    const feature = this.store.feature(this.feature ?? "");
    return feature ? rowsOf(feature, this.store.record.read()) : [];
  }

  private idOf(node: Node): string {
    const names = [this.feature ?? "", node.row.screen.name, ...(node.kind === "項目" ? [node.child.name] : [])];
    return names.map(encodeURIComponent).join("/");
  }
}

/** リポジトリの解説の6ページ。機能を切り替えても変わらない */
export class RepositoryTree implements vscode.TreeDataProvider<string> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: Store) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(page?: string): string[] {
    return page === undefined ? this.rows().map((row) => row.name) : [];
  }

  getParent(): undefined {
    return undefined;
  }

  getTreeItem(page: string): vscode.TreeItem {
    const item = new vscode.TreeItem(page);
    item.id = page;
    item.iconPath = new vscode.ThemeIcon(PAGE_ICONS[page]);
    item.command = { command: "aiDesk.openPage", title: "開く", arguments: [page] };
    decorate(item, `解説/${encodeURIComponent(page)}`, this.rows().find((row) => row.name === page)!.status);
    return item;
  }

  private rows(): ChildRow[] {
    const record = this.store.record.read();
    return pageRows(this.store.onboarding, record, this.store.commentsOf(REPOSITORY), record.見た返事[REPOSITORY]);
  }
}

/** AIに頼むコメント。選んでいる機能の分と、リポジトリの解説の分を、分けずに並べる */
export class CommentTree implements vscode.TreeDataProvider<ListedComment> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  feature: string | undefined;

  constructor(private readonly store: Store) {}

  get listed(): ListedComment[] {
    const names = [...(this.feature === undefined ? [] : [this.feature]), REPOSITORY];
    return listedComments(names, (name) => this.store.commentsOf(name));
  }

  refresh(): void {
    this.changed.fire();
  }

  getChildren(parent?: ListedComment): ListedComment[] {
    return parent ? [] : this.listed;
  }

  getTreeItem(listed: ListedComment): vscode.TreeItem {
    const { name, comment } = listed;
    const item = new vscode.TreeItem(labelOf(comment));
    item.id = `${encodeURIComponent(name)}/${comment.番号}`;
    item.description = placeLabel(comment);
    item.tooltip = detailOf(comment);
    item.iconPath = isReplied(comment) ? REPLIED_COMMENT : OPEN_COMMENT;
    item.contextValue = isUnanswered(comment) ? "asked" : "answered";
    item.command = { command: "aiDesk.openComment", title: "開く", arguments: [listed] };
    return item;
  }
}

function iconOf(node: Node): string {
  const screen = node.row.screen.name;
  if (node.kind === "画面") return SCREEN_ICONS[screen];
  if (screen === RELATED) return RELATED_ICON;
  return (screen === PLAN ? GROUP_ICONS[node.child.name] : undefined) ?? SCENE_ICON;
}

// ---- 点と印 ----
/** 状態を場所の名前に入れる。状態が変わると別の場所になり、印が付け直される */
function decorate(item: vscode.TreeItem, id: string, status: Status, fullName?: string): void {
  item.resourceUri = vscode.Uri.from({ scheme: STATUS_SCHEME, path: `/${id}`, query: marksOf(status) || (status.missing ? "missing" : "") });
  item.tooltip = [...(fullName ? [fullName] : []), ...status.problems.slice(0, 1), ...(status.old ? ["仕様の答えが変わりました"] : [])].join("\n") || undefined;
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
