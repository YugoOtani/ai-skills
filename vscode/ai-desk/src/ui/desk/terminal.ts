/** 文をターミナルに入れる。実行は本人がEnterで行う */
import * as vscode from "vscode";

export function typeInTerminal(text: string, root: string): void {
  const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal({ cwd: root });
  terminal.show();
  terminal.sendText(text, false);
}
