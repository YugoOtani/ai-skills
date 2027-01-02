/** コードのそばに出す説明を集め、今開いているファイルのどの行に付くかを決める */
import * as vscode from "vscode";
import { CodePlace } from "../../domain/code/codePlace";
import { Remark, RemarkKind, remarksOf, within } from "../../domain/code/codeRemarks";
import { findBlock } from "../../domain/code/lineMap";
import { CODE, Comment, CommentPlace, PLAN_CODE } from "../../domain/comments/commentFile";
import { codePlaceOf, KeptNote } from "../../domain/comments/keptNoteFile";
import { DocumentLines } from "./documentLines";
import { baseOf, fileOf, isBeforeSide, PLAN_SCHEME } from "./documentUris";
import { BoxEntry, NoteBox, noteComment, talkBox, whyComment } from "./noteBoxes";
import { textOfLines } from "./selectedLines";
import { AdoptedWhy, StepWhy } from "./stepWhys";

/** 長くなるので、行の上でなく枠に出す説明 */
const IN_BOX: RemarkKind[] = ["例", "why"];

/** 選んでいる機能の、説明のもと */
export interface Explained {
  feature: string;
  tasks: any;
  notes: KeptNote[];
  comments: Comment[];
  adopted: AdoptedWhy[];
  /** 開いている場面や処理が指すコード。絞らないなら undefined */
  focus: CodePlace[] | undefined;
}

/** 今の行番号が付いた説明 */
export interface LocatedRemark extends Remark {
  lineNow: number;
}

/** 差分を開いている断片 */
interface OpenedStep {
  uri: string;
  key: string;
  whys: StepWhy[];
}

export class ExplainedCode {
  private explained: Explained | undefined;
  private remarks: Remark[] = [];
  private step: OpenedStep | undefined;

  constructor(private readonly root: string, private readonly lines: DocumentLines) {}

  replace(explained: Explained | undefined): void {
    const remarks = remarksOf(explained?.tasks);
    this.explained = explained;
    this.remarks = explained?.focus ? within(explained.focus, remarks) : remarks;
  }

  replaceStep(uri: vscode.Uri, key: string, whys: StepWhy[]): void {
    this.step = { uri: uri.toString(), key, whys };
  }

  /** 説明が1つでもあるファイルの、絶対パス */
  get files(): string[] {
    const files = [
      ...this.remarks.map((remark) => remark.file),
      ...this.notesIn(false).map(({ place }) => place.file),
      ...this.commentsIn(CODE).map((comment) => comment.場所.ファイル!),
      ...this.adopted.map((why) => why.base.file),
    ];
    return [...new Set(files)].map((file) => vscode.Uri.joinPath(vscode.Uri.file(this.root), file).fsPath);
  }

  /** 新しく付けるコメントの場所。行は0始まり */
  placeOf(document: vscode.TextDocument, first: number, last: number): CommentPlace {
    const at = { ファイル: this.fileOf(document)!, 行: [first + 1, last + 1] as [number, number], 文: textOfLines(document, first, last) };
    if (!isPlan(document)) return { 画面: CODE, ...at };
    return { 画面: PLAN_CODE, キー: this.step?.key ?? "", ...at, ...(isBeforeSide(document.uri) ? { 側: "前" as const } : {}) };
  }

  // ---- 行の上 ----
  async remarksAbove(document: vscode.TextDocument): Promise<LocatedRemark[]> {
    return (await this.located(document)).filter((remark) => !IN_BOX.includes(remark.kind));
  }

  /** コードが変わっていない行の説明だけを、今の行番号で返す */
  private async located(document: vscode.TextDocument): Promise<LocatedRemark[]> {
    const file = this.fileOf(document);
    const remarks = isFile(document) ? this.remarks.filter((remark) => remark.file === file) : [];
    if (!remarks.length) return [];
    const map = await this.lines.map(document, { work: this.root, revision: this.explained!.tasks.コミット, file: file! });
    return remarks.flatMap((remark) => {
      const lineNow = map.lineNow(remark.line);
      return lineNow === undefined ? [] : [{ ...remark, lineNow }];
    });
  }

  // ---- 枠 ----
  async entriesIn(document: vscode.TextDocument): Promise<BoxEntry[]> {
    const remarkEntries = await this.remarkEntries(document);
    const stepEntries = this.stepEntries(document);
    return [...remarkEntries, ...stepEntries, ...(await this.adoptedEntries(document)), ...this.noteEntries(document)];
  }

