/** 左の3つの欄。表示の更新と、行を選んだ状態にすること */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { hasOtherUnread, newCodeReplies } from "../../domain/artifacts/unseenItems";
import { ListedComment } from "../../domain/comments/commentList";
import { HAS_CODE_REPLY, HAS_FEATURES, HAS_OPEN_COMMENTS, HAS_SELECTED_FEATURE, OTHER_UNREAD, setContext } from "../shared/contextKeys";
import { FeatureSelection } from "../shared/featureSelection";
import { CommentTree } from "./commentTree";
import { RepositoryTree } from "./repositoryTree";
import { ScreenNode, ScreenTree } from "./screenTree";
import { statusDecorations } from "./statusDecoration";

/** 一覧の上のアイコンは、マウスを重ねるまで出ない。用があることは、名前の横の丸でいつも見せる */
const DOT = "🟠";

export class DeskLists implements vscode.Disposable {
  private readonly screens: ScreenTree;
  private readonly repository: RepositoryTree;
  private readonly comments: CommentTree;
  private readonly screenView: vscode.TreeView<ScreenNode>;
  private readonly repositoryView: vscode.TreeView<string>;
  private readonly commentView: vscode.TreeView<ListedComment>;
  private readonly decorations: vscode.Disposable;

  constructor(private readonly store: ArtifactStore, private readonly selection: FeatureSelection) {
    // 「機能」「リポジトリ」「コメント」の3つの欄に出す中身を用意する
    this.screens = new ScreenTree(store, selection);
    this.repository = new RepositoryTree(store);
    this.comments = new CommentTree(store, selection);

    // 3つの欄を左の一覧に出し、行に未読などの印を付けられるようにする
    this.screenView = vscode.window.createTreeView("aiDesk.screens", { treeDataProvider: this.screens });
    this.repositoryView = vscode.window.createTreeView("aiDesk.repository", { treeDataProvider: this.repository });
    this.commentView = vscode.window.createTreeView("aiDesk.comments", { treeDataProvider: this.comments });
    this.decorations = vscode.window.registerFileDecorationProvider(statusDecorations);
  }

  dispose(): void {
    [this.screenView, this.repositoryView, this.commentView, this.decorations].forEach((disposable) => disposable.dispose());
  }

  get namesToSend(): string[] {
    return this.comments.namesToSend;
  }

  refresh(): void {
    // 3つの欄を、今の成果物とコメントに合わせる
    this.showTitle();
    [this.screens, this.repository, this.comments].forEach((tree) => tree.refresh());

    // 機能があるか、機能を選んでいるかに合わせて、一覧の案内とアイコンを切り替える
    setContext(HAS_FEATURES, this.store.names.length > 0);
    setContext(HAS_SELECTED_FEATURE, this.selection.feature !== undefined);

    // ほかの機能の未読、コードに付いた返事、未対応のコメントがあることを、欄の名前の横で知らせる
    this.showFeatureErrands();
    this.showCommentErrands();
  }

  revealScreen(screen: string, child?: string): void {
    const node = this.screens.nodeOf(screen, child);
    if (node) void this.screenView.reveal(node, { select: true, focus: false });
  }

  revealPage(page: string): void {
    void this.repositoryView.reveal(page, { select: true, focus: false });
  }

  private showTitle(): void {
    const { feature } = this.selection;
    this.screenView.title = feature === undefined ? "機能" : this.store.titleOf(feature);
  }

  /** ほかの機能の未読と、コードに付いた返事 */
  private showFeatureErrands(): void {
    // ほかの機能の未読と、コードに付いたまだ見ていない返事があるかを調べる
    const isOtherUnread = hasOtherUnread(this.store, this.selection.feature);
    const hasCodeReply = newCodeReplies(this.store, this.selection.feature).length > 0;

    // 未読か返事があれば、「機能」欄の上にそれを開くアイコンを出し、欄の名前の横にも印を出す
    setContext(OTHER_UNREAD, isOtherUnread);
    setContext(HAS_CODE_REPLY, hasCodeReply);
    this.screenView.description = isOtherUnread || hasCodeReply ? DOT : undefined;
  }

  private showCommentErrands(): void {
    // 未対応のコメントがあれば、AIに頼むアイコンと、「コメント」欄の名前の横の印を出す
    const hasOpenComments = this.namesToSend.length > 0;
    setContext(HAS_OPEN_COMMENTS, hasOpenComments);
    this.commentView.description = hasOpenComments ? DOT : undefined;
  }
}
