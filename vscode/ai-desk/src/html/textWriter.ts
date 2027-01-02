/** 文をHTMLにする。用語の点線、変わった文の縦線、書き換えるための道順を付ける。VS Codeには触らない */
import { TextPath } from "../domain/editing/textPath";

export type Glossary = Map<string, string>;

const TOKEN = /(`[^`\n]+`|\[\[[^\]]+\]\])/;
const NEVER = /(?!)/;
const CODE_NAMES = "コードに出る名前";

export const escapeHtml = (text: unknown): string =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 書き換えられる文の印。data-raw は、用語の印なども入った元の文 */
export const editable = (path: TextPath, text: string): string =>
  `data-edit="${escapeHtml(JSON.stringify(path))}" data-raw="${escapeHtml(text)}" data-vscode-context="${escapeHtml(EDITABLE)}"`;
const EDITABLE = JSON.stringify({ aiDeskEditable: true });

const plain = (text: string): string => text.replace(/`/g, "");
const regexpQuote = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 用語集。印のない文から探すのは、ドメインの用語だけ */
export interface Terms {
  all: Glossary;
  domain: string[];
}

export function termsOf(onboarding: any): Terms {
  // 印のない文から探す用語を、コードに出る名前を除いたドメインの用語に限る
  const kinds: [string, [string, string][]][] = Object.entries(onboarding?.用語集 ?? {});
  const domain = kinds.filter(([kind]) => kind !== CODE_NAMES).flatMap(([, rows]) => rows.map(([name]) => plain(name)));

  // 用語の意味を、用語集のすべての語から引けるようにする
  return { all: new Map(kinds.flatMap(([, rows]) => rows.map(([name, meaning]) => [plain(name), meaning] as const))), domain };
}

/** 中に入っている文を、全部集める */
export function stringsIn(content: unknown): string[] {
  if (typeof content === "string") return [content];
  return content && typeof content === "object" ? Object.values(content).flatMap(stringsIn) : [];
}

/** 1画面分の文。用語を最初の1回だけ印付けするために、画面ごとに作り直す */
export class TextWriter {
  private readonly linked = new Set<string>();
  private readonly known: Set<string> | undefined;
  private readonly domainPattern: RegExp;

  /** before は前に見た中身。初めて見る画面なら渡さない。ownTexts は本人が書き換えた文 */
  constructor(private readonly terms: Terms, before?: unknown, ownTexts: string[] = []) {
    // 前に見た文と本人が書き換えた文を、変わった文とみなさないようにする
    this.known = before === undefined ? undefined : new Set([...stringsIn(before), ...ownTexts]);

    // 文の中の用語を、短い用語が長い用語の一部だけに当たらないように、長い用語から先に見つける
    const longestFirst = [...terms.domain].sort((a, b) => b.length - a.length);
    this.domainPattern = longestFirst.length ? new RegExp(`(${longestFirst.map(regexpQuote).join("|")})`) : NEVER;
  }

  inline(text: string): string {
    return text.split(TOKEN).map((part) => this.part(part)).join("");
  }

  /** path を渡すと、書き換えられる文になる */
  block(text: string, className = "", path?: TextPath): string {
    return `<p class="${[className, this.changedClass(text)].join(" ").trim()}" ${path ? editable(path, text) : ""}>${this.inline(text)}</p>`;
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
    const html = `<code>${escapeHtml(name)}</code>`;
    const meaning = this.terms.all.get(name);
    return meaning ? termHtml(html, meaning) : html;
  }

  /** [[語]] は用語集の語、[[語|説明]] はその場の注釈 */
  private marked(body: string): string {
    const [word, note] = body.split("|");
    const meaning = note ?? this.terms.all.get(plain(word));
    return meaning ? termHtml(escapeHtml(plain(word)), meaning) : escapeHtml(plain(word));
  }

  private firstTime(piece: string): string {
    // 画面にもう印を付けた用語と、用語でない文には、印を付けない
    const meaning = this.terms.domain.includes(piece) && !this.linked.has(piece) ? this.terms.all.get(piece) : undefined;
    if (!meaning) return escapeHtml(piece);

    // 画面に初めて出てきた用語に、意味を見られる印を付ける
    this.linked.add(piece);
    return termHtml(escapeHtml(piece), meaning);
  }
}

const termHtml = (label: string, meaning: string): string => `<span class="term" tabindex="0" data-tip="${escapeHtml(plain(meaning))}">${label}</span>`;
