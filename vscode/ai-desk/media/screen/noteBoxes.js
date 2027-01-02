/* 文に付ける枠の中身。残した質問、コメントのやりとり、書きかけのコメント */
import { iconButton, paragraph } from "./boxParts.js";
import { tellExtension } from "./extensionHost.js";
import { textInput } from "./textInput.js";

/* 書き足しの書きかけ。画面が書き換わっても、ほかの画面へ移っても残す */
const replyDrafts = new Map();

export const commentBoxName = (number) => `comment${number}`;

export const hasReply = (comment) => comment.状態 === "返事あり";

const isByAi = (one) => one.だれ === "AI";

export function noteBox(note) {
  const box = emptyBox(JSON.stringify(note), "kept");
  box.append(paragraph("sub", note.問い), paragraph("answer", note.答え), iconButton("trash", "この質問を消す", () => tellExtension({ remove: note })));
  return box;
}

export function talkBox(comment) {
  const box = emptyBox(commentBoxName(comment.番号), "talk");
  if (hasReply(comment)) box.dataset.reply = `${comment.番号}:${comment.やりとり.length}`;
  box.append(...comment.やりとり.map((one) => paragraph(isByAi(one) ? "answer ai" : "answer", one.文)), endButton(comment), replyInput(comment));
  return box;
}

/* AIの返事がまだなければ消せる。あれば、確かめて閉じる */
function endButton({ 番号: number, やりとり: talk }) {
  if (talk.some(isByAi)) return iconButton("check", "閉じる", () => tellExtension({ close: number }));
  return iconButton("trash", "このコメントを消す", () => tellExtension({ drop: number }));
}

function replyInput({ 番号: number }) {
  const name = commentBoxName(number);
  const send = (body) => {
    replyDrafts.delete(name);
    tellExtension({ append: number, body });
  };
  return textInput({ name, label: "書き足す", text: replyDrafts.get(name) ?? "", onInput: (text) => replyDrafts.set(name, text), onSend: send, onCancel: (input) => input.blur() });
}

export function emptyBox(name, kind) {
  const box = document.createElement("div");
  box.className = `note ${kind}`;
  box.dataset.box = name;
  return box;
}
