/** 「リポジトリ」欄。リポジトリの解説の6ページ。機能を切り替えても変わらない */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { ChildRow, pageRows } from "../../domain/artifacts/screenStatus";
import { REPOSITORY } from "../../domain/requests/terminalText";
import { decorate } from "./statusDecoration";

const PAGE_ICONS: Record<string, string> = { 何をする道具か: "info", 前提知識: "mortar-board", 用語集: "whole-word", アプリ以外のファイル: "settings-gear", UML: "type-hierarchy", ソースファイル: "file-code" };

export class RepositoryTree implements vscode.TreeDataProvider<string> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: ArtifactStore) {}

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
    // リポジトリの解説のページを、内容に合ったアイコンの行にし、押すとページが開くようにする
    const item = new vscode.TreeItem(page);
    item.id = page;
    item.iconPath = new vscode.ThemeIcon(PAGE_ICONS[page]);
    item.command = { command: "aiDesk.openPage", title: "開く", arguments: [page] };

    // ページの行に、未作成・未読・問題ありの印を付ける
    decorate(item, `解説/${encodeURIComponent(page)}`, this.rows().find((row) => row.name === page)!.status);
    return item;
  }

  private rows(): ChildRow[] {
    // リポジトリの解説の全ページの状態を、利用者が見た記録と返事から決める
    const record = this.store.record.read();
    return pageRows(this.store.onboarding, record, this.store.commentsOf(REPOSITORY), record.見た返事[REPOSITORY]);
  }
}
