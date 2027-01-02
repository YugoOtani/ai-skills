import * as vscode from "vscode";

/** 失敗した理由を、右下に出す */
export async function reportErrors(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(`ai-desk: ${error instanceof Error ? error.message : error}`);
  }
}
