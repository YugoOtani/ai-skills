/** 箱と矢印の図のSVG。段と列で置き場所が決まる。リポジトリの解説で使う */
import { TextPath } from "../domain/editing/textPath";
import { editable, escapeHtml } from "./textWriter";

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

interface Point {
  x: number;
  y: number;
}

const BOX_WIDTH = 146;
const BOX_HEIGHT = 50;
const FIELD_LINE = 19;
/** 中身を除いた、項目のある箱の高さ */
const FIELDS_BASE = 40;
const CELL = { width: 262, height: 118 };
const PADDING = 22;
const FIRST_ROW = 48;
const FRAME_GAP = 14;
const PAIR_SHIFT = 11;
/** 文は矢印より幅があるので、線より大きくずらす */
const LABEL_SHIFT = 3.2;
const PERSON_SIZE = { width: 70, height: 86 };
const NEARLY_ZERO = 1e-9;
const TIP = '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path class="edge" d="M0 0L10 5L0 10"/></marker></defs>';

/** pathOf は、矢印の文までの道順 */
export function boxesSvg(boxes: Box[], edges: Edge[], pathOf: (index: number) => TextPath): string {
  // 図に出す箱の置き場所と、図全体の大きさを決める
  const placed = new Map(boxes.map((box) => [box.name, place(box)]));
  const all = [...placed.values()];
  const { width, height } = sizeOf(all);

  // 箱どうしの関係を、矢印と矢印の文で表す
  const lines = edges.map((edge, index) => edgeSvg(placed.get(edge[0])!, placed.get(edge[1])!, edge[2], isPaired(edge, edges), pathOf(index))).join("");

  // 境界の枠、矢印、箱を、1つの図に重ねる
  return `<svg class="boxes" viewBox="0 0 ${width} ${height}" style="max-width:${width}px">${TIP}${frameSvg(all)}${lines}${all.map(boxSvg).join("")}</svg>`;
}

// ---- 置き場所 ----
function place(box: Box): Placed {
  // 箱の置き場所を、解説で決められた段と列に合わせる
  const x = PADDING + BOX_WIDTH / 2 + (box.column - 1) * CELL.width;
  const y = PADDING + FIRST_ROW + (box.row - 1) * CELL.height;

  // 箱の大きさを、人の絵か、項目の数に合わせる
  if (box.kind === "人") return { ...box, x, y, ...PERSON_SIZE };
  return { ...box, x, y, width: BOX_WIDTH, height: box.fields ? FIELDS_BASE + box.fields.length * FIELD_LINE : BOX_HEIGHT };
}

const sizeOf = (all: Placed[]): { width: number; height: number } => ({
  width: Math.max(...all.map((box) => box.x + BOX_WIDTH / 2)) + PADDING,
  height: Math.max(...all.map((box) => box.y + box.height / 2)) + PADDING,
});

// ---- 矢印 ----
/** 行きと帰りの2本があるか */
const isPaired = ([from, to]: Edge, edges: Edge[]): boolean => edges.some((edge) => edge[0] === to && edge[1] === from);

/** 行きと帰りの2本があるときは、重ならないように横へずらす */
function edgeSvg(from: Placed, to: Placed, label: string, paired: boolean, path: TextPath): string {
  // 矢印の両端を箱のふちに合わせ、逆向きの矢印もあるときは、2本が重ならないように横へずらす
  const [start, end] = [edgePoint(from, to), edgePoint(to, from)];
  const shift = paired ? sideShift(start, end) : { x: 0, y: 0 };

  // 矢印の線に、矢印の文があれば添える
  const line = `<line class="edge" marker-end="url(#tip)" x1="${start.x + shift.x}" y1="${start.y + shift.y}" x2="${end.x + shift.x}" y2="${end.y + shift.y}"/>`;
  return `${line}${label ? edgeLabelSvg(start, end, shift, label, path) : ""}`;
}

