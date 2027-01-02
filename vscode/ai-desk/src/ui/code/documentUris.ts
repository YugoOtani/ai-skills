/** エディタに開くファイルの場所 */
import * as path from "node:path";
import * as vscode from "vscode";
import { CommittedFile } from "../../domain/code/committedFile";

export const PLAN_SCHEME = "ai-desk-plan";
const OUTSIDE = "..";

/** 作業場所は計画ごとに違うので、URIに入れておく */
export const committedUri = ({ work, revision, file }: CommittedFile): vscode.Uri => vscode.Uri.from({ scheme: PLAN_SCHEME, path: `/${file}`, query: revision, fragment: work });

export const baseOf = (uri: vscode.Uri): CommittedFile => ({ work: uri.fragment, revision: uri.query, file: uri.path.slice(1) });

/** 差分の、変更前の側 */
export const isBeforeSide = (uri: vscode.Uri): boolean => uri.query.endsWith("^");

/** リポジトリの一番上からのパス。リポジトリの外なら undefined */
export function fileOf(uri: vscode.Uri, root: string): string | undefined {
  // 計画の差分では、差分のもとになったファイルのパスを使う
  if (uri.scheme === PLAN_SCHEME) return baseOf(uri).file;

  // リポジトリの中にある普通のファイルだけを、リポジトリの一番上からのパスで表す
  const file = path.relative(root, uri.fsPath);
  const isInside = uri.scheme === "file" && !file.startsWith(OUTSIDE) && !path.isAbsolute(file);
  return isInside ? file.split(path.sep).join("/") : undefined;
}
