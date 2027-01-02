import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { Desk } from "./ui/desk/desk";
import { reportErrors } from "./ui/shared/errorReport";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // フォルダを開いていないウィンドウでは、拡張を動かさない
  const root = rootFolder();
  if (!root) return;

  // 開いているフォルダの成果物を、読み、直し、採否を決められるようにする
  const desk = new Desk(root, context.workspaceState, context.extensionUri);
  context.subscriptions.push(desk);
  await reportErrors(() => desk.start());
}

/** 拡張の対象にするフォルダを、.ai/ のあるフォルダに決める。どのフォルダにも .ai/ がなければ、先頭のフォルダにする */
function rootFolder(): string | undefined {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  return folders.find((folder) => fs.existsSync(path.join(folder, ".ai"))) ?? folders[0];
}
