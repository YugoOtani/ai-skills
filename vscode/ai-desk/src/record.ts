/** 見た中身と片付けた機能の記録(.ai/ui/state.json)。VS Codeには触らない */
import * as fs from "node:fs";
import * as path from "node:path";
import { Comment, SeenReplies, seenOf } from "./comments";
import { Children, Content } from "./screens";

const INDENT = 1;

export interface RecordData {
  見た中身: Record<string, Record<string, Content>>;
  見た解説: Children;
  見た返事: Record<string, SeenReplies>;
  片付けた機能: string[];
}

export function readJson(file: string): any {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
}

/** 書きかけを読まれないように、できてから置き換える */
export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.tmp`;
  fs.writeFileSync(draft, `${JSON.stringify(data, null, INDENT)}\n`);
  fs.renameSync(draft, file);
}

export class SeenRecord {
  constructor(private readonly file: string) {}

  /** ほかのウィンドウやAIも書くので、毎回読み直す */
  read(): RecordData {
    const saved = this.readSaved();
    return { ...saved, 見た中身: saved?.見た中身 ?? {}, 見た解説: saved?.見た解説 ?? {}, 見た返事: saved?.見た返事 ?? {}, 片付けた機能: saved?.片付けた機能 ?? [] };
  }

  markSeen(feature: string, screen: string, content: Content): void {
    const data = this.read();
    data.見た中身[feature] = { ...data.見た中身[feature], [screen]: content };
    writeJson(this.file, data);
  }

  /** 1つだけを見たことにする。もうない名前は捨てる */
  markChildSeen(feature: string, screen: string, child: string, current: Children): void {
    const seen = (this.read().見た中身[feature]?.[screen] ?? {}) as Children;
    const kept = Object.entries(seen).filter(([name]) => name in current);
    this.markSeen(feature, screen, { ...Object.fromEntries(kept), [child]: current[child] });
  }

  markPageSeen(page: string, content: Content): void {
    const data = this.read();
    writeJson(this.file, { ...data, 見た解説: { ...data.見た解説, [page]: content } });
  }

  markRepliesSeen(name: string, comments: Comment[]): void {
    const data = this.read();
    writeJson(this.file, { ...data, 見た返事: { ...data.見た返事, [name]: { ...data.見た返事[name], ...seenOf(comments) } } });
  }

  setArchived(feature: string, archived: boolean): void {
    const data = this.read();
    const others = data.片付けた機能.filter((name) => name !== feature);
    writeJson(this.file, { ...data, 片付けた機能: archived ? [...others, feature] : others });
  }

  /** 読めない記録は、名前を変えて残し、空から始める */
  private readSaved(): Partial<RecordData> | undefined {
    try {
      return readJson(this.file);
    } catch {
      fs.renameSync(this.file, `${this.file}.broken`);
      return undefined;
    }
  }
}
