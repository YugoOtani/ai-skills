/* 複数行の入力欄。Ctrl+Enterで送り、Escでやめる */
import { page } from "./shownPage.js";

/* name は、描き直したあとに同じ欄を見つけるための名前 */
export function textInput({ name, label, text, onInput, onSend, onCancel }) {
  const input = document.createElement("textarea");
  input.rows = 1;
  input.value = text;
  input.dataset.input = name;
  input.setAttribute("aria-label", label);
  input.dataset.vscodeContext = '{"webviewSection":"input","preventDefaultContextMenuItems":false}';
  input.addEventListener("input", () => onInput(input.value));
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && input.value.trim()) onSend(input.value);
    if (event.key === "Escape" && !event.isComposing) onCancel(input);
  });
  return input;
}

/* 今入力している欄と、カーソルの位置 */
export function focusedInput() {
  const { activeElement: input } = document;
  return input?.dataset.input ? { name: input.dataset.input, at: input.selectionStart } : undefined;
}

export function focusInput(position) {
  const input = position && [...page.querySelectorAll("[data-input]")].find((candidate) => candidate.dataset.input === position.name);
  if (!input) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(position.at, position.at);
}
