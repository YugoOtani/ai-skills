/* 拡張が組み立てた画面を出し、押されたものを知らせる。何を選んでいるかは拡張が決める */
import { finishEdit, startClickedEdit } from "./inlineEdit.js";
import { tellExtension } from "./extensionHost.js";
import { markHere, show } from "./pageView.js";
import { watchPresses } from "./press.js";
import { watchSelection } from "./selectedText.js";
import { watchTerms } from "./termTip.js";
import { composeComment } from "./commentWriting.js";

function receive(message) {
  if (message.compose) composeComment();
  else if (message.startEdit) startClickedEdit();
  else if (message.edited) finishEdit(message.edited, message.outcome);
  else if (message.key === undefined) markHere(message.here);
  else show(message);
}

watchPresses();
watchSelection();
watchTerms();
window.addEventListener("message", (event) => receive(event.data));
tellExtension("ready");
