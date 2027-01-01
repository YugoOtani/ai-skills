"use strict";
/* 拡張が組み立てた画面を出し、押されたものを知らせる。何を選んでいるかは拡張が決める */
const vscode = acquireVsCodeApi();
const page = document.getElementById("page");
const tip = document.getElementById("tip");
const TIP_GAP = 6;
let shownKey;
let shownHtml;
let shownBoxes;
let shownPage;
/* 依頼文。ほかの画面へ移っても消さない。送ったあとは、次に開いたときに空にする */
let draft = "";
let isSent = false;

/* ---- 出す ---- */
const openNodes = () => new Set([...document.querySelectorAll("details[open]")].map((node) => node.dataset.node));

/* 同じ画面が書き換わっただけなら、読んでいた位置と開いていたフォルダを保つ */
const redraw = () => show({ ...shownPage, node: undefined, comment: undefined }, true);

function show(next, isForced = false) {
  const { key, html, node, comment, notes, comments, here } = next;
  shownPage = next;
  const isSame = key === shownKey;
  const boxes = JSON.stringify([notes, comments]);
  if (isSame && html === shownHtml && boxes === shownBoxes && !node && !comment && !isForced) return markHere(here);
  shownHtml = html;
  shownBoxes = boxes;
  const canvasTop = isSame ? page.querySelector(".canvas")?.scrollTop : 0;
  const pageTop = isSame ? page.scrollTop : 0;
  const opened = isSame ? openNodes() : new Set();
  const openedBoxes = isSame ? boxNames(".note:not([hidden])") : new Set();
  const closedBoxes = isSame ? new Set([...page.querySelectorAll(".note[data-reply][hidden]")].map((box) => box.dataset.reply)) : new Set();
  const input = isSame ? inputNow() : undefined;
  if (comment) openedBoxes.add(commentBoxName(comment));
  shownKey = key;
  tip.hidden = true;
  page.innerHTML = html;
  document.querySelectorAll("details").forEach((details) => (details.open = opened.has(details.dataset.node)));
  placeBoxes(notes, comments, closedBoxes, openedBoxes);
  placeEdits();
  markHere(here);
  page.scrollTop = pageTop;
  focusInput(input);
  if (page.querySelector(".request textarea")) restoreDraft(isSame);
  const canvas = page.querySelector(".canvas");
  if (canvas) canvas.scrollTop = canvasTop ?? 0;
  page.querySelector(".canvas .now, .type[aria-current]")?.scrollIntoView({ block: "nearest" });
  if (node) openNode(node);
  if (comment) page.querySelector(`[data-box="${commentBoxName(comment)}"]`)?.scrollIntoView({ block: "center" });
}

const commentBoxName = (number) => `comment${number}`;

