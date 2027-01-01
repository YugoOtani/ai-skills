/** 文が並ぶ画面。仕様、テスト観点、前提知識、壊しやすいところ、既存の処理 */
import { Lack } from "../request";
import { itemAt, TextPath } from "../textPath";
import { sceneText, Sequence, sequenceSvg } from "./sequence";
import { escape, Writer } from "./text";

const UNDECIDED = '<p class="sub">未決</p>';

export function specHtml(spec: any, writer: Writer): string {
  const rows = spec.仕様.map((question: any, index: number) => {
    const pathOf = (field: string): TextPath => ["仕様", itemAt(index, question, "番号"), field];
    const answer = question.答え === undefined ? UNDECIDED : writer.block(question.答え, "main", pathOf("答え"));
    return `<section class="numbered" data-key="${escape(question.番号)}"><span class="number">${escape(question.番号)}</span><div>${writer.block(question.問い, "sub", pathOf("問い"))}${answer}</div></section>`;
  });
  return `<h1>${escape(spec.機能)}</h1>${rows.join("")}`;
}

export function testsHtml(spec: any, writer: Writer): string {
  const rows = spec.テスト観点.map((viewpoint: any, index: number) => {
    const choices = (viewpoint.選択肢 ?? []).map((choice: [string, string], order: number) => {
      const pathOf = (field: number): TextPath => ["テスト観点", itemAt(index, viewpoint, "観点"), "選択肢", itemAt(order, choice, 1 - field), field];
      return choiceHtml(choice, viewpoint.選んだ案 === choice[0], index, pathOf, writer);
    });
    const body = choices.length ? `<div class="choices" role="radiogroup">${choices.join("")}</div>` : "";
    return `<section class="numbered" data-key="${index + 1}番"><span class="number">${index + 1}</span><div>${writer.block(viewpoint.観点, "main", ["テスト観点", itemAt(index, viewpoint), "観点"])}${body}</div></section>`;
  });
  return rows.join("");
}

function choiceHtml([name, note]: [string, string], isChosen: boolean, index: number, pathOf: (field: number) => TextPath, writer: Writer): string {
  return `<button class="choice" role="radio" aria-checked="${isChosen}" data-viewpoint="${index}" data-choice="${escape(name)}"><span class="radio"></span><span>${writer.block(name, "", pathOf(0))}${writer.block(note, "sub", pathOf(1))}</span></button>`;
}

export const knowledgeHtml = (items: any[], writer: Writer): string =>
  items.map((item, index) => `<section>${writer.block(item.問い, "sub", ["前提知識", itemAt(index, item, "答え"), "問い"])}${writer.block(item.答え, "main", ["前提知識", itemAt(index, item, "問い"), "答え"])}</section>`).join("");

export const fragileHtml = (items: any[], writer: Writer): string =>
  items.map((item, index) => `<section>${writer.block(item.すると, "sub", ["壊しやすいところ", itemAt(index, item, "起きること"), "すると"])}${writer.block(item.起きること, "main", ["壊しやすいところ", itemAt(index, item, "すると"), "起きること"])}<button class="place mono" data-code="${escape(item.場所)}">${escape(item.場所)}</button></section>`).join("");

/** path は、データの中のこの場面までの道順 */
export const flowHtml = (scene: Sequence & { 場面: string }, now: number | undefined, path: TextPath, writer: Writer): string =>
  `${sceneText(scene.場面)}<div class="canvas">${sequenceSvg(scene, now, writer, (arrow, index) => [...path, "手順", itemAt(index, arrow, "場所"), "すること"])}</div>`;

export const missingHtml = (lacks: Lack[]): string => `<div class="center"><div><button class="primary" data-create>作る</button>${lacksHtml(lacks)}</div></div>`;

export const requestHtml = (lacks: Lack[]): string =>
  `<div class="request"><textarea aria-label="依頼文" placeholder="足したい機能" data-vscode-context='{"webviewSection":"input","preventDefaultContextMenuItems":false}'></textarea><div class="actions">${lacksHtml(lacks)}<button class="primary" data-request>作る</button></div></div>`;

const lacksHtml = (lacks: Lack[]): string =>
  lacks.length ? `<div class="lacks"><span class="sub">先に</span>${lacks.map((lack) => `<button data-go="${lack.go}">${escape(lack.label)}</button>`).join("")}</div>` : "";

export const problemHtml = (problem: string): string => `<button class="problem" data-fix title="${escape(problem)}">⚠ ${escape(problem)}</button>`;
