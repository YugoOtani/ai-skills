/** 開いているファイルの行を、元のファイルと突き合わせる。同じ中身の間は使い回す */
import * as vscode from "vscode";
import { CommittedFile, committedLines } from "../../domain/code/committedFile";
import { LineMap } from "../../domain/code/lineMap";

interface Mapped {
  version: number;
  maps: Map<string, LineMap>;
}

export class DocumentLines {
  private readonly mapped = new WeakMap<vscode.TextDocument, Mapped>();

  async map(document: vscode.TextDocument, base: CommittedFile): Promise<LineMap> {
    // 突き合わせる相手になる、コミットの時点のファイルを読む
    const before = await committedLines(base);

    // コミットの時点の行が、開いているファイルのどの行にあるかを決める。ファイルの中身が同じ間は、前に決めた結果を使い回す
    const { maps } = this.current(document);
    const key = JSON.stringify(base);
    const map = maps.get(key) ?? new LineMap(before, document.getText().split("\n"));
    maps.set(key, map);
    return map;
  }

  private current(document: vscode.TextDocument): Mapped {
    // ファイルの中身が変わったら、前の中身で決めた行の対応を捨てる
    const saved = this.mapped.get(document);
    const current = saved?.version === document.version ? saved : { version: document.version, maps: new Map() };
    this.mapped.set(document, current);
    return current;
  }
}
