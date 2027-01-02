/* 画面の中の、コメントや質問を付けられる1つ分の文 */
export const BLOCKS = "p,h1,h2,td,summary,.call,.step,.type,text";

/* 用語とコードの印、空白を除いた文。付けた文と比べる */
export const normalized = (text) => text.replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, "$1").replace(/[\s`]/g, "");

export const keyOf = (element) => element?.closest("[data-key]")?.dataset.key ?? "";

export const elementOf = (node) => (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node);

/* 断片の行の、番号を除いた文 */
export const stepTitle = (step) => step.querySelector("span:not(.number)");

/* 番号や型のコードを除いた、その場所の文 */
export function textOf(block) {
  if (block.matches(".step")) return stepTitle(block).textContent;
  return (block.matches(".type") ? block.querySelector("b") : block).textContent;
}