function restoreDraft(isSame) {
  const input = page.querySelector(".request textarea");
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

/* ---- エディタのカーソルがある矢印 ---- */
function markHere(here) {
  shownPage = { ...shownPage, here };
  page.querySelectorAll(".call").forEach((call) => call.classList.toggle("here", here.includes(Number(call.dataset.place))));
}

/* ---- 文に付ける枠。残した質問とコメント ---- */
const BLOCKS = "p,h1,h2,td,summary,.call,.step,.type,text";
const SVG = "http://www.w3.org/2000/svg";
const BUBBLE = "M2 3h12v8H7l-3 3v-3H2z";
const ICONS = {
  trash: "M3 4h10M6 4V2.5h4V4M4.5 4l.5 9.5h6l.5-9.5M7 6.5v5M9 6.5v5",
  check: "M3 8.5l3.5 3.5L13 4.5",
  close: "M4 4l8 8M12 4l-8 8",
};
const MARK_GAP = 8;
const MARK_WIDTH = 20;
const normalized = (text) => text.replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, "$1").replace(/[\s`]/g, "");

/* 番号や型のコードを除いた、その場所の文 */
function textOf(block) {
  const main = block.matches(".step") ? block.querySelector("span:not(.number)") : block.matches(".type") ? block.querySelector("b") : block;
  return main.textContent;
}
const keyOf = (element) => element?.closest("[data-key]")?.dataset.key ?? "";

/* 印を足すと文の中身が変わるので、先に全部の置き場所を決める */
function placeBoxes(notes, comments, closed, opened) {
  const blocks = [...page.querySelectorAll(BLOCKS)].map((block) => ({ block, text: normalized(block.textContent), key: keyOf(block) }));
  const findBlock = (key, text) => blockOf(blocks, key, normalized(text));
  const writing = writings.get(shownKey);
  const items = [
    ...notes.map(({ key, note }) => ({ box: noteBox(note), block: findBlock(key, note.文), kind: "kept" })),
    ...comments.map((comment) => ({ box: talkBox(comment), block: findBlock(comment.場所.キー ?? "", comment.場所.文), kind: comment.状態 === "返事あり" ? "replied" : "asked", lost: comment.場所.文 })),
    ...(writing ? [{ box: writingBox(writing), block: findBlock(writing.key, writing.text), kind: "writing", lost: writing.text }] : []),
  ];
  items.forEach(({ box, kind }) => (box.hidden = !(opened.has(box.dataset.box) || kind === "writing" || (kind === "replied" && !closed.has(box.dataset.reply)))));
  items.filter(({ block }) => block).forEach(({ box, block, kind }) => attach(box, block, kind));
  items.filter(({ block, lost }) => !block && lost).reverse().forEach(({ box, lost }) => putOnTop(box, lost));
}

const boxNames = (selector) => new Set([...page.querySelectorAll(selector)].map((box) => box.dataset.box));

/* 番号がずれても、文がそっくり同じなら付いていく */
function blockOf(blocks, key, text) {
  const inKey = blocks.find((candidate) => text && candidate.key === key && candidate.text.includes(text));
  return (inKey ?? blocks.find((candidate) => text && candidate.text === text))?.block;
}

function attach(box, block, kind) {
  const label = block.matches(".call") ? block.querySelector(".label") : block;
  const isDrawn = label instanceof SVGElement;
  if (kind !== "writing") setMark(isDrawn ? drawnMark(label) : textMark(block), box, kind);
  const around = isDrawn ? label.closest(".canvas,.still") : (block.closest("button") ?? block);
  if (around.tagName === "TD") around.append(box);
  else endOfBoxes(around).after(box);
}

/* 同じ文に2つ以上あれば、付けた順に並べる */
function endOfBoxes(element) {
  let last = element;
  while (last.nextElementSibling?.matches(".note")) last = last.nextElementSibling;
  return last;
}

/* 付けた文がなくなっても、見失わないように一番上に出す */
function putOnTop(box, text) {
  const quote = document.createElement("p");
  quote.className = "sub lost";
  quote.textContent = text;
  box.prepend(quote);
  box.hidden = false;
  page.prepend(box);
}

function textMark(block) {
  const mark = document.createElement("span");
  mark.innerHTML = `<svg viewBox="0 0 16 16"><path d="${BUBBLE}"/></svg>`;
  const last = block.lastElementChild;
  (block.matches(".step") ? block.querySelector("span:not(.number)") : block.matches("td") && last?.matches("p,div") ? last : block).append(mark);
  return mark;
}

function drawnMark(label) {
  const area = label.getBBox();
  const marks = [...label.parentNode.querySelectorAll(".note-mark")].filter((mark) => mark.label === label).length;
  const mark = document.createElementNS(SVG, "g");
  mark.label = label;
  mark.setAttribute("transform", `translate(${area.x + area.width + MARK_GAP + marks * MARK_WIDTH} ${area.y + area.height / 2 - 8})`);
  mark.innerHTML = `<rect class="hit" width="16" height="16"/><path d="${BUBBLE}"/>`;
  label.parentNode.append(mark);
  return mark;
}

function setMark(mark, box, kind) {
  mark.classList.add("note-mark", kind);
  mark.setAttribute("role", "button");
  mark.setAttribute("tabindex", "0");
  mark.setAttribute("aria-label", box.querySelector("p").textContent);
  mark.setAttribute("aria-expanded", String(!box.hidden));
  mark.toggleNote = () => {
    box.hidden = !box.hidden;
    mark.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.scrollIntoView({ block: "nearest" });
  };
}

/* ---- 枠の中 ---- */
function boxOf(name, kind) {
  const box = document.createElement("div");
  box.className = `note ${kind}`;
  box.dataset.box = name;
  return box;
}

function paragraph(className, text) {
  const line = document.createElement("p");
  line.className = className;
  line.append(...inlineCode(text));
  return line;
}

function iconButton(icon, label, onPress) {
  const button = document.createElement("button");
  button.className = "corner";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = `<svg viewBox="0 0 16 16"><path d="${ICONS[icon]}"/></svg>`;
  button.addEventListener("click", onPress);
  return button;
}

function noteBox(note) {
  const box = boxOf(JSON.stringify(note), "kept");
  box.append(paragraph("sub", note.問い), paragraph("answer", note.答え), iconButton("trash", "この質問を消す", () => vscode.postMessage({ remove: note })));
  return box;
}

/* AIの返事がまだなければ消せる。あれば、確かめて閉じる */
function talkBox(comment) {
  const number = comment.番号;
  const name = commentBoxName(number);
  const box = boxOf(name, "talk");
  if (comment.状態 === "返事あり") box.dataset.reply = `${number}:${comment.やりとり.length}`;
  const isAnswered = comment.やりとり.some((one) => one.だれ === "AI");
  comment.やりとり.forEach((one) => box.append(paragraph(one.だれ === "AI" ? "answer ai" : "answer", one.文)));
  box.append(isAnswered ? iconButton("check", "閉じる", () => vscode.postMessage({ close: number })) : iconButton("trash", "このコメントを消す", () => vscode.postMessage({ drop: number })));
  const send = (body) => {
    drafts.delete(name);
    vscode.postMessage({ append: number, body });
  };
  const input = inputOf(drafts.get(name) ?? "", (text) => drafts.set(name, text), send, () => input.blur());
  input.dataset.input = name;
  input.setAttribute("aria-label", "書き足す");
  box.append(input);
  return box;
}

function writingBox(writing) {
  const box = boxOf("writing", "talk");
  const stop = () => {
    writings.delete(shownKey);
    box.remove();
  };
  const send = (body) => {
    stop();
    vscode.postMessage({ add: { key: writing.key, text: writing.text }, body });
  };
  const input = inputOf(writing.draft, (text) => (writing.draft = text), send, stop);
  input.dataset.input = "writing";
  input.placeholder = "直してほしいこと";
  input.setAttribute("aria-label", input.placeholder);
  box.append(input, iconButton("close", "やめる", stop));
  return box;
}

/* 書きかけ。画面が書き換わっても、ほかの画面へ移っても残す */
const drafts = new Map();
const writings = new Map();

function inputOf(text, onInput, onSend, onCancel) {
  const input = document.createElement("textarea");
  input.rows = 1;
  input.value = text;
  input.dataset.vscodeContext = '{"webviewSection":"input","preventDefaultContextMenuItems":false}';
  input.addEventListener("input", () => onInput(input.value));
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && input.value.trim()) onSend(input.value);
    if (event.key === "Escape" && !event.isComposing) onCancel();
  });
  return input;
}

const inputNow = () => (document.activeElement?.dataset.input ? { name: document.activeElement.dataset.input, at: document.activeElement.selectionStart } : undefined);

function focusInput(now) {
  const input = now && [...page.querySelectorAll("[data-input]")].find((candidate) => candidate.dataset.input === now.name);
  if (!input) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(now.at, now.at);
}

/* 選んでいる文が2つの段落にまたがると、あとで探せない。そのときは、押した場所の文の全体にする */
function compose() {
  const selection = getSelection();
  const isSelected = selection.toString().trim() !== "" && page.contains(selection.anchorNode);
  const element = isSelected ? elementOf(selection.anchorNode) : clickedElement;
  const block = element?.closest(BLOCKS);
  if (!block || !page.contains(block) || block.closest(".note")) return;
  const selected = selection.toString();
  const text = isSelected && normalized(textOf(block)).includes(normalized(selected)) ? selected : textOf(block);
  writings.set(shownKey, { key: keyOf(block), text: text.trim(), draft: writings.get(shownKey)?.draft ?? "" });
  redraw();
  const input = page.querySelector('[data-input="writing"]');
  input.scrollIntoView({ block: "nearest" });
  input.focus({ preventScroll: true });
}

function inlineCode(text) {
  return text.split(/(`[^`\n]+`)/).map((part) => {
    if (!/^`.+`$/.test(part)) return part;
    const code = document.createElement("code");
    code.textContent = part.slice(1, -1);
    return code;
  });
}

