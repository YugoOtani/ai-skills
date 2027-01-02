/* 依頼文の書きかけ。ほかの画面へ移っても消さない。送ったあとは、次に開いたときに空にする */
import { tellExtension } from "./extensionHost.js";
import { page } from "./shownPage.js";

let draft = "";
let isSent = false;

export function sendRequest() {
  isSent = true;
  tellExtension({ request: draft });
}

/* 依頼の画面でなければ、何もしない */
export function restoreRequestDraft(isSamePage) {
  const input = page.querySelector(".request textarea");
  if (!input) return;
  if (isSent && !isSamePage) draft = "";
  isSent = false;
  input.value = draft;
  input.addEventListener("input", () => (draft = input.value));
  input.focus();
}
