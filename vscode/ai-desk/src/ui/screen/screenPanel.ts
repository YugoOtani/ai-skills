/** 成果物の画面。いつも1枚で、中身だけを置き換える */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { Comment } from "../../domain/comments/commentFile";
import { PlacedNote } from "../../domain/comments/keptNoteFile";
import { Outcome } from "../../domain/editing/textEdit";
import { Press } from "./press";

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

interface PanelHandlers {
  onPress(press: Press): void;
  onVisible(): void;
  onClose(): void;
}

export class ScreenPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private page: Page | undefined;
  private wasVisible = false;

  constructor(private readonly media: vscode.Uri, private readonly handlers: PanelHandlers) {}

  /** 今、本人が操作しているのがこの画面か */
  get active(): boolean {
    return this.panel?.active ?? false;
  }

  get visible(): boolean {
    return this.panel?.visible ?? false;
  }

  /** 新しく開いた画面を出す。左の一覧を続けて押せるように、フォーカスは移さない */
  open(page: Page): void {
    // 成果物の画面を、いつも1枚だけ使って出す。ほかのタブの裏にあれば前に出す
    this.panel ??= this.create();
    this.update(page);
    if (!this.panel.visible) this.panel.reveal(this.panel.viewColumn, true);
  }

  /** 今の画面の中身だけを変える */
  update(page: Page): void {
    // 開いている画面の見出しと中身を、新しいものに替える
    if (!this.panel) return;
    this.page = page;
    this.panel.title = page.title;
    void this.panel.webview.postMessage(page);
  }

  /** コードだけを見せるために閉じる。本人が閉じたときと違い、onClose は呼ばない */
  async close(): Promise<void> {
    // 本人が画面を閉じたときの動きが起きないように、先に画面を手放す
    const { panel } = this;
    if (!panel) return;
    this.panel = undefined;

    // 画面のタブを閉じる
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
    // 成果物の画面を、フォーカスを移さずに左の列に作る
    const options = { enableScripts: true, localResourceRoots: [this.media], retainContextWhenHidden: true };
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, "", { viewColumn: vscode.ViewColumn.One, preserveFocus: true }, options);

    // 画面での操作、画面が見えるようになったこと、画面が閉じられたことに、気づけるようにする
    panel.webview.onDidReceiveMessage((message: Press | "ready") => this.receive(panel, message));
    panel.onDidChangeViewState(() => this.noticeVisible());
    panel.onDidDispose(() => this.forget(panel));

    // 中身を受け取れる状態の、空の画面を出す
    panel.webview.html = frameHtml(panel.webview, this.media);
    this.wasVisible = true;
    return panel;
  }

  /** 画面の準備ができるまでに送った中身は届かないので、もう一度送る */
  private receive(panel: vscode.WebviewPanel, message: Press | "ready"): void {
    if (message === "ready") void panel.webview.postMessage(this.page);
    else this.handlers.onPress(message);
  }

  private noticeVisible(): void {
    // 隠れていた画面がまた見えるようになったときだけ、そのことを知らせる
    const isShown = this.visible && !this.wasVisible;
    this.wasVisible = this.visible;
    if (isShown) this.handlers.onVisible();
  }

  private forget(panel: vscode.WebviewPanel): void {
    // 拡張がコードだけを見せるために閉じた画面では、閉じたことを知らせない
    if (this.panel !== panel) return;

    // 本人が画面を閉じたことを知らせる
    this.panel = undefined;
    this.handlers.onClose();
  }
}

/** 中身の入っていない枠。中身は、あとから postMessage で送る */
function frameHtml(webview: vscode.Webview, media: vscode.Uri): string {
  // 画面で動くスクリプトを拡張のものだけに限り、外部からの読み込みを禁じる
  const nonce = randomBytes(16).toString("hex");
  const urlOf = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
  const policy = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'`;

  // 中身をあとから受け取って出す、空の画面を作る
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<link rel="stylesheet" href="${urlOf("screen.css")}"></head>
<body data-vscode-context='{"webviewSection":"screen","preventDefaultContextMenuItems":true}'><main id="page"></main><div id="tip" role="tooltip" hidden></div>
<script type="module" nonce="${nonce}" src="${urlOf("screen/main.js")}"></script></body></html>`;
}
