/** 計画の断片に付くwhy。根拠は、押すと元のコードが開く */
import * as vscode from "vscode";
import { Remark } from "../../domain/code/codeRemarks";
import { CommittedFile } from "../../domain/code/committedFile";
import { itemAt } from "../../domain/editing/textPath";
import { ChangedFile, PlanView, Statement, Step } from "../../domain/plan/planView";

export const OPEN_SOURCE = "aiDesk.openSource";
const SOURCE_PLACE = /^(.+?):(\d+)-(\d+)$/;

/** 書き換えるときの、元の文と場所 */
export type Origin = NonNullable<Remark["origin"]>;

/** 計画の差分に付けるwhy。行は1始まり */
export interface StepWhy {
  start: number;
  end: number;
  body: vscode.MarkdownString;
  origin: Origin;
}

/** 採用した断片のwhy。行は base の時点の番号 */
export interface AdoptedWhy extends StepWhy {
  base: CommittedFile;
}

export const whysOf = (view: PlanView, step: Step, file: ChangedFile): StepWhy[] =>
  step.文.flatMap((statement, index) => {
    if (statement.ファイル !== file.ファイル) return [];
    const path = ["手順", itemAt(view.手順.indexOf(step), step, "変更内容"), "文", itemAt(index, statement, "文"), "なぜ"];
    return [{ start: statement.行[0], end: statement.行[1], body: whyText(statement, view), origin: { raw: statement.なぜ, paths: [path] } }];
  });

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
function whyText(statement: Statement, view: PlanView): vscode.MarkdownString {
  // 変更した理由の下に、根拠を並べる
  const text = new vscode.MarkdownString(statement.なぜ);
  const sources = (statement.もと ?? []).map((source) => `- ${sourceText(source, view)}`);
  if (sources.length) text.appendMarkdown(`\n\n${sources.join("\n")}`);

  // 根拠を押すと、元のコードが開くようにする
  text.isTrusted = { enabledCommands: [OPEN_SOURCE] };
  return text;
}

/** 根拠は、コードの場所か、仕様の番号か、そのほかの文 */
function sourceText(source: string, view: PlanView): string {
  // コードの場所を示す根拠は、押すとそのコードが開くリンクにする
  const place = SOURCE_PLACE.exec(source);
  if (place) return sourceLink(source, [view.作業場所, place[1], Number(place[2]), Number(place[3])]);

  // 仕様の番号を示す根拠には、問いと答えを添える。そのほかの根拠は、書かれた文のまま出す
  const [question, answer] = view.仕様[source] ?? [];
  return question ? `${source}: ${question} **${answer}**` : source;
}

function sourceLink(label: string, target: [work: string, file: string, first: number, last: number]): string {
  return `[${label}](command:${OPEN_SOURCE}?${encodeURIComponent(JSON.stringify(target))})`;
}
