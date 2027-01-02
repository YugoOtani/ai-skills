/* 拡張への知らせ。届く形は、拡張の src/ui/screen/press.ts と同じ */
const vscode = acquireVsCodeApi();

export const tellExtension = (message) => vscode.postMessage(message);
