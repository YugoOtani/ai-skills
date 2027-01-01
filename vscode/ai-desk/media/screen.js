"use strict";
/* 拡張が組み立てた画面を出し、押されたものを知らせる。何を選んでいるかは拡張が決める */
const vscode = acquireVsCodeApi();
const page = document.getElementById("page");
const tip = document.getElementById("tip");
const TIP_GAP = 6;
let shownKey;
let shownHtml;
/* 依頼文。ほかの画面へ移っても消さない。送ったあとは、次に開いたときに空にする */
let draft = "";
let isSent = false;

/* ---- 出す ---- */
const openNodes = () => new Set([...document.querySelectorAll("details[open]")].map((node) => node.dataset.node));

/* 同じ画面が書き換わっただけなら、読んでいた位置と開いていたフォルダを保つ */
function show({ key, html, node }) {
  const isSame = key === shownKey;
  if (isSame && html === shownHtml && !node) return;
  shownHtml = html;
  const canvasTop = isSame ? page.querySelector(".canvas")?.scrollTop : 0;
  const pageTop = isSame ? page.scrollTop : 0;
  const opened = isSame ? openNodes() : new Set();
  shownKey = key;
  tip.hidden = true;
  page.innerHTML = html;
  document.querySelectorAll("details").forEach((details) => (details.open = opened.has(details.dataset.node)));
  page.scrollTop = pageTop;
  if (page.querySelector("textarea")) restoreDraft(isSame);
  const canvas = page.querySelector(".canvas");
  if (canvas) canvas.scrollTop = canvasTop ?? 0;
  page.querySelector(".canvas .now, .type[aria-current]")?.scrollIntoView({ block: "nearest" });
  if (node) openNode(node);
}

function restoreDraft(isSame) {
  const input = page.querySelector("textarea");
  if (isSent && !isSame) draft = "";
  isSent = false;
  input.value = draft;
  input.addEventListener("input", () => (draft = input.value));
  input.focus();
}

function openNode(name) {
  const found = [...document.querySelectorAll(".tree > li > details")].find((details) => details.dataset.node === name);
  if (!found) return;
  found.open = true;
  found.scrollIntoView({ block: "start" });
}

/* ---- 押す ---- */
const TARGETS = "[data-create],[data-request],[data-fix],[data-go],[data-place],[data-step],[data-code],[data-choice],[data-module]";

function press(target) {
  const { place, step, file, code, choice, viewpoint, module } = target.dataset;
  if (target.dataset.create !== undefined) vscode.postMessage({ create: true });
  else if (target.dataset.request !== undefined) sendRequest();
  else if (target.dataset.fix !== undefined) vscode.postMessage({ fix: true });
  else if (target.dataset.go !== undefined) vscode.postMessage({ go: target.dataset.go });
  else if (place !== undefined) vscode.postMessage({ place: Number(place) });
  else if (step !== undefined) vscode.postMessage({ step, file });
  else if (code !== undefined) vscode.postMessage({ code });
  else if (choice !== undefined) vscode.postMessage({ viewpoint: Number(viewpoint), choice });
  else vscode.postMessage({ module });
}

function sendRequest() {
  isSent = true;
  vscode.postMessage({ request: draft });
}

document.addEventListener("click", (event) => {
  const target = event.target.closest(TARGETS);
  if (target && !target.closest(".still")) press(target);
});
document.addEventListener("keydown", (event) => {
  const target = event.target.closest?.("g[data-place],.type[data-place],g[data-module]");
  if (!target || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  press(target);
});

/* ---- 聞く場所 ---- */
const BLOCKS = "p,h1,h2,td,summary,.call,.step,.type,text";

function targetAt(element, selected) {
  const block = element?.closest(BLOCKS);
  const text = selected || block?.textContent || "";
  return text.trim() ? { key: element?.closest("[data-key]")?.dataset.key ?? "", text } : null;
}

/* 右クリックした場所の文。右クリックで選択が外れた知らせは、あとから届くことがある */
let clicked = null;

function noticeSelection() {
  const selection = getSelection();
  const text = selection.toString();
  const node = selection.anchorNode;
  vscode.postMessage({ target: text ? targetAt(node?.nodeType === Node.TEXT_NODE ? node.parentElement : node, text) : clicked });
}

document.addEventListener("selectionchange", noticeSelection);
document.addEventListener("contextmenu", (event) => {
  if (getSelection().toString()) return;
  clicked = targetAt(event.target, "");
  vscode.postMessage({ target: clicked });
});
document.addEventListener("mousedown", (event) => {
  if (event.button === 0) clicked = null;
});

/* ---- 用語の意味 ---- */
function showTip(term) {
  tip.textContent = term.dataset.tip;
  tip.hidden = false;
  const around = term.getBoundingClientRect();
  const isRoomBelow = around.bottom + TIP_GAP + tip.offsetHeight < innerHeight;
  tip.style.left = `${Math.max(TIP_GAP, Math.min(around.left, innerWidth - tip.offsetWidth - TIP_GAP))}px`;
  tip.style.top = `${isRoomBelow ? around.bottom + TIP_GAP : around.top - tip.offsetHeight - TIP_GAP}px`;
}
const followTerm = (event) => {
  const term = event.target.closest?.(".term");
  if (term) showTip(term);
  else tip.hidden = true;
};
document.addEventListener("mouseover", followTerm);
document.addEventListener("focusin", followTerm);
document.addEventListener("scroll", () => (tip.hidden = true), true);

window.addEventListener("message", (event) => show(event.data));
vscode.postMessage("ready");
