/** 計画の画面。図か型を上に、選んだ場所に関わる断片を下に並べる */
import { itemAt } from "../domain/editing/textPath";
import { PlanReader, TYPES } from "../domain/plan/planReader";
import { PlanView, Step, TypePlace } from "../domain/plan/planView";
import { Decision, keyOnScreen } from "../domain/plan/stepDecisions";
import { sceneText, sequenceSvg } from "./sequenceSvg";
import { editable, escapeHtml, TextWriter } from "./textWriter";

const CIRCLE = '<circle cx="8" cy="8" r="6.5"/>';
const DECISION_MARKS: Record<Decision, string> = { 未決: CIRCLE, 採用: `${CIRCLE}<path d="M5 8.3l2.2 2.2L11 6"/>`, 不採用: '<path d="M4 4l8 8M12 4l-8 8"/>' };

const currentIf = (condition: boolean): string => (condition ? 'aria-current="true"' : "");

export function planHtml(view: PlanView, reader: PlanReader, writer: TextWriter, decide: (step: Step) => Decision): string {
  // 読んでいる場所に関わる断片と、その上に出す図か型を用意する
  const steps = stepsHtml(reader, writer, decide); // 用語の印は最初の1回だけ付く。図の型より、断片の文に付ける
  const canvas = canvasHtml(view, reader, writer);

  // 図か型があるときは断片の上に出し、ないときは断片だけを出す
  return canvas ? `${sceneTitleHtml(view, reader)}<div class="canvas">${canvas}</div><div class="steps">${steps}</div>` : steps;
}

function sceneTitleHtml(view: PlanView, reader: PlanReader): string {
  const isScene = view.場面.some((scene) => scene.場面 === reader.tab);
  return isScene ? sceneText(reader.tab) : "";
}

const stepsHtml = (reader: PlanReader, writer: TextWriter, decide: (step: Step) => Decision): string =>
  reader.listed.map((step) => stepHtml(step, decide(step), reader, writer)).join("") || '<p class="sub">計画では変わりません</p>';

function canvasHtml(view: PlanView, reader: PlanReader, writer: TextWriter): string {
  // 「型」を開いているときは、図の代わりに型の名前と説明を並べる
  if (reader.tab === TYPES) return view.型.map((item, index) => typeHtml(item, index, reader, writer)).join("");

  // 場面を開いているときは、選んだ矢印がわかるシーケンス図を出す
  const order = view.場面.findIndex((candidate) => candidate.場面 === reader.tab);
  const scene = view.場面[order];
  return scene ? sequenceSvg(scene, reader.placeIndex, writer, (call, index) => ["場面", itemAt(order, scene, "場面"), "手順", itemAt(index, call, "先頭"), "すること"]) : "";
}

function typeHtml(item: TypePlace, index: number, reader: PlanReader, writer: TextWriter): string {
  return `<div class="type" ${editable(["型", itemAt(index, item, "名前"), "説明"], item.説明)} data-place="${index}" tabindex="0" role="button" ${currentIf(index === reader.placeIndex)}><b class="mono">${escapeHtml(item.名前)}</b>${writer.block(item.説明)}</div>`;
}

function stepHtml(step: Step, decision: Decision, reader: PlanReader, writer: TextWriter): string {
  // 断片を、採否、番号、変更内容がわかるボタンにする。変わった文には印を付ける
  const isNow = step.印 === reader.step.印;
  const title = `<span class="${writer.changedClass(step.変更内容)}">${writer.inline(step.変更内容)}</span>`;
  const button = `<button class="step ${decision}" data-key="${keyOnScreen(step)}" data-step="${step.印}" ${currentIf(isNow)}>${decisionHtml(decision)}<span class="number">${step.番号}</span>${title}</button>`;

  // 断片が複数のファイルを変えるときは、ファイルを選ぶボタンも出す
  return `${button}${filesHtml(step, isNow ? reader.file : undefined)}`;
}

/** 1つのファイルだけを変える断片なら、並べない */
function filesHtml(step: Step, openedFile: string | undefined): string {
  // 複数のファイルを変える断片にだけ、差分を見るファイルを選ぶボタンを出す
  const files = step.ファイル.map((changed) => changed.ファイル);
  const fileHtml = (file: string) => `<button class="file mono" data-step="${step.印}" data-file="${escapeHtml(file)}" ${currentIf(file === openedFile)}>${escapeHtml(file)}</button>`;
  return files.length > 1 ? files.map(fileHtml).join("") : "";
}

function decisionHtml(decision: Decision): string {
  return `<svg class="decision" viewBox="0 0 16 16" role="img" aria-label="${decision}">${DECISION_MARKS[decision]}</svg>`;
}
