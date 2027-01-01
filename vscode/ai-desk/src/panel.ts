/** 成果物の画面。いつも1枚で、中身だけを置き換える */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { Comment } from "./comments";
import { Outcome } from "./edit";
import { KeptNote, PlacedNote } from "./keptNotes";
import { TextChange } from "./textPath";

/** 画面で押されたもの */
export type Press = { place: number } | { step: string; file?: string } | { code: string } | { viewpoint: number; choice: string } | { module: string } | { create: true } | { request: string } | { fix: true } | { go: "解説" | "仕様" } | { target: Target | null } | { remove: KeptNote } | { add: Target; body: string } | { append: number; body: string } | { close: number } | { drop: number } | { edit: TextChange; id: string };

/** 選んでいる文と、その番号など */
export interface Target {
  key: string;
  text: string;
}

export interface Page {
  /** 同じ画面なら同じ値。読んでいた位置を保つかを決める */
  key: string;
  title: string;
  html: string;
  notes: PlacedNote[];
  comments: Comment[];
  /** エディタのカーソルがある処理の、矢印の番号 */
  here: number[];
  /** 開いておくモジュール */
  node?: string;
  /** 枠を開いて見せるコメントの番号 */
  comment?: number;
}

const VIEW_TYPE = "aiDesk.screen";

/** VS Codeは、タブの viewType の前に自分の印を付ける */
const isScreenTab = ({ input }: vscode.Tab): boolean => input instanceof vscode.TabInputWebview && input.viewType.endsWith(VIEW_TYPE);

const screenTab = (): vscode.Tab | undefined => vscode.window.tabGroups.all.flatMap((group) => group.tabs).find(isScreenTab);

interface Handlers {
  onPress(press: Press): void;
  onVisible(): void;
  onClose(): void;
}

export class ScreenPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private page: Page | undefined;
  private wasVisible = false;

  constructor(private readonly media: vscode.Uri, private readonly handlers: Handlers) {}

  /** 今、本人が操作しているのがこの画面か */
  get active(): boolean {
    return this.panel?.active ?? false;
  }

  get visible(): boolean {
    return this.panel?.visible ?? false;
  }

  /** 新しく開いた画面を出す。左の一覧を続けて押せるように、フォーカスは移さない */
  open(page: Page): void {
    this.panel ??= this.create();
    this.update(page);
    if (!this.panel.visible) this.panel.reveal(this.panel.viewColumn, true);
  }

  /** 今の画面の中身だけを変える */
  update(page: Page): void {
    if (!this.panel) return;
    this.page = page;
    this.panel.title = page.title;
    void this.panel.webview.postMessage(page);
  }

  /** コードだけを見せるために閉じる。本人が閉じたときと違い、onClose は呼ばない */
  async close(): Promise<void> {
    const { panel } = this;
    if (!panel) return;
    this.panel = undefined;
    const tab = screenTab();
    if (tab) await vscode.window.tabGroups.close(tab, true); // 列が消えるまで待つ。待たないと、消える列にコードが開く
    else panel.dispose();
  }

  /** 矢印の色だけを変える */
  mark(here: number[]): void {
    if (!this.panel || !this.page) return;
    this.page = { ...this.page, here };
    void this.panel.webview.postMessage({ here });
  }

  /** 選んでいる文の下に、コメントの入力欄を開く */
  compose(): void {
    void this.panel?.webview.postMessage({ compose: true });
  }

  /** 右クリックした文を、入力欄に替える */
  edit(): void {
    void this.panel?.webview.postMessage({ startEdit: true });
  }

  /** 書き換えの結果。保存できていれば欄が閉じる */
  answerEdit(id: string, outcome: Outcome): void {
    void this.panel?.webview.postMessage({ edited: id, outcome });
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private create(): vscode.WebviewPanel {
    const options = { enableScripts: true, localResourceRoots: [this.media], retainContextWhenHidden: true };
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, "", { viewColumn: vscode.ViewColumn.One, preserveFocus: true }, options);
    panel.webview.onDidReceiveMessage((message: Press | "ready") => (message === "ready" ? void panel.webview.postMessage(this.page) : this.handlers.onPress(message)));
    panel.onDidChangeViewState(() => this.noticeVisible());
    panel.onDidDispose(() => this.forget(panel));
    panel.webview.html = this.html(panel.webview);
    this.wasVisible = true;
    return panel;
  }

  private noticeVisible(): void {
    const isShown = this.visible && !this.wasVisible;
    this.wasVisible = this.visible;
    if (isShown) this.handlers.onVisible();
  }

  private forget(panel: vscode.WebviewPanel): void {
    if (this.panel !== panel) return;
    this.panel = undefined;
    this.handlers.onClose();
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString("hex");
    const urlOf = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, name));
    const policy = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'`;
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<link rel="stylesheet" href="${urlOf("screen.css")}"></head>
<body data-vscode-context='{"webviewSection":"screen","preventDefaultContextMenuItems":true}'><main id="page"></main><div id="tip" role="tooltip" hidden></div>
<script nonce="${nonce}" src="${urlOf("screen.js")}"></script></body></html>`;
  }
}
