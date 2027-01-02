/** 文が並ぶ画面。仕様、テスト観点、前提知識、壊しやすいところ、既存の処理 */
import { itemAt, TextPath } from "../domain/editing/textPath";
import { Prerequisite } from "../domain/requests/prerequisites";
import { sceneText, Sequence, sequenceSvg } from "./sequenceSvg";
import { escapeHtml, TextWriter } from "./textWriter";

const UNDECIDED = '<p class="sub">未決</p>';

// ---- 仕様とテスト観点 ----
export const specHtml = (spec: any, writer: TextWriter): string => `<h1>${escapeHtml(spec.機能)}</h1>${spec.仕様.map((question: any, index: number) => questionHtml(question, index, writer)).join("")}`;

function questionHtml(question: any, index: number, writer: TextWriter): string {
  // 仕様の問いと答えを、番号を付けて書き換えられる文として出す。答えが決まっていなければ「未決」と出す
  const pathOf = (field: string): TextPath => ["仕様", itemAt(index, question, "番号"), field];
  const answer = question.答え === undefined ? UNDECIDED : writer.block(question.答え, "main", pathOf("答え"));
  return numberedHtml(question.番号, question.番号, `${writer.block(question.問い, "sub", pathOf("問い"))}${answer}`);
}

export const testsHtml = (spec: any, writer: TextWriter): string => spec.テスト観点.map((viewpoint: any, index: number) => viewpointHtml(viewpoint, index, writer)).join("");

function viewpointHtml(viewpoint: any, index: number, writer: TextWriter): string {
  // テスト観点の文と選択肢を、番号を付けて出す
  const choices = choicesHtml(viewpoint, index, writer); // 用語の印は最初の1回だけ付く。観点の文より、選択肢に付ける
  const text = writer.block(viewpoint.観点, "main", ["テスト観点", itemAt(index, viewpoint), "観点"]);
  return numberedHtml(`${index + 1}番`, index + 1, `${text}${choices}`);
}

function choicesHtml(viewpoint: any, index: number, writer: TextWriter): string {
  // テスト観点の選択肢を、選んだ案がわかるボタンにする
  const choices: [string, string][] = viewpoint.選択肢 ?? [];
  const buttons = choices.map((choice, order) => {
    const pathOf = (field: number): TextPath => ["テスト観点", itemAt(index, viewpoint, "観点"), "選択肢", itemAt(order, choice, 1 - field), field];
    return choiceHtml(choice, viewpoint.選んだ案 === choice[0], index, pathOf, writer);
  });

  // 選択肢のあるテスト観点にだけ、ボタンを1つだけ選べる組として出す
  return buttons.length ? `<div class="choices" role="radiogroup">${buttons.join("")}</div>` : "";
}

function choiceHtml([name, note]: [string, string], isChosen: boolean, index: number, pathOf: (field: number) => TextPath, writer: TextWriter): string {
  return `<button class="choice" role="radio" aria-checked="${isChosen}" data-viewpoint="${index}" data-choice="${escapeHtml(name)}"><span class="radio"></span><span>${writer.block(name, "", pathOf(0))}${writer.block(note, "sub", pathOf(1))}</span></button>`;
}

const numberedHtml = (key: string, number: string | number, body: string): string => `<section class="numbered" data-key="${escapeHtml(key)}"><span class="number">${escapeHtml(number)}</span><div>${body}</div></section>`;

// ---- タスク ----
export const knowledgeHtml = (items: any[], writer: TextWriter): string => items.map((item, index) => knowledgeItemHtml(item, index, writer)).join("");

function knowledgeItemHtml(item: any, index: number, writer: TextWriter): string {
  const question = writer.block(item.問い, "sub", ["前提知識", itemAt(index, item, "答え"), "問い"]);
  const answer = writer.block(item.答え, "main", ["前提知識", itemAt(index, item, "問い"), "答え"]);
  return `<section>${question}${answer}</section>`;
}

export const fragileHtml = (items: any[], writer: TextWriter): string => items.map((item, index) => fragileItemHtml(item, index, writer)).join("");

function fragileItemHtml(item: any, index: number, writer: TextWriter): string {
  const cause = writer.block(item.すると, "sub", ["壊しやすいところ", itemAt(index, item, "起きること"), "すると"]);
  const effect = writer.block(item.起きること, "main", ["壊しやすいところ", itemAt(index, item, "すると"), "起きること"]);
  const place = `<button class="place mono" data-code="${escapeHtml(item.場所)}">${escapeHtml(item.場所)}</button>`;
  return `<section>${cause}${effect}${place}</section>`;
}

/** path は、データの中のこの場面までの道順 */
export const flowHtml = (scene: Sequence & { 場面: string }, now: number | undefined, path: TextPath, writer: TextWriter): string =>
  `${sceneText(scene.場面)}<div class="canvas">${sequenceSvg(scene, now, writer, (arrow, index) => [...path, "手順", itemAt(index, arrow, "場所"), "すること"])}</div>`;

// ---- まだない画面と、問題 ----
export const missingHtml = (prerequisites: Prerequisite[]): string => `<div class="center"><div><button class="primary" data-create>作る</button>${prerequisitesHtml(prerequisites)}</div></div>`;

export const requestHtml = (prerequisites: Prerequisite[]): string =>
  `<div class="request"><textarea aria-label="依頼文" placeholder="足したい機能" data-vscode-context='{"webviewSection":"input","preventDefaultContextMenuItems":false}'></textarea><div class="actions">${prerequisitesHtml(prerequisites)}<button class="primary" data-request>作る</button></div></div>`;

const prerequisitesHtml = (prerequisites: Prerequisite[]): string =>
  prerequisites.length ? `<div class="lacks"><span class="sub">先に</span>${prerequisites.map((lack) => `<button data-go="${lack.go}">${escapeHtml(lack.label)}</button>`).join("")}</div>` : "";

export const problemHtml = (problem: string): string => `<button class="problem" data-fix title="${escapeHtml(problem)}">⚠ ${escapeHtml(problem)}</button>`;
