/** 「機能」欄。選んでいる機能の画面と、その下の項目 */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { FLOW, FRAGILE, KNOWLEDGE, PLAN, RELATED, SPEC, TESTS } from "../../domain/artifacts/screenCatalog";
import { ChildRow, rowsOf, ScreenRow, Status } from "../../domain/artifacts/screenStatus";
import { FeatureSelection } from "../shared/featureSelection";
import { decorate } from "./statusDecoration";

const LABELS: Record<string, string> = { 図にない変更: "そのほか" };
const CODE_ICON = "code";
const SCREEN_ICONS: Record<string, string> = { [SPEC]: "book", [TESTS]: "beaker", [KNOWLEDGE]: "mortar-board", [FLOW]: CODE_ICON, [RELATED]: CODE_ICON, [FRAGILE]: "flame", [PLAN]: "checklist" };
/** 計画の、場面でない項目。ほかの項目はコードのアイコンにする */
const GROUP_ICONS: Record<string, string> = { 型: "symbol-structure", 図にない変更: "ellipsis" };

export type ScreenNode =
  | { kind: "画面"; row: ScreenRow }
  | { kind: "項目"; row: ScreenRow; child: ChildRow };

export class ScreenTree implements vscode.TreeDataProvider<ScreenNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: ArtifactStore, private readonly selection: FeatureSelection) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(node?: ScreenNode): ScreenNode[] {
    if (!node) return this.rows().map((row) => ({ kind: "画面", row }));
    return node.kind === "画面" ? node.row.children.map((child) => ({ kind: "項目", row: node.row, child })) : [];
  }

  getParent(node: ScreenNode): ScreenNode | undefined {
    return node.kind === "項目" ? { kind: "画面", row: node.row } : undefined;
  }

  nodeOf(screen: string, child?: string): ScreenNode | undefined {
    // 指定された画面の行を、選んでいる機能の一覧から見つける
    const row = this.rows().find((candidate) => candidate.screen.name === screen);
    if (child === undefined) return row && { kind: "画面", row };

    // 指定された項目の行を、左の一覧で画面の行の下に並ぶ項目から見つける
    const found = row?.children.find((candidate) => candidate.name === child);
    return row && found && { kind: "項目", row, child: found };
  }

  getTreeItem(node: ScreenNode): vscode.TreeItem {
    // 下に項目が並ぶ行は開閉できるフォルダにし、項目のない行は押すと画面が開くようにする
    const hasChildren = this.getChildren(node).length > 0;
    const item = hasChildren ? folderItem(labelOfNode(node)) : openingItem(node);
    item.id = this.idOf(node); // 開閉はVS Codeが id ごとに覚える。変えると、閉じて位置がずれる

    // 古くなった画面の行に、作り直すアイコンを出す
    if (node.kind === "画面" && node.row.status.old) item.contextValue = "old";

    // 行に、未作成・未読・古い・問題ありの印を付ける。項目の行では、省かない名前も見られるようにする
    decorate(item, item.id, statusOf(node), node.kind === "項目" ? shownName(node.child.name) : undefined);
    return item;
  }

  private rows(): ScreenRow[] {
    const feature = this.store.feature(this.selection.feature ?? "");
    return feature ? rowsOf(feature, this.store.record.read()) : [];
  }

  private idOf(node: ScreenNode): string {
    const names = [this.selection.feature ?? "", node.row.screen.name, ...(node.kind === "項目" ? [node.child.name] : [])];
    return names.map(encodeURIComponent).join("/");
  }
}

/** コマンドを付けると、行を押しても開閉しなくなるので付けない */
function folderItem(label: string): vscode.TreeItem {
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Collapsed);
  item.iconPath = vscode.ThemeIcon.Folder;
  return item;
}

function openingItem(node: ScreenNode): vscode.TreeItem {
  const item = new vscode.TreeItem(labelOfNode(node), vscode.TreeItemCollapsibleState.None);
  item.iconPath = new vscode.ThemeIcon(iconOf(node));
  item.command = { command: "aiDesk.open", title: "開く", arguments: [node] };
  return item;
}

const shownName = (name: string): string => LABELS[name] ?? name;

const labelOfNode = (node: ScreenNode): string => shownName(node.kind === "画面" ? node.row.screen.name : node.child.label);

const statusOf = (node: ScreenNode): Status => (node.kind === "画面" ? node.row.status : node.child.status);

function iconOf(node: ScreenNode): string {
  // 画面の種類か、計画のまとまりの種類に合ったアイコンを選ぶ。決まったアイコンのない項目は、コードのアイコンにする
  const screen = node.row.screen.name;
  if (node.kind === "画面") return SCREEN_ICONS[screen];
  return (screen === PLAN ? GROUP_ICONS[node.child.name] : undefined) ?? CODE_ICON;
}
