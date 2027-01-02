/* 枠が付いている文の、吹き出しの印。押すと枠を開閉する */
import { stepTitle } from "./textBlocks.js";

const SVG = "http://www.w3.org/2000/svg";
const BUBBLE = "M2 3h12v8H7l-3 3v-3H2z";
const MARK_GAP = 8;
const MARK_WIDTH = 20;
const MARK_HALF = 8;

/* label は、文の要素か、図の中の文 */
export function addMark(label, box, kind) {
  const mark = label instanceof SVGElement ? drawnMark(label) : textMark(label);
  mark.classList.add("note-mark", kind);
  mark.setAttribute("role", "button");
  mark.setAttribute("tabindex", "0");
  mark.setAttribute("aria-label", box.querySelector("p").textContent);
  mark.setAttribute("aria-expanded", String(!box.hidden));
  mark.toggleNote = () => toggle(mark, box);
}

function toggle(mark, box) {
  box.hidden = !box.hidden;
  mark.setAttribute("aria-expanded", String(!box.hidden));
  if (!box.hidden) box.scrollIntoView({ block: "nearest" });
}

function textMark(block) {
  const mark = document.createElement("span");
  mark.innerHTML = `<svg viewBox="0 0 16 16"><path d="${BUBBLE}"/></svg>`;
  endOfText(block).append(mark);
  return mark;
}

/* 印を入れる要素。表のマスは、中の最後の段落に入れる */
function endOfText(block) {
  if (block.matches(".step")) return stepTitle(block);
  const last = block.lastElementChild;
  return block.matches("td") && last?.matches("p,div") ? last : block;
}

/* 同じ文に2つ以上あれば、右へ並べる */
function drawnMark(label) {
  const area = label.getBBox();
  const count = [...label.parentNode.querySelectorAll(".note-mark")].filter((mark) => mark.label === label).length;
  const mark = document.createElementNS(SVG, "g");
  mark.label = label;
  mark.setAttribute("transform", `translate(${area.x + area.width + MARK_GAP + count * MARK_WIDTH} ${area.y + area.height / 2 - MARK_HALF})`);
  mark.innerHTML = `<rect class="hit" width="16" height="16"/><path d="${BUBBLE}"/>`;
  label.parentNode.append(mark);
  return mark;
}
