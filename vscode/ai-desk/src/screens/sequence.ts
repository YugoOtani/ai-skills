/** シーケンス図のSVG。矢印を押すと data-place の番号が届く */
import { TextPath } from "../textPath";
import { editable, escape, Writer } from "./text";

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

interface Run {
  name: string;
  start: number;
  end: number;
  depth: number;
}

interface Level {
  from: number;
  to: number;
}

const TOP_MARGIN = 30;
const ROW = 46;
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
const MAX_ZOOM = 1.15;
/** これより縮めると字が読めないので、横にスクロールさせる */
const MIN_ZOOM = 0.85;
const HEAD_HEIGHT = 34;

const rowY = (index: number): number => ROW * index + TOP_MARGIN;
const widthOfText = (text: string): number => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > LAST_ASCII ? WIDE_CHAR : NARROW_CHAR), 0);

/** 図の上に出す、どういう場面かの説明 */
export const sceneText = (text: string): string => `<p class="scene">${escape(text)}</p>`;

export function sequenceSvg(scene: Sequence, now: number | undefined, writer: Writer, pathOf: PathOf): string {
  const size = scene.登場.length > MANY_ACTORS ? TIGHT : ROOMY;
  const xs = new Map(scene.登場.map((name, index) => [name, size.edge + size.gap * index]));
  const width = widthOf(scene, size, xs);
  const height = rowY(scene.手順.length) - 10;
  const { runs, levels } = runsOf(scene.手順);
  const band = now === undefined ? "" : `<rect class="band" x="0" y="${rowY(now) - 28}" width="${width}" height="${ROW}" rx="5"/>`;
  const lives = [...xs.values()].map((x) => `<line class="life" x1="${x}" x2="${x}" y1="0" y2="${height}"/>`).join("");
  const arrows = scene.手順.map((arrow, index) => arrowSvg(arrow, index, xs, width, levels[index], index === now, writer, pathOf(arrow, index))).join("");
  const frame = (h: number) => `viewBox="0 0 ${width} ${h}" style="min-width:${width * MIN_ZOOM}px;max-width:${width * MAX_ZOOM}px"`;
  return `<div class="actors"><svg ${frame(HEAD_HEIGHT)}>${actorsSvg(xs, size)}</svg></div><svg ${frame(height)}>${ARROW_HEAD}${band}${lives}${barsSvg(runs, xs)}${arrows}</svg>`;
}

const ARROW_HEAD = '<defs><marker id="head" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>';

const actorsSvg = (xs: Map<string, number>, size: Size): string =>
  [...xs].map(([name, x]) => `<rect class="actor" x="${x - size.actor / 2}" y="2" width="${size.actor}" height="30" rx="5"/><text x="${x}" y="22" text-anchor="middle">${escape(name)}</text>`).join("");

function barsSvg(runs: Run[], xs: Map<string, number>): string {
  const outerFirst = runs.filter((run) => xs.has(run.name)).sort((a, b) => a.depth - b.depth);
  return outerFirst.map((run) => {
    const x = xs.get(run.name)! + (run.depth * BAR) / 2 - BAR / 2;
    return `<rect class="busy" x="${x}" y="${rowY(run.start) - (run.start ? 2 : 4)}" width="${BAR}" height="${rowY(run.end) - rowY(run.start) + 16}"/>`;
  }).join("");
}

function arrowSvg(arrow: Arrow, index: number, xs: Map<string, number>, width: number, level: Level, isNow: boolean, writer: Writer, textPath: TextPath): string {
  const y = rowY(index);
  const [from, to] = [xs.get(arrow.から)!, xs.get(arrow.へ)!];
  const isSelf = from === to;
  const isRight = to > from;
  const start = from + (level.from * BAR) / 2 + ((isSelf || isRight ? 1 : -1) * BAR) / 2;
  const end = to + (level.to * BAR) / 2 + ((isSelf || !isRight ? 1 : -1) * BAR) / 2;
  const path = isSelf ? `M${start} ${y - 8}H${end + LOOP}V${y + 6}H${end + 2}` : `M${start} ${y}H${end + (isRight ? -2 : 2)}`;
  const x = isSelf ? end + LOOP + LABEL_GAP : Math.min(start, end) + LABEL_GAP;
  const textY = isSelf ? y + 4 : y - LABEL_UP;
  const mark = writer.isChanged(arrow.すること) ? `<line class="changed-line" x1="${x - 4}" x2="${x - 4}" y1="${textY - 12}" y2="${textY + 3}"/>` : "";
  const classes = ["call", arrow.関係する手順?.length ? "touched" : "", isNow ? "now" : ""].filter(Boolean).join(" ");
  return `<g class="${classes}" ${editable(textPath, arrow.すること)} data-place="${index}" data-key="${escape(`${arrow.から}→${arrow.へ}`)}" tabindex="0" role="button" aria-label="${escape(`${arrow.へ} ${arrow.すること}`)}"><path class="arrow" d="${path}" marker-end="url(#head)"/>${mark}<text class="label" x="${x}" y="${textY}">${escape(arrow.すること)}</text><rect class="hit" x="0" y="${y - 28}" width="${width}" height="${ROW}"/></g>`;
}

function widthOf(scene: Sequence, { gap, edge }: Size, xs: Map<string, number>): number {
  const ends = scene.手順.map((arrow) => {
    const left = Math.min(xs.get(arrow.から)!, xs.get(arrow.へ)!);
    return left + (arrow.から === arrow.へ ? LOOP + BAR * 2 : BAR) + LABEL_GAP + widthOfText(arrow.すること) + 12;
  });
  return Math.max(gap * (scene.登場.length - 1) + edge * 2, ...ends);
}

/** 呼び出しの順から、だれが処理の途中かを求める。から に戻るまで、呼ばれた側を外していく。自分の中の呼び出しは、その場で終わるとみなす */
function runsOf(arrows: Arrow[]): { runs: Run[]; levels: Level[] } {
  const stack = [{ name: arrows[0]?.から ?? "", start: 0, depth: 0 }];
  const runs: Run[] = [];
  const levels = arrows.map((arrow, index) => {
    while (stack.length > 1 && (stack.at(-1)!.depth || stack.at(-1)!.name !== arrow.から)) runs.push({ ...stack.pop()!, end: index - 1 });
    const from = stack.at(-1)!;
    const depth = stack.filter((item) => item.name === arrow.へ).length;
    stack.push({ name: arrow.へ, start: index, depth });
    return { from: from.depth, to: depth };
  });
  while (stack.length) runs.push({ ...stack.pop()!, end: arrows.length - 1 });
  return { runs, levels };
}
