/** 開いているファイルの行を、元のファイルと突き合わせる。同じ中身の間は使い回す */
import * as vscode from "vscode";
import { Base, baseLines } from "./baseText";
import { LineMap } from "./lineMap";

interface Mapped {
  version: number;
  maps: Map<string, LineMap>;
}

export class Lines {
  private readonly mapped = new WeakMap<vscode.TextDocument, Mapped>();

  async map(document: vscode.TextDocument, base: Base): Promise<LineMap> {
    const before = await baseLines(base);
    const { maps } = this.current(document);
    const key = JSON.stringify(base);
    const map = maps.get(key) ?? new LineMap(before, document.getText().split("\n"));
    maps.set(key, map);
    return map;
  }

  private current(document: vscode.TextDocument): Mapped {
    const saved = this.mapped.get(document);
    const current = saved?.version === document.version ? saved : { version: document.version, maps: new Map() };
    this.mapped.set(document, current);
    return current;
  }
}
