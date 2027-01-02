/* 枠と印を、付けた文のそばに置く */
import { currentWriting, writingBox } from "./commentWriting.js";
import { hasReply, noteBox, talkBox } from "./noteBoxes.js";
import { addMark } from "./noteMarks.js";
import { page } from "./shownPage.js";
import { BLOCKS, keyOf, normalized } from "./textBlocks.js";

/* closedReplies は本人が閉じた返事、openedNotes は開いていた枠 */
export function placeNotes(notes, comments, closedReplies, openedNotes) {
  const placed = withBlocks(noteItems(notes, comments));
  placed.forEach(({ box, kind }) => (box.hidden = !isOpen(box, kind, closedReplies, openedNotes)));
  placed.filter(({ block }) => block).forEach(({ box, block, kind }) => attach(box, block, kind));
  const lost = placed.filter(({ block, lostText }) => !block && lostText);
  lost.reverse().forEach(({ box, lostText }) => putOnTop(box, lostText));
}

/* lostText は、付けた文がなくなったときに出す文。残した質問は出さない */
function noteItems(notes, comments) {
  const writing = currentWriting();
  return [
    ...notes.map(({ key, note }) => ({ box: noteBox(note), kind: "kept", key, text: note.文 })),
    ...comments.map((comment) => ({ box: talkBox(comment), kind: hasReply(comment) ? "replied" : "asked", key: comment.場所.キー ?? "", text: comment.場所.文, lostText: comment.場所.文 })),
    ...(writing ? [{ box: writingBox(writing), kind: "writing", key: writing.key, text: writing.text, lostText: writing.text }] : []),
  ];
}

/* 印を足すと文の中身が変わるので、先に全部の置き場所を決める */
function withBlocks(items) {
  const blocks = [...page.querySelectorAll(BLOCKS)].map((block) => ({ block, text: normalized(block.textContent), key: keyOf(block) }));
  return items.map((item) => ({ ...item, block: findBlock(blocks, item.key, normalized(item.text)) }));
}

/* 番号がずれても、文がそっくり同じなら付いていく */
function findBlock(blocks, key, text) {
  if (!text) return undefined;
  const inKey = blocks.find((candidate) => candidate.key === key && candidate.text.includes(text));
  return (inKey ?? blocks.find((candidate) => candidate.text === text))?.block;
}

const isOpen = (box, kind, closedReplies, openedNotes) =>
  openedNotes.has(box.dataset.box) || kind === "writing" || (kind === "replied" && !closedReplies.has(box.dataset.reply));

function attach(box, block, kind) {
  const label = block.matches(".call") ? block.querySelector(".label") : block;
  const isDrawn = label instanceof SVGElement;
  if (kind !== "writing") addMark(label, box, kind);
  const around = isDrawn ? label.closest(".canvas,.still") : (block.closest("button") ?? block);
  if (around.tagName === "TD") around.append(box);
  else endOfNotes(around).after(box);
}

/* 同じ文に2つ以上あれば、付けた順に並べる */
export function endOfNotes(element) {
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