/** 中心どうしを結ぶ線が、箱のふちと交わる点 */
function edgePoint(from: Placed, to: Placed): Point {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const scale = Math.min(from.width / 2 / Math.abs(dx || NEARLY_ZERO), from.height / 2 / Math.abs(dy || NEARLY_ZERO));
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** 線と直角の向きへのずれ */
function sideShift(start: Point, end: Point): Point {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  return { x: (-(end.y - start.y) / length) * PAIR_SHIFT, y: ((end.x - start.x) / length) * PAIR_SHIFT };
}

function edgeLabelSvg(start: Point, end: Point, shift: Point, label: string, path: TextPath): string {
  // 矢印の文を矢印の中ほどに置き、水平な矢印では線に重ならないように上へずらす
  const isLevel = Math.abs(end.y - start.y) < 1;
  const x = (start.x + end.x) / 2 + shift.x * LABEL_SHIFT;
  const y = (start.y + end.y) / 2 + shift.y + (isLevel ? -7 : 4);
  return centered(x, y, label, "edge-label", editable(path, label));
}

const centered = (x: number, y: number, text: string, className = "", attributes = ""): string => `<text ${attributes} class="${className}" x="${x}" y="${y}" text-anchor="middle">${escapeHtml(text)}</text>`;

// ---- 箱 ----
/** 境界の枠 */
function frameSvg(all: Placed[]): string {
  // 境界の中に入る箱がなければ、境界の枠を出さない
  const inside = all.filter((box) => box.inside);
  if (!inside.length) return "";

  // 境界の枠を、境界の中に入るすべての箱が収まる大きさにする
  const [xs, ys] = [inside.map((box) => box.x), inside.map((box) => box.y)];
  const x = Math.min(...xs) - BOX_WIDTH / 2 - FRAME_GAP;
  const y = Math.min(...ys) - BOX_HEIGHT / 2 - FRAME_GAP;
  const right = Math.max(...xs) + BOX_WIDTH / 2 + FRAME_GAP;
  const bottom = Math.max(...ys) + BOX_HEIGHT / 2 + FRAME_GAP;
  return `<rect class="limit" rx="9" x="${x}" y="${y}" width="${right - x}" height="${bottom - y}"/>`;
}

function boxSvg(box: Placed): string {
  // 人は、箱でなく人の絵で表す
  if (box.kind === "人") return personSvg(box);

  // 箱に、名前と、項目があれば項目を出す
  const body = `${outlineSvg(box)}${box.fields ? fieldsSvg(box, box.fields) : centered(box.x, box.y + 5, box.name, "bold")}`;

  // ソースファイルに説明がある箱は、押すとその説明へ移れるようにする
  return box.linked ? `<g class="linked" tabindex="0" role="link" data-module="${escapeHtml(box.name)}">${body}</g>` : body;
}

const personSvg = ({ x, y, name }: Placed): string =>
  `<g class="edge"><circle cx="${x}" cy="${y - 22}" r="8"/><path d="M${x} ${y - 14}v18M${x - 13} ${y - 7}h26M${x - 10} ${y + 17}l10 -13l10 13"/></g>${centered(x, y + 35, name)}`;

function outlineSvg({ x, y, width, height, kind }: Placed): string {
  const radius = kind === "状態" ? height / 2 : 6;
  return `<rect class="shape ${kind === "外部" ? "outside" : ""}" x="${x - width / 2}" y="${y - height / 2}" width="${width}" height="${height}" rx="${radius}"/>`;
}

/** 区切りの線の上に名前、下に項目を並べる */
function fieldsSvg({ x, y, width, height, name }: Placed, fields: string[]): string {
  const [left, top] = [x - width / 2, y - height / 2];
  const rule = `<path class="shape" d="M${left} ${top + 30}h${width}"/>`;
  const rows = fields.map((field, index) => `<text class="mono" x="${left + 12}" y="${top + 47 + index * FIELD_LINE}">${escapeHtml(field)}</text>`).join("");
  return `${rule}${centered(x, top + 20, name, "bold")}${rows}`;
}
