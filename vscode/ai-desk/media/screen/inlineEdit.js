/* 文をその場で書き換える */
import { iconButton, paragraph } from "./boxParts.js";
import { tellExtension } from "./extensionHost.js";
import { endOfNotes } from "./notePlacement.js";
import { clickedElement } from "./selectedText.js";
import { page, redraw, shownPage } from "./shownPage.js";
import { focusInput, textInput } from "./textInput.js";

/* 文と入れ替えると、中で押せなくなるか、置けないもの */
const HOSTS = "td,button,details,.canvas,.still,.boxes,.type";

/* 書きかけ。before は、保存のときにファイルの文と比べる */
const edits = new Map();

// ---- 始める・保存する・終える ----
export function startEdit(element) {
  const { key } = shownPage();
  const { edit: path, raw } = element.dataset;
  const id = JSON.stringify([key, path]);
  if (!edits.has(id)) edits.set(id, { id, key, path, before: raw, text: raw });
  redraw();
  focusInput({ name: id, at: edits.get(id).text.length });
  document.activeElement.scrollIntoView({ block: "nearest" });
}

/* 右クリックのメニューから */
export function startClickedEdit() {
  const element = clickedElement()?.closest("[data-edit]");
  if (element && page.contains(element)) startEdit(element);
}

function saveEdit(edit) {
  if (edit.isSaving || !edit.text.trim()) return;
  if (edit.text.trim() === edit.before) return stopEdit(edit);
  Object.assign(edit, { isSaving: true, reason: undefined });
  redraw();
  tellExtension({ edit: { paths: [JSON.parse(edit.path)], before: edit.before, after: edit.text }, id: edit.id });
}

function stopEdit(edit) {
  edits.delete(edit.id);
  redraw();
}

/* 保存の結果が届いた。ほかで変わっていたら、次の保存ではその文と比べる */
export function finishEdit(id, outcome) {
  const edit = edits.get(id);
  if (!edit) return;
  edit.isSaving = false;
  if (outcome.kind === "保存した") edits.delete(id);
  else if (outcome.kind === "違う") Object.assign(edit, { current: outcome.current, before: outcome.current });
  else edit.reason = outcome.reason;
  redraw();
}

// ---- 欄を置く ----
/* 今の画面の書きかけを、元の文のところに出す */
export function placeEdits() {
  const editables = [...page.querySelectorAll("[data-edit]")];
  const elementFor = ({ path, before }) => editables.find((element) => element.dataset.edit === path) ?? editables.find((element) => element.dataset.raw === before);
  const inPage = [...edits.values()].filter((edit) => edit.key === shownPage().key);
  inPage.forEach((edit) => putEdit(editBox(edit), elementFor(edit)));
}

/* ふつうの文は入力欄と入れ替える。押せる部品や図の中には置けないので、その下に出す */
function putEdit(box, element) {
  if (!element) return page.prepend(box);
  const host = element.closest(HOSTS);
  if (host && !host.matches("td")) return endOfNotes(host).after(box);
  element.after(box);
  element.hidden = true;
}

// ---- 欄の中身 ----
function editBox(edit) {
  const box = document.createElement("div");
  box.className = "edit";
  if (edit.current !== undefined) box.append(paragraph("sub", "今のファイルの文"), paragraph("answer ai", edit.current));
  if (edit.reason) box.append(paragraph("reason", edit.reason));
  box.append(inputRow(edit));
  return box;
}

function inputRow(edit) {
  const row = document.createElement("div");
  row.className = "row";
  const save = () => saveEdit(edit);
  const stop = () => stopEdit(edit);
  const input = textInput({ name: edit.id, label: "書き換える", text: edit.text, onInput: (text) => (edit.text = text), onSend: save, onCancel: stop });
  input.readOnly = Boolean(edit.isSaving);
  row.append(input, editButton("check", "保存", save, edit.isSaving), editButton("close", edit.current === undefined ? "やめる" : "ファイルの文のままにする", stop, edit.isSaving));
  return row;
}

function editButton(icon, label, onPress, isDisabled) {
  const button = iconButton(icon, label, onPress);
  button.className = `edit-button ${icon}`;
  button.disabled = Boolean(isDisabled);
  return button;
}
