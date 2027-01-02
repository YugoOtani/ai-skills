/** package.json の when で使う印。メニューとアイコンの出し分けを決める */
import * as vscode from "vscode";

export const ACTIVE = "aiDesk.active";
export const HAS_FEATURES = "aiDesk.hasFeatures";
export const HAS_SELECTED_FEATURE = "aiDesk.hasSelectedFeature";
export const OTHER_UNREAD = "aiDesk.otherUnread";
export const HAS_CODE_REPLY = "aiDesk.hasCodeReply";
export const HAS_OPEN_COMMENTS = "aiDesk.hasOpenComments";
export const UNDECIDED_STEPS = "aiDesk.undecidedSteps";
export const ADOPTED_STEPS = "aiDesk.adoptedSteps";
export const REJECTED_STEPS = "aiDesk.rejectedSteps";
export const CAN_MOVE = "aiDesk.canMove";
export const NOTES_SHOWN = "aiDesk.notesShown";
export const EXPLAINED_FILES = "aiDesk.explainedFiles";

export function setContext(name: string, value: unknown): void {
  void vscode.commands.executeCommand("setContext", name, value);
}
