import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { PlanView } from "./plan";
import { Reader } from "./reader";

export type Selection = { tab: string } | { place: number } | { step: string; file?: string };

/** 左側。図と断片の一覧を出し、押されたものを知らせる */
export class DiagramPane implements vscode.Disposable {
  private readonly panel: vscode.WebviewPanel;
  private latest: object = {};

  constructor(private readonly media: vscode.Uri, title: string, onSelect: (selection: Selection) => void, onClose: () => void) {
    const options = { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true };
    this.panel = vscode.window.createWebviewPanel("planReview.diagram", title, vscode.ViewColumn.One, options);
    this.panel.webview.html = this.html();
    this.panel.webview.onDidReceiveMessage((message: Selection | "ready") => (message === "ready" ? this.send() : onSelect(message)));
    this.panel.onDidChangeViewState(() => this.send());
    this.panel.onDidDispose(onClose);
  }

  show(view: PlanView, reader: Reader): void {
    const { tab, tabs, placeIndex, file } = reader;
    const listed = reader.listed.map((step) => step.印);
    this.latest = { view, tab, tabs, placeIndex, file, listed, now: reader.step.印 };
    this.send();
  }

  dispose(): void {
    this.panel.dispose();
  }

  /** 隠れている間の知らせは届かないので、表に出たときにも送る */
  private send(): void {
    if (this.panel.visible) void this.panel.webview.postMessage(this.latest);
  }

  private html(): string {
    const { webview } = this.panel;
    const nonce = randomBytes(16).toString("hex");
    const urlOf = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, name));
    const policy = `default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'`;
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<link rel="stylesheet" href="${urlOf("diagram.css")}"></head>
<body><nav id="tabs"></nav><section id="canvas"></section><section id="steps"></section>
<script nonce="${nonce}" src="${urlOf("diagram.js")}"></script></body></html>`;
  }
}
