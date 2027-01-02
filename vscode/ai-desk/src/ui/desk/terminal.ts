/** 文をターミナルに入れる。実行は本人がEnterで行う */
import * as vscode from "vscode";

export function typeInTerminal(text: string, root: string): void {
  // 利用者が使っているターミナルに、文を入れる。開いているターミナルがなければ、新しく開く
  const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal({ cwd: root });
  terminal.show();
  terminal.sendText(text, false);
}
