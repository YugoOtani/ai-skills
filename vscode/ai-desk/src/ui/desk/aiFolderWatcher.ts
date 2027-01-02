/** .ai/ の変化を知らせる */
import * as vscode from "vscode";
import { AiFolder, Change } from "../../domain/artifacts/aiFolder";

const SETTLE_DELAY = 300;

export class AiFolderWatcher implements vscode.Disposable {
  private readonly watcher: vscode.FileSystemWatcher;
  private pending: Change[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(root: string, private readonly files: AiFolder, private readonly onSettled: (changes: Change[]) => void) {
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, ".ai{,/**}"));
    const onChange = (uri: vscode.Uri) => this.add(this.files.changeOf(uri.fsPath));
    this.watcher.onDidCreate(onChange);
    this.watcher.onDidChange(onChange);
    this.watcher.onDidDelete(onChange);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.watcher.dispose();
  }

  /** 1回のビルドで続けて書かれるので、落ち着いてからまとめて知らせる */
  private add(change: Change): void {
    if (change.kind === "関係ない") return;
    this.pending.push(change);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settle(), SETTLE_DELAY);
  }

  private settle(): void {
    const changes = this.pending;
    this.pending = [];
    this.onSettled(changes);
  }
}
