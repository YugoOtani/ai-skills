/** 箱と矢印の図のSVG。段と列で置き場所が決まる。リポジトリの解説で使う */
import { TextPath } from "../textPath";
import { editable, escape } from "./text";

export interface Box {
  name: string;
  row: number;
  column: number;
  kind?: string;
  fields?: string[];
  /** 境界の枠で囲む */
  inside?: boolean;
  /** 押すと、ソースファイルのページへ移る */
  linked?: boolean;
}

type Edge = [from: string, to: string, label: string];

interface Placed extends Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const BOX_WIDTH = 146;
const BOX_HEIGHT = 50;
const FIELD_LINE = 19;
const CELL = { width: 262, height: 118 };
const PADDING = 22;
const FRAME_GAP = 14;
const PAIR_SHIFT = 11;
const PERSON = { width: 70, height: 86 };
const NEARLY_ZERO = 1e-9;
const TIP = '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path class="edge" d="M0 0L10 5L0 10"/></marker></defs>';

/** pathOf は、矢印の文までの道順 */
export function boxesSvg(boxes: Box[], edges: Edge[], pathOf: (index: number) => TextPath): string {
  const placed = new Map(boxes.map((box) => [box.name, place(box)]));
  const all = [...placed.values()];
  const width = Math.max(...all.map((box) => box.x + BOX_WIDTH / 2)) + PADDING;
  const height = Math.max(...all.map((box) => box.y + box.height / 2)) + PADDING;
  const isPaired = ([from, to]: Edge) => edges.some((edge) => edge[0] === to && edge[1] === from);
  const lines = edges.map((edge, index) => edgeSvg(placed.get(edge[0])!, placed.get(edge[1])!, edge[2], isPaired(edge), pathOf(index))).join("");
  return `<svg class="boxes" viewBox="0 0 ${width} ${height}" style="max-width:${width}px">${TIP}${frameSvg(all)}${lines}${all.map(boxSvg).join("")}</svg>`;
}

function place(box: Box): Placed {
  const isPerson = box.kind === "人";
  const height = isPerson ? PERSON.height : box.fields ? 40 + box.fields.length * FIELD_LINE : BOX_HEIGHT;
  const x = PADDING + BOX_WIDTH / 2 + (box.column - 1) * CELL.width;
  return { ...box, x, y: PADDING + 48 + (box.row - 1) * CELL.height, width: isPerson ? PERSON.width : BOX_WIDTH, height };
}

const centered = (x: number, y: number, text: string, className = "", attributes = ""): string => `<text ${attributes} class="${className}" x="${x}" y="${y}" text-anchor="middle">${escape(text)}</text>`;

/** 中心どうしを結ぶ線が、箱のふちと交わる点 */
function edgePoint(from: Placed, to: Placed): { x: number; y: number } {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const scale = Math.min(from.width / 2 / Math.abs(dx || NEARLY_ZERO), from.height / 2 / Math.abs(dy || NEARLY_ZERO));
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** 行きと帰りの2本があるときは、重ならないように横へずらす */
function edgeSvg(from: Placed, to: Placed, label: string, paired: boolean, path: TextPath): string {
  const [start, end] = [edgePoint(from, to), edgePoint(to, from)];
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const shift = paired ? PAIR_SHIFT : 0;
  const [sx, sy] = [(-(end.y - start.y) / length) * shift, ((end.x - start.x) / length) * shift];
  const isLevel = Math.abs(end.y - start.y) < 1;
  const text = label ? centered((start.x + end.x) / 2 + sx * 3.2, (start.y + end.y) / 2 + sy + (isLevel ? -7 : 4), label, "edge-label", editable(path, label)) : "";
  return `<line class="edge" marker-end="url(#tip)" x1="${start.x + sx}" y1="${start.y + sy}" x2="${end.x + sx}" y2="${end.y + sy}"/>${text}`;
}

function frameSvg(all: Placed[]): string {
  const inside = all.filter((box) => box.inside);
  if (!inside.length) return "";
  const [xs, ys] = [inside.map((box) => box.x), inside.map((box) => box.y)];
  const x = Math.min(...xs) - BOX_WIDTH / 2 - FRAME_GAP;
  const y = Math.min(...ys) - BOX_HEIGHT / 2 - FRAME_GAP;
  const right = Math.max(...xs) + BOX_WIDTH / 2 + FRAME_GAP;
  const bottom = Math.max(...ys) + BOX_HEIGHT / 2 + FRAME_GAP;
  return `<rect class="limit" rx="9" x="${x}" y="${y}" width="${right - x}" height="${bottom - y}"/>`;
}

function boxSvg(box: Placed): string {
  if (box.kind === "人") return personSvg(box);
  const [left, top] = [box.x - box.width / 2, box.y - box.height / 2];
  const radius = box.kind === "状態" ? box.height / 2 : 6;
  const rule = box.fields ? `<path class="shape" d="M${left} ${top + 30}h${box.width}"/>` : "";
  const fields = (box.fields ?? []).map((field, index) => `<text class="mono" x="${left + 12}" y="${top + 47 + index * FIELD_LINE}">${escape(field)}</text>`).join("");
  const body = `<rect class="shape ${box.kind === "外部" ? "outside" : ""}" x="${left}" y="${top}" width="${box.width}" height="${box.height}" rx="${radius}"/>${rule}${centered(box.x, box.fields ? top + 20 : box.y + 5, box.name, "bold")}${fields}`;
  return box.linked ? `<g class="linked" tabindex="0" role="link" data-module="${escape(box.name)}">${body}</g>` : body;
}

const personSvg = ({ x, y, name }: Placed): string =>
  `<g class="edge"><circle cx="${x}" cy="${y - 22}" r="8"/><path d="M${x} ${y - 14}v18M${x - 13} ${y - 7}h26M${x - 10} ${y + 17}l10 -13l10 13"/></g>${centered(x, y + 35, name)}`;
