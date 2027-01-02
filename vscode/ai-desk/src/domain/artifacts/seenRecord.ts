/** 見た中身と片付けた機能の記録(.ai/ui/state.json)。VS Codeには触らない */
import * as fs from "node:fs";
import { Comment, seenOf, SeenReplies } from "../comments/commentFile";
import { jsonText, readJson, readText, writeText } from "../shared/jsonFile";
import { Children, Content } from "./screenCatalog";

export interface RecordData {
  見た中身: Record<string, Record<string, Content>>;
  見た解説: Children;
  見た返事: Record<string, SeenReplies>;
  片付けた機能: string[];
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
    this.save(data);
  }

  /** 1つだけを見たことにする。もうない名前は捨てる */
  markChildSeen(feature: string, screen: string, child: string, current: Children): void {
    // 画面からなくなった項目の、見た記録を捨てる
    const seen = (this.read().見た中身[feature]?.[screen] ?? {}) as Children;
    const kept = Object.entries(seen).filter(([name]) => name in current);

    // 指定された項目の今の中身を、利用者が見た中身として記録する
    this.markSeen(feature, screen, { ...Object.fromEntries(kept), [child]: current[child] });
  }

  markPageSeen(page: string, content: Content): void {
    const data = this.read();
    this.save({ ...data, 見た解説: { ...data.見た解説, [page]: content } });
  }

  markRepliesSeen(name: string, comments: Comment[]): void {
    const data = this.read();
    this.save({ ...data, 見た返事: { ...data.見た返事, [name]: { ...data.見た返事[name], ...seenOf(comments) } } });
  }

  setArchived(feature: string, archived: boolean): void {
    const data = this.read();
    const others = data.片付けた機能.filter((name) => name !== feature);
    this.save({ ...data, 片付けた機能: archived ? [...others, feature] : others });
  }

  /** 書くと監視に届き、読み直しでまた呼ばれる。中身が同じなら書かずに、そこで止める */
  private save(data: RecordData): void {
    const text = jsonText(data);
    if (readText(this.file) !== text) writeText(this.file, text);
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
