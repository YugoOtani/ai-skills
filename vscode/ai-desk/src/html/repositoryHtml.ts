/** リポジトリの解説の6ページ */
import { itemAt, TextPath } from "../domain/editing/textPath";
import { Box, boxesSvg } from "./boxesSvg";
import { knowledgeHtml } from "./documentHtml";
import { sequenceSvg } from "./sequenceSvg";
import { editable, escapeHtml, TextWriter } from "./textWriter";

const LEVELS = ["高", "中", "低"];
export const SOURCE_PAGE = "ソースファイル";

type PageRenderer = (onboarding: any, writer: TextWriter) => string;

/** ページの名前は、onboarding のJSONの項目名と同じ */
export const REPOSITORY_PAGES: Record<string, PageRenderer> = {
  何をする道具か: toolHtml,
  前提知識: ({ 前提知識 }, writer) => knowledgeHtml(前提知識, writer),
  用語集: glossaryHtml,
  アプリ以外のファイル: otherFilesHtml,
  UML: umlHtml,
  [SOURCE_PAGE]: sourceHtml,
};

function toolHtml({ 何をする道具か: tool }: any): string {
  const boxOf = (item: any, inside: boolean): Box => ({ name: item.名前, kind: item.種類, row: item.段, column: item.列, inside });
  const boxes = [...tool.人と外部.map((item: any) => boxOf(item, false)), ...tool.部品.map((item: any) => boxOf(item, true))];
  return `<h1 ${editable(["何をする道具か", "一言"], tool.一言)}>${escapeHtml(tool.一言)}</h1>${boxesSvg(boxes, tool.矢印, (index) => ["何をする道具か", "矢印", itemAt(index, undefined), 2])}`;
}

function glossaryHtml({ 用語集 }: any, writer: TextWriter): string {
  const cellsOf = (row: [string, string], index: number, group: string): [string, string] => {
    const [name, meaning] = row;
    return [`<b>${codeText(name)}</b>`, `<p class="${writer.changedClass(meaning)}" ${editable(["用語集", group, itemAt(index, row, 0), 1], meaning)}>${codeText(meaning)}</p>`];
  };
  return groupsHtml(Object.entries(用語集), cellsOf);
}

function otherFilesHtml({ アプリ以外のファイル: roles }: any, writer: TextWriter): string {
  const cellsOf = (file: any, index: number, role: string): [string, string] => {
    const path = ["アプリ以外のファイル", { index, by: "役割", value: role }, "ファイル", itemAt(index, file, "名前"), "説明"];
    return [fileName(file), writer.block(file.説明, "", path)];
  };
  return groupsHtml(roles.map((group: any) => [group.役割, [...group.ファイル].sort(byLevel)]), cellsOf);
}

function umlHtml(onboarding: any, writer: TextWriter): string {
  const modules = new Set(onboarding.ソースファイル.ツリー.map((node: any) => node.名前));
  return onboarding.UML.map((figure: any, index: number) => `<h2>${escapeHtml(figureTitle(figure))}</h2>${figureHtml(figure, index, modules, writer)}`).join("");
}

const figureTitle = (figure: any): string => [figure.種類, figure.場面 ?? figure.対象].filter(Boolean).join(": ");

function figureHtml(figure: any, index: number, modules: Set<unknown>, writer: TextWriter): string {
  const path = ["UML", itemAt(index, figure, figure.場面 === undefined ? "対象" : "場面")];
  return figure.種類 === "シーケンス図" ? sequenceFigureHtml(figure, path, writer) : boxesFigureHtml(figure, path, modules);
}

function sequenceFigureHtml(figure: any, path: TextPath, writer: TextWriter): string {
  const 手順 = figure.手順.map(([から, へ, すること]: string[]) => ({ から, へ, すること }));
  return `<div class="still">${sequenceSvg({ 登場: figure.登場, 手順 }, undefined, writer, (_, index) => [...path, "手順", itemAt(index, undefined), 2])}</div>`;
}

function boxesFigureHtml(figure: any, path: TextPath, modules: Set<unknown>): string {
  const kind = figure.種類 === "状態遷移図" ? "状態" : undefined;
  const boxes = figure.箱.map(([name, row, column, fields]: any[]): Box => ({ name, row, column, fields, kind, linked: modules.has(name) }));
  return boxesSvg(boxes, figure.矢印, (index) => [...path, "矢印", itemAt(index, undefined), 2]);
}

function sourceHtml({ ソースファイル: source }: any, writer: TextWriter): string {
  const title = source.場所 ? `<h2>${escapeHtml(source.場所)}</h2>` : "";
  const nodes = source.ツリー.map((node: any, index: number) => treeHtml(node, ["ソースファイル", "ツリー", itemAt(index, node, "名前")], writer));
  return `${title}<ul class="tree">${nodes.join("")}</ul>`;
}

function treeHtml(node: any, path: TextPath, writer: TextWriter): string {
  const row = `<span class="node">${fileName(node)}${writer.block(node.説明, "", [...path, "説明"])}</span>`;
  if (!node.中身) return `<li class="leaf">${row}</li>`;
  const children = node.中身.map((child: any, index: number) => treeHtml(child, [...path, "中身", itemAt(index, child, "名前")], writer));
  return `<li><details data-node="${escapeHtml(node.名前)}"><summary>${row}</summary><ul>${children.join("")}</ul></details></li>`;
}

// ---- 共通の部品 ----
/** 見出しごとの2列の表。中身のない見出しは出さない */
function groupsHtml(groups: [string, any[]][], cellsOf: (row: any, index: number, title: string) => [string, string]): string {
  const rowHtml = (row: any, index: number, title: string) => `<tr>${cellsOf(row, index, title).map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
  const tableHtml = ([title, rows]: [string, any[]]) => `<h2>${escapeHtml(title)}</h2><table>${rows.map((row, index) => rowHtml(row, index, title)).join("")}</table>`;
  return groups.filter(([, rows]) => rows.length).map(tableHtml).join("");
}

const codeText = (text: string): string => escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
const byLevel = (a: any, b: any): number => LEVELS.indexOf(a.重要度) - LEVELS.indexOf(b.重要度);
const fileName = (file: any): string => `<span class="file-name mono level-${LEVELS.indexOf(file.重要度)}" title="重要度: ${escapeHtml(file.重要度)}">${escapeHtml(file.名前)}</span>`;
