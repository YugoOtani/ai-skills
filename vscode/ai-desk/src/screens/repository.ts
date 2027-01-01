/** リポジトリの解説の6ページ */
import { Box, boxesSvg } from "./boxes";
import { sequenceSvg } from "./sequence";
import { escape, Writer } from "./text";

const LEVELS = ["高", "中", "低"];
export const SOURCE_PAGE = "ソースファイル";

type PageRenderer = (onboarding: any, writer: Writer) => string;

/** ページの名前は、onboarding のJSONの項目名と同じ */
export const PAGES: Record<string, PageRenderer> = {
  何をする道具か: toolHtml,
  前提知識: ({ 前提知識 }, writer) => 前提知識.map((item: any) => `<section>${writer.block(item.問い, "sub")}${writer.block(item.答え, "main")}</section>`).join(""),
  用語集: ({ 用語集 }, writer) => groupsHtml(Object.entries(用語集), ([name, meaning]) => [`<b>${codeText(name)}</b>`, `<p class="${writer.changedClass(meaning)}">${codeText(meaning)}</p>`]),
  アプリ以外のファイル: (onboarding, writer) =>
    groupsHtml(onboarding.アプリ以外のファイル.map((group: any) => [group.役割, [...group.ファイル].sort(byLevel)]), (file: any) => [fileName(file), writer.block(file.説明)]),
  UML: umlHtml,
  [SOURCE_PAGE]: ({ ソースファイル: source }, writer) => `${source.場所 ? `<h2>${escape(source.場所)}</h2>` : ""}<ul class="tree">${source.ツリー.map((node: any) => treeHtml(node, writer)).join("")}</ul>`,
};

const codeText = (text: string): string => escape(text).replace(/`([^`]+)`/g, "<code>$1</code>");
const byLevel = (a: any, b: any): number => LEVELS.indexOf(a.重要度) - LEVELS.indexOf(b.重要度);
const fileName = (file: any): string => `<span class="file-name mono level-${LEVELS.indexOf(file.重要度)}" title="重要度: ${escape(file.重要度)}">${escape(file.名前)}</span>`;

function toolHtml({ 何をする道具か: tool }: any): string {
  const boxOf = (item: any, inside: boolean): Box => ({ name: item.名前, kind: item.種類, row: item.段, column: item.列, inside });
  const boxes = [...tool.人と外部.map((item: any) => boxOf(item, false)), ...tool.部品.map((item: any) => boxOf(item, true))];
  return `<h1>${escape(tool.一言)}</h1>${boxesSvg(boxes, tool.矢印)}`;
}

function umlHtml(onboarding: any, writer: Writer): string {
  const modules = new Set(onboarding.ソースファイル.ツリー.map((node: any) => node.名前));
  return onboarding.UML.map((figure: any) => {
    const title = [figure.種類, figure.場面 ?? figure.対象].filter(Boolean).join(": ");
    return `<h2>${escape(title)}</h2>${figureHtml(figure, modules, writer)}`;
  }).join("");
}

function figureHtml(figure: any, modules: Set<unknown>, writer: Writer): string {
  if (figure.種類 === "シーケンス図") {
    const 手順 = figure.手順.map(([から, へ, すること]: string[]) => ({ から, へ, すること }));
    return `<div class="still">${sequenceSvg({ 登場: figure.登場, 手順 }, undefined, writer)}</div>`;
  }
  const kind = figure.種類 === "状態遷移図" ? "状態" : undefined;
  return boxesSvg(figure.箱.map(([name, row, column, fields]: any[]) => ({ name, row, column, fields, kind, linked: modules.has(name) })), figure.矢印);
}

function groupsHtml(groups: [string, any[]][], cellsOf: (row: any) => [string, string]): string {
  const rowHtml = (row: any) => `<tr>${cellsOf(row).map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
  return groups.filter(([, rows]) => rows.length).map(([title, rows]) => `<h2>${escape(title)}</h2><table>${rows.map(rowHtml).join("")}</table>`).join("");
}

function treeHtml(node: any, writer: Writer): string {
  const row = `<span class="node">${fileName(node)}${writer.block(node.説明)}</span>`;
  if (!node.中身) return `<li class="leaf">${row}</li>`;
  return `<li><details data-node="${escape(node.名前)}"><summary>${row}</summary><ul>${node.中身.map((child: any) => treeHtml(child, writer)).join("")}</ul></details></li>`;
}
