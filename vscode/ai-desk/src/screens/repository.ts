/** リポジトリの解説の6ページ */
import { itemAt, TextPath } from "../textPath";
import { Box, boxesSvg } from "./boxes";
import { knowledgeHtml } from "./documents";
import { sequenceSvg } from "./sequence";
import { editable, escape, Writer } from "./text";

const LEVELS = ["高", "中", "低"];
export const SOURCE_PAGE = "ソースファイル";

type PageRenderer = (onboarding: any, writer: Writer) => string;

/** ページの名前は、onboarding のJSONの項目名と同じ */
export const PAGES: Record<string, PageRenderer> = {
  何をする道具か: toolHtml,
  前提知識: ({ 前提知識 }, writer) => knowledgeHtml(前提知識, writer),
  用語集: ({ 用語集 }, writer) => groupsHtml(Object.entries(用語集), (row, index, group) => {
    const [name, meaning] = row;
    const path = ["用語集", group, itemAt(index, row, 0), 1];
    return [`<b>${codeText(name)}</b>`, `<p class="${writer.changedClass(meaning)}" ${editable(path, meaning)}>${codeText(meaning)}</p>`];
  }),
  アプリ以外のファイル: (onboarding, writer) =>
    groupsHtml(onboarding.アプリ以外のファイル.map((group: any) => [group.役割, [...group.ファイル].sort(byLevel)]), (file: any, index, role) => [
      fileName(file),
      writer.block(file.説明, "", ["アプリ以外のファイル", { index, by: "役割", value: role }, "ファイル", itemAt(index, file, "名前"), "説明"]),
    ]),
  UML: umlHtml,
  [SOURCE_PAGE]: ({ ソースファイル: source }, writer) => `${source.場所 ? `<h2>${escape(source.場所)}</h2>` : ""}<ul class="tree">${source.ツリー.map((node: any, index: number) => treeHtml(node, ["ソースファイル", "ツリー", itemAt(index, node, "名前")], writer)).join("")}</ul>`,
};

const codeText = (text: string): string => escape(text).replace(/`([^`]+)`/g, "<code>$1</code>");
const byLevel = (a: any, b: any): number => LEVELS.indexOf(a.重要度) - LEVELS.indexOf(b.重要度);
const fileName = (file: any): string => `<span class="file-name mono level-${LEVELS.indexOf(file.重要度)}" title="重要度: ${escape(file.重要度)}">${escape(file.名前)}</span>`;

function toolHtml({ 何をする道具か: tool }: any): string {
  const boxOf = (item: any, inside: boolean): Box => ({ name: item.名前, kind: item.種類, row: item.段, column: item.列, inside });
  const boxes = [...tool.人と外部.map((item: any) => boxOf(item, false)), ...tool.部品.map((item: any) => boxOf(item, true))];
  return `<h1 ${editable(["何をする道具か", "一言"], tool.一言)}>${escape(tool.一言)}</h1>${boxesSvg(boxes, tool.矢印, (index) => ["何をする道具か", "矢印", itemAt(index, undefined), 2])}`;
}

function umlHtml(onboarding: any, writer: Writer): string {
  const modules = new Set(onboarding.ソースファイル.ツリー.map((node: any) => node.名前));
  return onboarding.UML.map((figure: any, index: number) => {
    const path = ["UML", itemAt(index, figure, figure.場面 === undefined ? "対象" : "場面")];
    const title = [figure.種類, figure.場面 ?? figure.対象].filter(Boolean).join(": ");
    return `<h2>${escape(title)}</h2>${figureHtml(figure, path, modules, writer)}`;
  }).join("");
}

function figureHtml(figure: any, path: TextPath, modules: Set<unknown>, writer: Writer): string {
  if (figure.種類 === "シーケンス図") {
    const 手順 = figure.手順.map(([から, へ, すること]: string[]) => ({ から, へ, すること }));
    return `<div class="still">${sequenceSvg({ 登場: figure.登場, 手順 }, undefined, writer, (_, index) => [...path, "手順", itemAt(index, undefined), 2])}</div>`;
  }
  const kind = figure.種類 === "状態遷移図" ? "状態" : undefined;
  return boxesSvg(figure.箱.map(([name, row, column, fields]: any[]) => ({ name, row, column, fields, kind, linked: modules.has(name) })), figure.矢印, (index) => [...path, "矢印", itemAt(index, undefined), 2]);
}

function groupsHtml(groups: [string, any[]][], cellsOf: (row: any, index: number, title: string) => [string, string]): string {
  const rowHtml = (row: any, index: number, title: string) => `<tr>${cellsOf(row, index, title).map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
  return groups.filter(([, rows]) => rows.length).map(([title, rows]) => `<h2>${escape(title)}</h2><table>${rows.map((row, index) => rowHtml(row, index, title)).join("")}</table>`).join("");
}

function treeHtml(node: any, path: TextPath, writer: Writer): string {
  const row = `<span class="node">${fileName(node)}${writer.block(node.説明, "", [...path, "説明"])}</span>`;
  if (!node.中身) return `<li class="leaf">${row}</li>`;
  return `<li><details data-node="${escape(node.名前)}"><summary>${row}</summary><ul>${node.中身.map((child: any, index: number) => treeHtml(child, [...path, "中身", itemAt(index, child, "名前")], writer)).join("")}</ul></details></li>`;
}
