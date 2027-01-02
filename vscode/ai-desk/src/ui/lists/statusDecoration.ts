/** 一覧の行に付ける、点と印 */
import * as vscode from "vscode";
import { Status } from "../../domain/artifacts/screenStatus";

const STATUS_SCHEME = "ai-desk-status";
export const UNREAD_COLOR = new vscode.ThemeColor("aiDesk.unread");
const PROBLEM_COLOR = new vscode.ThemeColor("list.warningForeground");
const MISSING_COLOR = new vscode.ThemeColor("disabledForeground");
const PROBLEM_MARK = "⚠";
const OLD_MARK = "↻";
const UNREAD_MARK = "●";
const MISSING = "missing";
const MAX_MARKS = 2; // FileDecoration の印は2字まで

/** 状態を場所の名前に入れる。状態が変わると別の場所になり、印が付け直される */
export function decorate(item: vscode.TreeItem, id: string, status: Status, fullName?: string): void {
  item.resourceUri = vscode.Uri.from({ scheme: STATUS_SCHEME, path: `/${id}`, query: marksOf(status) || (status.missing ? MISSING : "") });
  item.tooltip = tooltipOf(status, fullName);
}

function marksOf(status: Status): string {
  return [status.problems.length ? PROBLEM_MARK : "", status.old ? OLD_MARK : "", status.unread ? UNREAD_MARK : ""].join("");
}

function tooltipOf({ problems, old }: Status, fullName: string | undefined): string | undefined {
  const lines = [fullName, problems[0], old ? "仕様の答えが変わりました" : undefined];
  return lines.filter((line) => line).join("\n") || undefined;
}

export const statusDecorations: vscode.FileDecorationProvider = {
  provideFileDecoration(uri) {
    // 一覧の行でないものと、知らせる状態のない行には、印を付けない
    if (uri.scheme !== STATUS_SCHEME || !uri.query) return undefined;

    // 未作成の画面は薄い文字にし、問題あり・古い・未読の画面には印と色を付ける
    if (uri.query === MISSING) return { color: MISSING_COLOR };
    return { badge: uri.query.slice(0, MAX_MARKS), color: uri.query.startsWith(PROBLEM_MARK) ? PROBLEM_COLOR : UNREAD_COLOR };
  },
};
