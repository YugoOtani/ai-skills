/* 今出している画面のデータ */
export const page = document.getElementById("page");

let shown = {};
let draw = () => {};

export const shownPage = () => shown;
export const replaceShownPage = (next) => (shown = next);

/* 描き直し方を決める。入力欄の側から、画面の描き方を知らずに描き直せるように */
export const onRedraw = (drawPage) => (draw = drawPage);

/* 書きかけが変わったときに、同じ画面を描き直す */
export const redraw = () => draw({ ...shown, node: undefined, comment: undefined });
