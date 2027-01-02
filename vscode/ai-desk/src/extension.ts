import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { Desk } from "./ui/desk/desk";
import { reportErrors } from "./ui/shared/errorReport";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const root = rootFolder();
  if (!root) return;
  const desk = new Desk(root, context.workspaceState, context.extensionUri);
  context.subscriptions.push(desk);
  await reportErrors(() => desk.start());
}

/** .ai/ のあるフォルダ。なければ先頭 */
function rootFolder(): string | undefined {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  return folders.find((folder) => fs.existsSync(path.join(folder, ".ai"))) ?? folders[0];
}