  private async remarkEntries(document: vscode.TextDocument): Promise<BoxEntry[]> {
    const inBox = (await this.located(document)).filter((remark) => IN_BOX.includes(remark.kind));
    return inBox.map(({ kind, lineNow, text, origin }) => ({ start: lineNow, end: lineNow, comment: whyComment(new vscode.MarkdownString(text), { source: "タスク", origin: origin! }, kind) }));
  }

  private stepEntries(document: vscode.TextDocument): BoxEntry[] {
    const whys = this.step?.uri === document.uri.toString() ? this.step.whys : [];
    return whys.map(({ start, end, body, origin }) => ({ start, end, comment: whyComment(body, { source: "計画", origin }) }));
  }

  /** 断片ごとに元のファイルが違う。Gitをたくさん同時に動かさないように、1つずつ突き合わせる */
  private async adoptedEntries(document: vscode.TextDocument): Promise<BoxEntry[]> {
    const file = isFile(document) ? this.fileOf(document) : undefined;
    const entries: BoxEntry[] = [];
    for (const { base, start, end, body, origin } of this.adopted.filter((why) => why.base.file === file)) {
      const range = (await this.lines.map(document, base)).wholeNow(start, end);
      if (range) entries.push({ start: range[0], end: range[1], comment: whyComment(body, { source: "計画", origin }) });
    }
    return entries;
  }

  private noteEntries(document: vscode.TextDocument): BoxEntry[] {
    const file = this.fileOf(document);
    const placed = this.notesIn(isPlan(document)).filter(({ place }) => place.file === file);
    const lines = placed.length ? linesOf(document) : [];
    return placed.flatMap(({ note, place }) => {
      const line = findBlock(lines, note.文, place.start);
      return line === undefined ? [] : [{ start: line, end: line, comment: noteComment(note) }];
    });
  }

  // ---- コメントの枠 ----
  talkBoxesIn(document: vscode.TextDocument): NoteBox[] {
    const comments = this.commentsOnSide(document);
    const lines = comments.length ? linesOf(document) : [];
    return comments.flatMap((comment) => {
      const [first, last] = comment.場所.行!;
      const start = this.talkStart(document, comment, lines);
      return start === undefined ? [] : [talkBox(comment, start, Math.min(start + last - first, lines.length))];
    });
  }

  /** 計画の差分なら、付けた側だけに出す */
  private commentsOnSide(document: vscode.TextDocument): Comment[] {
    const file = this.fileOf(document);
    const isSide = ({ 場所 }: Comment) => !isPlan(document) || isBeforeSide(document.uri) === (場所.側 === "前");
    return this.commentsIn(isPlan(document) ? PLAN_CODE : CODE).filter((comment) => comment.場所.ファイル === file && isSide(comment));
  }

  /** 文が見つからなくても、見失わないように元の行に出す。計画の差分は、付けた断片を開いているときだけ */
  private talkStart(document: vscode.TextDocument, { 場所 }: Comment, lines: string[]): number | undefined {
    const [first] = 場所.行!;
    const isOpened = !isPlan(document) || (this.step?.key === 場所.キー && baseOf(document.uri).revision !== "");
    return findBlock(lines, 場所.文, first) ?? (isOpened ? Math.min(first, lines.length) : undefined);
  }

  // ---- 選んでいる機能の分 ----
  private get adopted(): AdoptedWhy[] {
    return this.explained?.adopted ?? [];
  }

  private commentsIn(screen: string): Comment[] {
    return (this.explained?.comments ?? []).filter((comment) => comment.場所.画面 === screen);
  }

  /** 残した質問のうち、今のコードか、計画の差分に付いたもの */
  private notesIn(isPlanNote: boolean) {
    const { feature, notes } = this.explained ?? { feature: "", notes: [] };
    return notes.flatMap((note) => {
      const place = codePlaceOf(note, feature);
      return place && place.isPlan === isPlanNote ? [{ note, place }] : [];
    });
  }

  private fileOf(document: vscode.TextDocument): string | undefined {
    return fileOf(document.uri, this.root);
  }
}

const isPlan = (document: vscode.TextDocument): boolean => document.uri.scheme === PLAN_SCHEME;
const isFile = (document: vscode.TextDocument): boolean => document.uri.scheme === "file";
const linesOf = (document: vscode.TextDocument): string[] => document.getText().split("\n");
