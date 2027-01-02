/* 画面を出す。同じ画面が書き換わっただけなら、読んでいた位置と開いていたものを保つ */
import { placeEdits } from "./inlineEdit.js";
import { commentBoxName } from "./noteBoxes.js";
import { placeNotes } from "./notePlacement.js";
import { restoreRequestDraft } from "./requestDraft.js";
import { onRedraw, page, replaceShownPage, shownPage } from "./shownPage.js";
import { hideTip } from "./termTip.js";
import { focusInput, focusedInput } from "./textInput.js";

onRedraw((next) => draw(next, true));

export function show(next) {
  const before = shownPage();
  const isSame = next.key === before.key;
  if (isSame && !isChanged(before, next)) {
    replaceShownPage(next);
    markHere(next.here);
  } else draw(next, isSame);
}

/* エディタのカーソルがある矢印 */
export function markHere(here) {
  replaceShownPage({ ...shownPage(), here });
  page.querySelectorAll(".call").forEach((call) => call.classList.toggle("here", here.includes(Number(call.dataset.place))));
}

const contentOf = ({ html, notes, comments }) => JSON.stringify([html, notes, comments]);

/* node と comment は、見せる場所の指定。中身が同じでも動かす */
const isChanged = (before, next) => Boolean(next.node || next.comment) || contentOf(before) !== contentOf(next);

function draw(next, isSame) {
  const view = isSame ? currentView() : newView();
  replaceShownPage(next);
  hideTip();
  page.innerHTML = next.html;
  openFolders(view.folders);
  placeNotes(next.notes, next.comments, view.closedReplies, new Set([...view.openedNotes, ...(next.comment ? [commentBoxName(next.comment)] : [])]));
  placeEdits();
  markHere(next.here);
  restorePosition(view);
  restoreRequestDraft(isSame);
  revealChosen(view.canvasTop, next);
}

// ---- 保つもの ----
const newView = () => ({ folders: new Set(), openedNotes: new Set(), closedReplies: new Set(), input: undefined, pageTop: 0, canvasTop: 0 });

const currentView = () => ({
  folders: datasetsOf(document, "details[open]", "node"),
  openedNotes: datasetsOf(page, ".note:not([hidden])", "box"),
  closedReplies: datasetsOf(page, ".note[data-reply][hidden]", "reply"),
  input: focusedInput(),
  pageTop: page.scrollTop,
  canvasTop: page.querySelector(".canvas")?.scrollTop ?? 0,
});

const datasetsOf = (root, selector, name) => new Set([...root.querySelectorAll(selector)].map((element) => element.dataset[name]));

const openFolders = (names) => document.querySelectorAll("details").forEach((details) => (details.open = names.has(details.dataset.node)));

function restorePosition({ pageTop, input }) {
  page.scrollTop = pageTop;
  focusInput(input);
}

// ---- 見せる場所 ----
/* 図は元の位置に戻してから、選んでいるものが見えるだけ動かす */
function revealChosen(canvasTop, { node, comment }) {
  const canvas = page.querySelector(".canvas");
  if (canvas) canvas.scrollTop = canvasTop;
  page.querySelector(".canvas .now, .type[aria-current]")?.scrollIntoView({ block: "nearest" });
  if (node) openFolder(node);
  if (comment) page.querySelector(`[data-box="${commentBoxName(comment)}"]`)?.scrollIntoView({ block: "center" });
}

function openFolder(name) {
  const found = [...document.querySelectorAll(".tree > li > details")].find((details) => details.dataset.node === name);
  if (!found) return;
  found.open = true;
  found.scrollIntoView({ block: "start" });
}
