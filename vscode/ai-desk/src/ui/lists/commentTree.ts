/** 「コメント」欄。選んでいる機能の分と、リポジトリの解説の分を、分けずに並べる */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { isReplied, isUnanswered } from "../../domain/comments/commentFile";
import { commentDetail, commentLabel, ListedComment, listedComments, namesToSend, placeLabel } from "../../domain/comments/commentList";
import { REPOSITORY } from "../../domain/requests/terminalText";
import { FeatureSelection } from "../shared/featureSelection";
import { UNREAD_COLOR } from "./statusDecoration";

const OPEN_COMMENT = new vscode.ThemeIcon("comment", new vscode.ThemeColor("charts.blue"));
const REPLIED_COMMENT = new vscode.ThemeIcon("comment", UNREAD_COLOR);

export class CommentTree implements vscode.TreeDataProvider<ListedComment> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: ArtifactStore, private readonly selection: FeatureSelection) {}

  /** 次に頼むコメントがある、機能か解説の名前 */
  get namesToSend(): string[] {
    return namesToSend(this.listed());
  }

  refresh(): void {
    this.changed.fire();
  }

  getChildren(parent?: ListedComment): ListedComment[] {
    return parent ? [] : this.listed();
  }

  getTreeItem(listed: ListedComment): vscode.TreeItem {
    // コメントの行に、本人が最後に書いた文と、コメントを付けた場所を出す
    const { name, comment } = listed;
    const item = new vscode.TreeItem(commentLabel(comment));
    item.id = `${encodeURIComponent(name)}/${comment.番号}`;
    item.description = placeLabel(comment);
    item.tooltip = commentDetail(comment);

    // 未対応か返事ありかを、アイコンの色で示す。AIの返事がないコメントには消す操作を、あるコメントには閉じる操作を出す
    item.iconPath = isReplied(comment) ? REPLIED_COMMENT : OPEN_COMMENT;
    item.contextValue = isUnanswered(comment) ? "asked" : "answered";

    // コメントの行を押すと、コメントを付けた場所が開くようにする
    item.command = { command: "aiDesk.openComment", title: "開く", arguments: [listed] };
    return item;
  }

  private listed(): ListedComment[] {
    const { feature } = this.selection;
    return listedComments([...(feature === undefined ? [] : [feature]), REPOSITORY], (name) => this.store.commentsOf(name));
  }
}
