/* 押したときの動き。クリックと、キーで押すこと */
import { tellExtension } from "./extensionHost.js";
import { startEdit } from "./inlineEdit.js";
import { sendRequest } from "./requestDraft.js";

const TARGETS = "[data-create],[data-request],[data-fix],[data-go],[data-place],[data-step],[data-code],[data-choice],[data-module]";
/* ボタンではないので、キーで押す動きを足すもの */
const KEY_TARGETS = "g[data-place],.type[data-place],g[data-module]";
const PRESS_KEYS = ["Enter", " "];

export function watchPresses() {
  document.addEventListener("click", ({ target }) => pressAt(target));
  document.addEventListener("keydown", pressByKey);
}

/* 印、押せる部品、書き換えられる文の順に探す */
function pressAt(element) {
  const mark = element.closest(".note-mark");
  if (mark) return mark.toggleNote();
  const target = element.closest(TARGETS);
  if (target && !target.closest(".still")) return press(target);
  const editable = editableAt(element);
  if (editable) startEdit(editable);
}

function pressByKey(event) {
  if (!PRESS_KEYS.includes(event.key)) return;
  const mark = event.target.closest?.(".note-mark");
  const target = event.target.closest?.(KEY_TARGETS);
  if (!mark && !target) return;
  event.preventDefault();
  if (mark) mark.toggleNote();
  else press(target);
}

function press(target) {
  if (target.dataset.request !== undefined) sendRequest();
  else tellExtension(messageOf(target.dataset));
}

function messageOf({ create, fix, go, place, step, file, code, choice, viewpoint, module }) {
  if (create !== undefined) return { create: true };
  if (fix !== undefined) return { fix: true };
  if (go !== undefined) return { go };
  if (place !== undefined) return { place: Number(place) };
  if (step !== undefined) return { step, file };
  if (code !== undefined) return { code };
  return choice === undefined ? { module } : { viewpoint: Number(viewpoint), choice };
}

/* 文をなぞって選んだときと、押すと別の動きをするものでは、入力欄を開かない */
function editableAt(target) {
  const isSelecting = getSelection().toString().trim() !== "";
  const element = target.closest("[data-edit]");
  return element && !isSelecting && !(element instanceof SVGElement) && !target.closest(`${TARGETS},summary,.note`) ? element : undefined;
}
