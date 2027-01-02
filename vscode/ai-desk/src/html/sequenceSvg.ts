/** シーケンス図のSVG。矢印を押すと data-place の番号が届く。VS Codeには触らない */
import { TextPath } from "../domain/editing/textPath";
import { editable, escapeHtml, TextWriter } from "./textWriter";

export interface Arrow {
  から: string;
  へ: string;
  すること: string;
  /** 計画で変わる呼び出しなら、断片の番号が入る */
  関係する手順?: number[];
}

/** 矢印の文までの道順 */
type PathOf = (arrow: any, index: number) => TextPath;

export interface Sequence {
  登場: string[];
  手順: Arrow[];
}

interface Size {
  gap: number;
  edge: number;
  actor: number;
}

/** 登場するものの横の位置と、図の大きさ */
interface Layout {
  size: Size;
  xs: Map<string, number>;
  width: number;
  height: number;
}

/** 登場するもの1つが、処理の途中である間 */
interface Run {
  name: string;
  start: number;
  end: number;
  depth: number;
}

/** 矢印の両端の、処理の入れ子の深さ */
interface Level {
  from: number;
  to: number;
}

const TOP_MARGIN = 30;
const BOTTOM_TRIM = 10;
const ROW = 46;
const ROW_UP = 28;
const LABEL_UP = 9;
const LOOP = 30;
const BAR = 10;
const WIDE_CHAR = 13.5;
const NARROW_CHAR = 7.6;
const LAST_ASCII = 255;
const MANY_ACTORS = 4;
const ROOMY: Size = { gap: 200, edge: 90, actor: 156 };
const TIGHT: Size = { gap: 150, edge: 76, actor: 136 };
const LABEL_GAP = 8;
const LABEL_END = 12;
const MAX_ZOOM = 1.15;
/** これより縮めると字が読めないので、横にスクロールさせる */
const MIN_ZOOM = 0.85;
const HEAD_HEIGHT = 34;
const ARROW_HEAD = '<defs><marker id="head" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>';

/** 図の上に出す、どういう場面かの説明 */
export const sceneText = (text: string): string => `<p class="scene">${escapeHtml(text)}</p>`;

export function sequenceSvg(scene: Sequence, now: number | undefined, writer: TextWriter, pathOf: PathOf): string {
  // 登場するものと矢印の置き場所、登場するものが処理中である期間を決める
  const layout = layoutOf(scene);
  const { runs, levels } = busyRunsOf(scene.手順);

  // 矢印を、選んでいる矢印がわかるように描く
  const arrows = scene.手順.map((arrow, index) => arrowSvg(arrow, index, levels[index], index === now, layout, writer, pathOf(arrow, index))).join("");

  // 登場するものの名前を、図の本体とは別の見出しにする
  const actors = framedSvg(layout.width, HEAD_HEIGHT, actorsSvg(layout));
  const calls = framedSvg(layout.width, layout.height, `${ARROW_HEAD}${bandSvg(now, layout)}${livesSvg(layout)}${barsSvg(runs, layout)}${arrows}`);
  return `<div class="actors">${actors}</div>${calls}`;
}

const framedSvg = (width: number, height: number, body: string): string =>
  `<svg viewBox="0 0 ${width} ${height}" style="min-width:${width * MIN_ZOOM}px;max-width:${width * MAX_ZOOM}px">${body}</svg>`;

// ---- 置き場所 ----
function layoutOf(scene: Sequence): Layout {
  // 登場するものが多い図では、登場するものの間隔を詰める
  const size = scene.登場.length > MANY_ACTORS ? TIGHT : ROOMY;

  // 登場するものの横の位置と、図全体の大きさを決める
  const xs = new Map(scene.登場.map((name, index) => [name, size.edge + size.gap * index]));
  return { size, xs, width: widthOf(scene, size, xs), height: rowY(scene.手順.length) - BOTTOM_TRIM };
}

const rowY = (index: number): number => ROW * index + TOP_MARGIN;

function widthOf(scene: Sequence, { gap, edge }: Size, xs: Map<string, number>): number {
  // 矢印ごとに、矢印の文の右端がどこまで届くかを見積もる
  const labelEnds = scene.手順.map((arrow) => {
    const left = Math.min(xs.get(arrow.から)!, xs.get(arrow.へ)!);
    return left + (arrow.から === arrow.へ ? LOOP + BAR * 2 : BAR) + LABEL_GAP + widthOfText(arrow.すること) + LABEL_END;
  });

  // 登場するものと矢印の文が、すべて収まる幅にする
  return Math.max(gap * (scene.登場.length - 1) + edge * 2, ...labelEnds);
}

const widthOfText = (text: string): number => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > LAST_ASCII ? WIDE_CHAR : NARROW_CHAR), 0);

