/** 計画の画面。図か型を上に、選んだ場所に関わる断片を下に並べる */
import { Decision, keyOnScreen } from "../decisions";
import { PlanView, Step, TypePlace } from "../plan";
import { Reader, TYPES } from "../reader";
import { itemAt } from "../textPath";
import { sceneText, sequenceSvg } from "./sequence";
import { editable, escape, Writer } from "./text";

const CIRCLE = '<circle cx="8" cy="8" r="6.5"/>';
const DECISION_MARKS: Record<Decision, string> = { 未決: CIRCLE, 採用: `${CIRCLE}<path d="M5 8.3l2.2 2.2L11 6"/>`, 不採用: '<path d="M4 4l8 8M12 4l-8 8"/>' };

const currentIf = (condition: boolean): string => (condition ? 'aria-current="true"' : "");

export function planHtml(view: PlanView, reader: Reader, writer: Writer, decide: (step: Step) => Decision): string {
  const steps = reader.listed.map((step) => stepHtml(step, decide(step), reader, writer)).join("") || '<p class="sub">計画では変わりません</p>';
  const canvas = canvasHtml(view, reader, writer);
  const scene = view.場面.find((candidate) => candidate.場面 === reader.tab);
  return canvas ? `${scene ? sceneText(scene.場面) : ""}<div class="canvas">${canvas}</div><div class="steps">${steps}</div>` : steps;
}

function canvasHtml(view: PlanView, reader: Reader, writer: Writer): string {
  if (reader.tab === TYPES) return view.型.map((item, index) => typeHtml(item, index, reader, writer)).join("");
  const order = view.場面.findIndex((candidate) => candidate.場面 === reader.tab);
  const scene = view.場面[order];
  return scene ? sequenceSvg(scene, reader.placeIndex, writer, (call, index) => ["場面", itemAt(order, scene, "場面"), "手順", itemAt(index, call, "先頭"), "すること"]) : "";
}

function typeHtml(item: TypePlace, index: number, reader: Reader, writer: Writer): string {
  return `<div class="type" ${editable(["型", itemAt(index, item, "名前"), "説明"], item.説明)} data-place="${index}" tabindex="0" role="button" ${currentIf(index === reader.placeIndex)}><b class="mono">${escape(item.名前)}</b>${writer.block(item.説明)}</div>`;
}

function stepHtml(step: Step, decision: Decision, reader: Reader, writer: Writer): string {
  const isNow = step.印 === reader.step.印;
  const fileHtml = ({ ファイル: file }: { ファイル: string }) => `<button class="file mono" data-step="${step.印}" data-file="${escape(file)}" ${currentIf(isNow && file === reader.file)}>${escape(file)}</button>`;
  const files = step.ファイル.length > 1 ? step.ファイル.map(fileHtml).join("") : "";
  return `<button class="step ${decision}" data-key="${keyOnScreen(step)}" data-step="${step.印}" ${currentIf(isNow)}>${decisionHtml(decision)}<span class="number">${step.番号}</span><span class="${writer.changedClass(step.変更内容)}">${writer.inline(step.変更内容)}</span></button>${files}`;
}

function decisionHtml(decision: Decision): string {
  return `<svg class="decision" viewBox="0 0 16 16" role="img" aria-label="${decision}">${DECISION_MARKS[decision]}</svg>`;
}
