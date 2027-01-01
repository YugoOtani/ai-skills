/** 文が並ぶ画面。仕様、テスト観点、前提知識、壊しやすいところ、既存の処理 */
import { Lack } from "../request";
import { Sequence, sequenceSvg } from "./sequence";
import { escape, Writer } from "./text";

const UNDECIDED = '<p class="sub">未決</p>';

export function specHtml(spec: any, writer: Writer): string {
  const rows = spec.仕様.map((question: any) => {
    const answer = question.答え === undefined ? UNDECIDED : writer.block(question.答え, "main");
    return `<section class="numbered" data-key="${escape(question.番号)}"><span class="number">${escape(question.番号)}</span><div>${writer.block(question.問い, "sub")}${answer}</div></section>`;
  });
  return `<h1>${escape(spec.機能)}</h1>${rows.join("")}`;
}

export function testsHtml(spec: any, writer: Writer): string {
  const rows = spec.テスト観点.map((viewpoint: any, index: number) => {
    const choices = (viewpoint.選択肢 ?? []).map(([name, note]: [string, string]) => choiceHtml(name, note, viewpoint.選んだ案 === name, index, writer));
    const body = choices.length ? `<div class="choices" role="radiogroup">${choices.join("")}</div>` : "";
    return `<section class="numbered" data-key="${index + 1}番"><span class="number">${index + 1}</span><div>${writer.block(viewpoint.観点, "main")}${body}</div></section>`;
  });
  return rows.join("");
}

function choiceHtml(name: string, note: string, isChosen: boolean, index: number, writer: Writer): string {
  return `<button class="choice" role="radio" aria-checked="${isChosen}" data-viewpoint="${index}" data-choice="${escape(name)}"><span class="radio"></span><span>${writer.block(name)}${writer.block(note, "sub")}</span></button>`;
}

export const knowledgeHtml = (items: any[], writer: Writer): string =>
  items.map((item) => `<section>${writer.block(item.問い, "sub")}${writer.block(item.答え, "main")}</section>`).join("");

export const fragileHtml = (items: any[], writer: Writer): string =>
  items.map((item) => `<section>${writer.block(item.すると, "sub")}${writer.block(item.起きること, "main")}<button class="place mono" data-code="${escape(item.場所)}">${escape(item.場所)}</button></section>`).join("");

export const flowHtml = (scene: Sequence, now: number | undefined, writer: Writer): string => `<div class="canvas">${sequenceSvg(scene, now, writer)}</div>`;

export const missingHtml = (lacks: Lack[]): string => `<div class="center"><div><button class="primary" data-create>作る</button>${lacksHtml(lacks)}</div></div>`;

export const requestHtml = (lacks: Lack[]): string =>
  `<div class="request"><textarea aria-label="依頼文" placeholder="足したい機能" data-vscode-context='{"webviewSection":"input","preventDefaultContextMenuItems":false}'></textarea><div class="actions">${lacksHtml(lacks)}<button class="primary" data-request>作る</button></div></div>`;

const lacksHtml = (lacks: Lack[]): string =>
  lacks.length ? `<div class="lacks"><span class="sub">先に</span>${lacks.map((lack) => `<button data-go="${lack.go}">${escape(lack.label)}</button>`).join("")}</div>` : "";

export const problemHtml = (problem: string): string => `<button class="problem" data-fix title="${escape(problem)}">⚠ ${escape(problem)}</button>`;
