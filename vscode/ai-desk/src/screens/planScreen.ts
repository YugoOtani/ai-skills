/** 計画の画面。図か型を上に、選んだ場所に関わる断片を下に並べる */
import { PlanView, Step, TypePlace } from "../plan";
import { Reader, TYPES } from "../reader";
import { itemAt } from "../textPath";
import { sequenceSvg } from "./sequence";
import { editable, escape, Writer } from "./text";

const currentIf = (condition: boolean): string => (condition ? 'aria-current="true"' : "");

export function planHtml(view: PlanView, reader: Reader, writer: Writer): string {
  const steps = reader.listed.map((step) => stepHtml(step, reader, writer)).join("") || '<p class="sub">計画では変わりません</p>';
  const canvas = canvasHtml(view, reader, writer);
  return canvas ? `<div class="canvas">${canvas}</div><div class="steps">${steps}</div>` : steps;
}

function canvasHtml(view: PlanView, reader: Reader, writer: Writer): string {
  if (reader.tab === TYPES) return view.型.map((item, index) => typeHtml(item, index, reader, writer)).join("");
  const order = view.場面.findIndex((candidate) => candidate.場面 === reader.tab);
  const scene = view.場面[order];
  return scene ? sequenceSvg(scene, reader.placeIndex, writer, (call, index) => ["場面", itemAt(order, scene, "場面"), "手順", itemAt(index, call, "先頭"), "すること"]) : "";
}

function typeHtml(item: TypePlace, index: number, reader: Reader, writer: Writer): string {
  return `<div class="type" ${editable(["型", itemAt(index, item, "名前"), "説明"], item.説明)} data-place="${index}" tabindex="0" role="button" ${currentIf(index === reader.placeIndex)}><b class="mono">${escape(item.名前)}</b>${writer.block(item.説明)}<pre>${escape(item.コード.join("\n"))}</pre></div>`;
}

function stepHtml(step: Step, reader: Reader, writer: Writer): string {
  const isNow = step.印 === reader.step.印;
  const fileHtml = ({ ファイル: file }: { ファイル: string }) => `<button class="file mono" data-step="${step.印}" data-file="${escape(file)}" ${currentIf(isNow && file === reader.file)}>${escape(file)}</button>`;
  const files = step.ファイル.length > 1 ? step.ファイル.map(fileHtml).join("") : "";
  return `<button class="step" data-key="${step.番号}番の変更" data-step="${step.印}" ${currentIf(isNow)}><span class="number">${step.番号}</span><span class="${writer.changedClass(step.変更内容)}">${writer.inline(step.変更内容)}</span></button>${files}`;
}
