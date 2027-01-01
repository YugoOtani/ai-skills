/** 文をHTMLにする。用語の点線と、変わった文の縦線を付ける。VS Codeには触らない */

export type Glossary = Map<string, string>;

const TOKEN = /(`[^`\n]+`|\[\[[^\]]+\]\])/;
const NEVER = /(?!)/;
const CODE_NAMES = "コードに出る名前";

export const escape = (text: unknown): string =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const plain = (text: string): string => text.replace(/`/g, "");
const quote = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 用語集。印のない文から探すのは、ドメインの用語だけ */
export interface Terms {
  all: Glossary;
  domain: string[];
}

export function termsOf(onboarding: any): Terms {
  const kinds: [string, [string, string][]][] = Object.entries(onboarding?.用語集 ?? {});
  const domain = kinds.filter(([kind]) => kind !== CODE_NAMES).flatMap(([, rows]) => rows.map(([name]) => plain(name)));
  return { all: new Map(kinds.flatMap(([, rows]) => rows.map(([name, meaning]) => [plain(name), meaning] as const))), domain };
}

/** 中に入っている文を、全部集める */
export function stringsIn(content: unknown): string[] {
  if (typeof content === "string") return [content];
  return content && typeof content === "object" ? Object.values(content).flatMap(stringsIn) : [];
}

/** 1画面分の文。用語を最初の1回だけ印付けするために、画面ごとに作り直す */
export class Writer {
  private readonly linked = new Set<string>();
  private readonly known: Set<string> | undefined;
  private readonly domainPattern: RegExp;

  /** before は前に見た中身。初めて見る画面なら渡さない */
  constructor(private readonly terms: Terms, before?: unknown) {
    this.known = before === undefined ? undefined : new Set(stringsIn(before));
    const longestFirst = [...terms.domain].sort((a, b) => b.length - a.length);
    this.domainPattern = longestFirst.length ? new RegExp(`(${longestFirst.map(quote).join("|")})`) : NEVER;
  }

  inline(text: string): string {
    return text.split(TOKEN).map((part) => this.part(part)).join("");
  }

  block(text: string, className = ""): string {
    return `<p class="${[className, this.changedClass(text)].join(" ").trim()}">${this.inline(text)}</p>`;
  }

  isChanged(text: string): boolean {
    return this.known !== undefined && !this.known.has(text);
  }

  changedClass(text: string): string {
    return this.isChanged(text) ? "changed" : "";
  }

  private part(part: string): string {
    if (part.startsWith("`") && part.length > 1) return this.code(part.slice(1, -1));
    if (part.startsWith("[[") && part.endsWith("]]")) return this.marked(part.slice(2, -2));
    return part.split(this.domainPattern).map((piece) => this.firstTime(piece)).join("");
  }

  private code(name: string): string {
    const html = `<code>${escape(name)}</code>`;
    const meaning = this.terms.all.get(name);
    return meaning ? termHtml(html, meaning) : html;
  }

  /** [[語]] は用語集の語、[[語|説明]] はその場の注釈 */
  private marked(body: string): string {
    const [word, note] = body.split("|");
    const meaning = note ?? this.terms.all.get(plain(word));
    return meaning ? termHtml(escape(plain(word)), meaning) : escape(plain(word));
  }

  private firstTime(piece: string): string {
    const meaning = this.terms.domain.includes(piece) && !this.linked.has(piece) ? this.terms.all.get(piece) : undefined;
    if (!meaning) return escape(piece);
    this.linked.add(piece);
    return termHtml(escape(piece), meaning);
  }
}

const termHtml = (label: string, meaning: string): string => `<span class="term" tabindex="0" data-tip="${escape(plain(meaning))}">${label}</span>`;