/* ---- その場で書き換える ---- */
/* 書きかけ。before は、保存のときにファイルの文と比べる */
const edits = new Map();
const HOSTS = "td,button,details,.canvas,.still,.boxes,.type";

function startEdit(element) {
  const id = JSON.stringify([shownKey, element.dataset.edit]);
  const { edit: path, raw } = element.dataset;
  if (!edits.has(id)) edits.set(id, { id, key: shownKey, path, before: raw, text: raw });
  redraw();
  focusInput({ name: id, at: edits.get(id).text.length });
  document.activeElement.scrollIntoView({ block: "nearest" });
}

/* 右クリックのメニューから */
function startClickedEdit() {
  const element = clickedElement?.closest("[data-edit]");
  if (element && page.contains(element)) startEdit(element);
}

function placeEdits() {
  const editables = [...page.querySelectorAll("[data-edit]")];
  const findPlace = ({ path, before }) => editables.find((element) => element.dataset.edit === path) ?? editables.find((element) => element.dataset.raw === before);
  [...edits.values()].filter((edit) => edit.key === shownKey).forEach((edit) => putEdit(editBox(edit), findPlace(edit)));
}

/* ふつうの文は入力欄と入れ替える。押せる部品や図の中には置けないので、その下に出す */
function putEdit(box, element) {
  if (!element) return page.prepend(box);
  const host = element.closest(HOSTS);
  if (host?.matches("td")) element.after(box);
  else if (host) return endOfBoxes(host).after(box);
  else element.after(box);
  element.hidden = true;
}

