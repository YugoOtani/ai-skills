/* 選んでいる文を拡張に知らせる。右クリックのメニューには、選んでいる文が渡らないため */
import { tellExtension } from "./extensionHost.js";
import { BLOCKS, elementOf, keyOf } from "./textBlocks.js";

const LEFT_BUTTON = 0;

/* 右クリックした場所と、そのときの文。右クリックで選択が外れた知らせは、あとから届くことがある */
let clicked = null;

export const clickedElement = () => clicked?.element;

export function watchSelection() {
  document.addEventListener("selectionchange", tellSelection);
  document.addEventListener("contextmenu", ({ target }) => tellClicked(target));
  document.addEventListener("mousedown", ({ button }) => {
    if (button === LEFT_BUTTON) clicked = null;
  });
}

function tellSelection() {
  const selection = getSelection();
  const text = selection.toString();
  tellExtension({ target: text ? targetAt(elementOf(selection.anchorNode), text) : (clicked?.target ?? null) });
}

function tellClicked(element) {
  if (getSelection().toString()) return;
  clicked = { element, target: targetAt(element, element.closest(BLOCKS)?.textContent ?? "") };
  tellExtension({ target: clicked.target });
}

/* 空の文なら、場所がないとみなす */
const targetAt = (element, text) => (text.trim() ? { key: keyOf(element), text } : null);