/** 呼び出しの順から、だれが処理の途中かを求める。から に戻るまで、呼ばれた側を外していく。自分の中の呼び出しは、その場で終わるとみなす */
function busyRunsOf(arrows: Arrow[]): { runs: Run[]; levels: Level[] } {
  // 最初に呼び出すものを、図の始めから処理中とする
  const stack = [{ name: arrows[0]?.から ?? "", start: 0, depth: 0 }];
  const runs: Run[] = [];
  const finishLast = (end: number) => runs.push({ ...stack.pop()!, end });
  const isCaller = (name: string) => !stack.at(-1)!.depth && stack.at(-1)!.name === name;

  // 呼び出しが進むのに合わせて、呼び出す側に戻るまでに終わった処理を、処理中から外す
  const levels = arrows.map((arrow, index) => {
    while (stack.length > 1 && !isCaller(arrow.から)) finishLast(index - 1);

    // 呼び出しの両端の入れ子の深さを決め、呼ばれた側を処理中にする
    const from = stack.at(-1)!.depth;
    const to = stack.filter((item) => item.name === arrow.へ).length;
    stack.push({ name: arrow.へ, start: index, depth: to });
    return { from, to };
  });

  // 図の最後の矢印でもまだ処理中のものは、最後の矢印で処理を終えるとみなす
  while (stack.length) finishLast(arrows.length - 1);
  return { runs, levels };
}

// ---- 図の部品 ----
const actorsSvg = ({ xs, size }: Layout): string =>
  [...xs].map(([name, x]) => `<rect class="actor" x="${x - size.actor / 2}" y="2" width="${size.actor}" height="30" rx="5"/><text x="${x}" y="22" text-anchor="middle">${escapeHtml(name)}</text>`).join("");

/** 選んでいる矢印の帯 */
const bandSvg = (now: number | undefined, { width }: Layout): string => (now === undefined ? "" : `<rect class="band" x="0" y="${rowY(now) - ROW_UP}" width="${width}" height="${ROW}" rx="5"/>`);

const livesSvg = ({ xs, height }: Layout): string => [...xs.values()].map((x) => `<line class="life" x1="${x}" x2="${x}" y1="0" y2="${height}"/>`).join("");

function barsSvg(runs: Run[], { xs }: Layout): string {
  const outerFirst = runs.filter((run) => xs.has(run.name)).sort((a, b) => a.depth - b.depth);
  return outerFirst.map((run) => barSvg(run, xs.get(run.name)!)).join("");
}

function barSvg({ start, end, depth }: Run, center: number): string {
  const x = center + (depth * BAR) / 2 - BAR / 2;
  return `<rect class="busy" x="${x}" y="${rowY(start) - (start ? 2 : 4)}" width="${BAR}" height="${rowY(end) - rowY(start) + 16}"/>`;
}

// ---- 矢印 ----
function arrowSvg(arrow: Arrow, index: number, level: Level, isNow: boolean, { xs, width }: Layout, writer: TextWriter, textPath: TextPath): string {
  // 矢印の線と文の置き場所を決める
  const y = rowY(index);
  const { line, labelX, labelY } = arrowShape(xs.get(arrow.から)!, xs.get(arrow.へ)!, y, level);

  // 矢印の文を出し、前に見たときから変わった文には印を付ける
  const mark = writer.isChanged(arrow.すること) ? changedMarkSvg(labelX, labelY) : "";
  const label = `<text class="label" x="${labelX}" y="${labelY}">${escapeHtml(arrow.すること)}</text>`;

  // 矢印の行のどこを押しても、その矢印を選べるようにする
  const hitArea = `<rect class="hit" x="0" y="${y - ROW_UP}" width="${width}" height="${ROW}"/>`;
  return `<g class="${arrowClass(arrow, isNow)}" ${editable(textPath, arrow.すること)} ${arrowAttributes(arrow, index)}><path class="arrow" d="${line}" marker-end="url(#head)"/>${mark}${label}${hitArea}</g>`;
}

interface ArrowShape {
  line: string;
  labelX: number;
  labelY: number;
}

/** 自分の中の呼び出しは、右へ出て戻る線にする */
function arrowShape(from: number, to: number, y: number, level: Level): ArrowShape {
  // 矢印の両端を、処理中を表す棒のふちに合わせる
  const isSelf = from === to;
  const isRight = to > from;
  const start = from + (level.from * BAR) / 2 + ((isSelf || isRight ? 1 : -1) * BAR) / 2;
  const end = to + (level.to * BAR) / 2 + ((isSelf || !isRight ? 1 : -1) * BAR) / 2;

  // 自分の中の呼び出しは右へ出て戻る線にし、ほかへの呼び出しは相手に届くまっすぐな線にする
  if (isSelf) return { line: `M${start} ${y - 8}H${end + LOOP}V${y + 6}H${end + 2}`, labelX: end + LOOP + LABEL_GAP, labelY: y + 4 };
  return { line: `M${start} ${y}H${end + (isRight ? -2 : 2)}`, labelX: Math.min(start, end) + LABEL_GAP, labelY: y - LABEL_UP };
}

const changedMarkSvg = (labelX: number, labelY: number): string => `<line class="changed-line" x1="${labelX - 4}" x2="${labelX - 4}" y1="${labelY - 12}" y2="${labelY + 3}"/>`;

const arrowClass = (arrow: Arrow, isNow: boolean): string => ["call", arrow.関係する手順?.length ? "touched" : "", isNow ? "now" : ""].filter(Boolean).join(" ");

const arrowAttributes = (arrow: Arrow, index: number): string =>
  `data-place="${index}" data-key="${escapeHtml(`${arrow.から}→${arrow.へ}`)}" tabindex="0" role="button" aria-label="${escapeHtml(`${arrow.へ} ${arrow.すること}`)}"`;