function editBox(edit) {
  const box = document.createElement("div");
  box.className = "edit";
  const stop = () => {
    edits.delete(edit.id);
    redraw();
  };
  const input = inputOf(edit.text, (text) => (edit.text = text), () => saveEdit(edit), stop);
  input.dataset.input = edit.id;
  input.readOnly = Boolean(edit.isSaving);
  input.setAttribute("aria-label", "書き換える");
  if (edit.current !== undefined) box.append(paragraph("sub", "今のファイルの文"), paragraph("answer ai", edit.current));
  if (edit.reason) box.append(paragraph("reason", edit.reason));
  const row = document.createElement("div");
  row.className = "row";
  row.append(input, editButton("check", "保存", () => saveEdit(edit), edit.isSaving), editButton("close", edit.current === undefined ? "やめる" : "ファイルの文のままにする", stop, edit.isSaving));
  box.append(row);
  return box;
}

function editButton(icon, label, onPress, isDisabled) {
  const button = iconButton(icon, label, onPress);
  button.className = `edit-button ${icon}`;
  button.disabled = Boolean(isDisabled);
  return button;
}

function saveEdit(edit) {
  if (edit.isSaving || !edit.text.trim()) return;
  const isSame = edit.text.trim() === edit.before;
  if (isSame) edits.delete(edit.id);
  else Object.assign(edit, { isSaving: true, reason: undefined });
  redraw();
  if (!isSame) vscode.postMessage({ edit: { paths: [JSON.parse(edit.path)], before: edit.before, after: edit.text }, id: edit.id });
}

/* ほかで変わっていたら、次の保存ではその文と比べる */
function finishEdit(id, outcome) {
  const edit = edits.get(id);
  if (!edit) return;
  edit.isSaving = false;
  if (outcome.kind === "保存した") edits.delete(id);
  else if (outcome.kind === "違う") Object.assign(edit, { current: outcome.current, before: outcome.current });
  else edit.reason = outcome.reason;
  redraw();
}

/* 文をなぞって選んだときと、押すと別の動きをするものでは、入力欄を開かない */
function editableAt(target) {
  const isSelecting = getSelection().toString().trim() !== "";
  const element = target.closest("[data-edit]");
  return element && !isSelecting && !(element instanceof SVGElement) && !target.closest(`${TARGETS},summary,.note`) ? element : undefined;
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
  const mark = event.target.closest(".note-mark");
  if (mark) return mark.toggleNote();
  const target = event.target.closest(TARGETS);
  if (target && !target.closest(".still")) return press(target);
  const element = editableAt(event.target);
  if (element) startEdit(element);
});
document.addEventListener("keydown", (event) => {
  const mark = event.target.closest?.(".note-mark");
  if (mark && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    return mark.toggleNote();
  }
  const target = event.target.closest?.("g[data-place],.type[data-place],g[data-module]");
  if (!target || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  press(target);
});

/* ---- 聞く場所 ---- */

function targetAt(element, selected) {
  const block = element?.closest(BLOCKS);
  const text = selected || block?.textContent || "";
  return text.trim() ? { key: keyOf(element), text } : null;
}

/* 右クリックした場所の文。右クリックで選択が外れた知らせは、あとから届くことがある */
let clicked = null;
let clickedElement = null;
const elementOf = (node) => (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node);

function noticeSelection() {
  const selection = getSelection();
  const text = selection.toString();
  vscode.postMessage({ target: text ? targetAt(elementOf(selection.anchorNode), text) : clicked });
}

document.addEventListener("selectionchange", noticeSelection);
document.addEventListener("contextmenu", (event) => {
  if (getSelection().toString()) return;
  clicked = targetAt(event.target, "");
  clickedElement = event.target;
  vscode.postMessage({ target: clicked });
});
document.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  clicked = null;
  clickedElement = null;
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

window.addEventListener("message", (event) => {
  if (event.data.compose) compose();
  else if (event.data.startEdit) startClickedEdit();
  else if (event.data.edited) finishEdit(event.data.edited, event.data.outcome);
  else if (event.data.key === undefined) markHere(event.data.here);
  else show(event.data);
});
vscode.postMessage("ready");
