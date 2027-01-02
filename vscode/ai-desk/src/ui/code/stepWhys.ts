/** 計画の断片に付くwhyと、whatコメントの例。根拠は、押すと元のコードが開く */
import * as vscode from "vscode";
import { Remark, RemarkKind } from "../../domain/code/codeRemarks";
import { CommittedFile } from "../../domain/code/committedFile";
import { itemAt } from "../../domain/editing/textPath";
import { ChangedFile, PlanView, Step } from "../../domain/plan/planView";

export const OPEN_SOURCE = "aiDesk.openSource";
const GUESS = "推測";
const SOURCE_PLACE = /^(.+?):(\d+)-(\d+)$/;

/** 書き換えるときの、元の文と場所 */
export type Origin = NonNullable<Remark["origin"]>;

/** 計画の差分に付けるwhyか例。行は1始まり */
export interface StepWhy {
  kind: RemarkKind;
  start: number;
  end: number;
  body: vscode.MarkdownString;
  origin: Origin;
}

/** 採用した断片のwhy。行は base の時点の番号 */
export interface AdoptedWhy extends StepWhy {
  base: CommittedFile;
}

/** 断片がファイルに足したwhatコメントの例と、行のwhy */
export function whysOf(view: PlanView, step: Step, file: ChangedFile): StepWhy[] {
  // 差分を開いているファイルに付く例とwhyに絞る
  const path = ["手順", itemAt(view.手順.indexOf(step), step, "変更内容")];
  const inFile = <Note extends { ファイル: string }>(notes: Note[]) => notes.map((note, index) => ({ note, index })).filter(({ note }) => note.ファイル === file.ファイル);

  // whatコメントには例を、whyを付けた行には理由と根拠を出す
  const examples = inFile(step.例 ?? []).map(({ note, index }): StepWhy => ({
    kind: "例", start: note.行[0], end: note.行[1], body: new vscode.MarkdownString(note.例), origin: { raw: note.例, paths: [[...path, "例", itemAt(index, note, "what"), "例"]] },
  }));
  const whys = inFile(step.文).map(({ note, index }): StepWhy => ({
    kind: "why", start: note.行[0], end: note.行[1], body: reasonText(note.なぜ, note.もと, { work: view.作業場所, questions: view.仕様 }), origin: { raw: note.なぜ, paths: [[...path, "文", itemAt(index, note, "文"), "なぜ"]] },
  }));
  return [...examples, ...whys];
}

/** 採用した断片のwhy。行は、断片を当てた時点のもの */
export function adoptedWhys(view: PlanView | undefined): AdoptedWhy[] {
  // 採用した断片に絞る
  const adopted = (view?.手順 ?? []).filter((step) => view!.採用.includes(step.印));

  // 採用した断片が変えたすべてのファイルから、変更した理由を集める
  return adopted.flatMap((step) => step.ファイル.flatMap((file) => adoptedWhysIn(view!, step, file)));
}

function adoptedWhysIn(view: PlanView, step: Step, file: ChangedFile): AdoptedWhy[] {
  const base = { work: view.作業場所, revision: step.コミット, file: file.ファイル };
  return whysOf(view, step, file).map((why) => ({ ...why, base }));
}

// ---- 文 ----
/** 根拠を探すもと。revision は、根拠の行番号が指す時点。なければ、計画を作り始めた時点 */
export interface SourceBase {
  work: string;
  revision?: string;
  questions: PlanView["仕様"];
}

/** whyの文。推測なら、そうわかるように頭に付ける */
export function reasonText(reason: string, sources: string[] = [], base: SourceBase): vscode.MarkdownString {
  // 変更した理由の下に、根拠を並べる
  const text = new vscode.MarkdownString(sources.includes(GUESS) ? `${GUESS}: ${reason}` : reason);
  const shown = sources.filter((source) => source !== GUESS).map((source) => `- ${sourceText(source, base)}`);
  if (shown.length) text.appendMarkdown(`\n\n${shown.join("\n")}`);

  // 根拠を押すと、元のコードが開くようにする
  text.isTrusted = { enabledCommands: [OPEN_SOURCE] };
  return text;
}

/** 根拠は、コードの場所か、仕様の番号か、そのほかの文 */
function sourceText(source: string, { work, revision, questions }: SourceBase): string {
  // コードの場所を示す根拠は、押すとそのコードが開くリンクにする
  const place = SOURCE_PLACE.exec(source);
  if (place) return sourceLink(source, [work, place[1], Number(place[2]), Number(place[3]), revision]);

  // 仕様の番号を示す根拠には、問いと答えを添える。そのほかの根拠は、書かれた文のまま出す
  const [question, answer] = questions[source] ?? [];
  return question ? `${source}: ${question} **${answer}**` : source;
}

function sourceLink(label: string, target: [work: string, file: string, first: number, last: number, revision?: string]): string {
  return `[${label}](command:${OPEN_SOURCE}?${encodeURIComponent(JSON.stringify(target))})`;
}
