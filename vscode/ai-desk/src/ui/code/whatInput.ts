/** whatを、画面の上の入力欄で書き換える */
import * as vscode from "vscode";
import { Outcome } from "../../domain/editing/textEdit";
import { TextChange } from "../../domain/editing/textPath";
import { Origin } from "./stepWhys";
import { NOW_IN_FILE } from "./whyEdits";

/** ほかで変わっていたら今の文を、検査に通らなければ理由を添えて、もう一度開く */
export async function editWhat({ raw, paths }: Origin, save: (change: TextChange) => Promise<Outcome>): Promise<void> {
  // 保存できるか、利用者がやめるまで、whatの書き換えを続けられるようにする
  let [before, value, prompt]: [string, string, string | undefined] = [raw, raw, undefined];
  for (;;) {
    const after = await vscode.window.showInputBox({ value, prompt, ignoreFocusOut: true, valueSelection: [value.length, value.length] });
    if (after === undefined || after.trim() === before) return;

    // 利用者が書いた文を、成果物に保存する
    const outcome = await save({ paths, before, after });
    if (outcome.kind === "保存した") return;

    // 保存できなかったときは、利用者が書いた文を残したまま、理由かファイルの今の文を見せる
    value = after;
    prompt = outcome.kind === "違う" ? `${NOW_IN_FILE}: ${outcome.current}` : outcome.reason;
    before = outcome.kind === "違う" ? outcome.current : before;
  }
}
