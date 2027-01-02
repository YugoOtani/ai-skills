/* 新しいコメントを書く欄 */
import { iconButton } from "./boxParts.js";
import { tellExtension } from "./extensionHost.js";
import { emptyBox } from "./noteBoxes.js";
import { clickedElement } from "./selectedText.js";
import { page, redraw, shownPage } from "./shownPage.js";
import { BLOCKS, elementOf, keyOf, normalized, textOf } from "./textBlocks.js";
import { textInput } from "./textInput.js";

const WRITING = "writing";
const ASK = "直してほしいこと";

/* 画面ごとの書きかけ。画面が書き換わっても、ほかの画面へ移っても残す */
const writings = new Map();

export const currentWriting = () => writings.get(shownPage().key);

/* 選んでいる文か、右クリックした文に付ける欄を開く */
export function composeComment() {
  const target = commentedText();
  if (!target) return;
  writings.set(shownPage().key, { ...target, draft: currentWriting()?.draft ?? "" });
  redraw();
  const input = page.querySelector(`[data-input="${WRITING}"]`);
  input.scrollIntoView({ block: "nearest" });
  input.focus({ preventScroll: true });
}

/* 選んでいる文が2つの段落にまたがると、あとで探せない。そのときは、押した場所の文の全体にする */
function commentedText() {
  const selection = getSelection();
  const selected = selection.toString();
  const isSelected = selected.trim() !== "" && page.contains(selection.anchorNode);
  const element = isSelected ? elementOf(selection.anchorNode) : clickedElement();
  const block = element?.closest(BLOCKS);
  if (!block || !page.contains(block) || block.closest(".note")) return undefined;
  const isInBlock = isSelected && normalized(textOf(block)).includes(normalized(selected));
  return { key: keyOf(block), text: (isInBlock ? selected : textOf(block)).trim() };
}

export function writingBox(writing) {
  const { key } = shownPage();
  const box = emptyBox(WRITING, "talk");
  const stop = () => {
    writings.delete(key);
    box.remove();
  };
  const send = (body) => {
    stop();
    tellExtension({ add: { key: writing.key, text: writing.text }, body });
  };
  const input = textInput({ name: WRITING, label: ASK, text: writing.draft, onInput: (text) => (writing.draft = text), onSend: send, onCancel: stop });
  input.placeholder = ASK;
  box.append(input, iconButton("close", "やめる", stop));
  return box;
}
