/** コメントと残した質問の操作。書いたら、表示を新しくする */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { newCodeReplies } from "../../domain/artifacts/unseenItems";
import { Comment, isOnCode, isReplied, PLAN_CODE } from "../../domain/comments/commentFile";
import { ListedComment } from "../../domain/comments/commentList";
import { KeptNote, removeNote } from "../../domain/comments/keptNoteFile";
import { PlanView } from "../../domain/plan/planView";
import { CodeNotes } from "../code/codeNotes";
import { CodePane } from "../code/codePane";
import { ScreenDisplay } from "../screen/screenDisplay";
import { reportErrors } from "../shared/errorReport";
import { FeatureSelection } from "../shared/featureSelection";

interface CommentHandlers {
  /** コメントか、残した質問が変わった */
  onChanged(): void;
  /** 返事を見た */
  onSeen(): void;
}

export class CommentActions {
  constructor(private readonly store: ArtifactStore, private readonly selection: FeatureSelection, private readonly display: ScreenDisplay, private readonly code: CodePane, private readonly notes: CodeNotes, private readonly handlers: CommentHandlers) {}

  // ---- 書く ----
  /** コードに付けたものは、選んでいる機能のものになる */
  changeSelected(write: (file: string) => void): void {
    this.change(() => write(this.store.files.commentsFile(this.selection.feature!)));
  }

  changeListed({ name, comment }: ListedComment, write: (file: string, number: number) => void): void {
    this.change(() => write(this.store.files.commentsFile(name), comment.番号));
  }

  removeNote(note: KeptNote): void {
    this.change(() => removeNote(this.store.files.notesFile(this.selection.feature!), note));
  }

  private change(write: () => void): void {
    void reportErrors(async () => {
      write();
      this.handlers.onChanged();
    });
  }

  // ---- 開く ----
  async open({ name, comment }: ListedComment): Promise<void> {
    if (isOnCode(comment)) await this.openOnCode(name, comment);
    else await this.display.openComment(name, comment);
  }

  /** まだ見ていない返事を、1つずつ開く */
  async openCodeReply(): Promise<void> {
    // 選んでいる機能のコードに付いた、まだ見ていない返事を1つ開く
    const { feature } = this.selection;
    const [comment] = newCodeReplies(this.store, feature);
    if (comment) await this.openOnCode(feature!, comment);
  }

  private async openOnCode(feature: string, comment: Comment): Promise<void> {
    // コメントを付けた計画の差分か今のコードを開き、やりとりを見せる
    if (comment.場所.画面 === PLAN_CODE) await this.openOnStep(this.store.planOf(feature), comment);
    else await this.code.openCommented(comment.場所);
    await this.notes.openTalk(comment.番号);

    // 開いたコメントの返事を、利用者が見たことにする
    if (isReplied(comment)) this.store.record.markRepliesSeen(feature, [comment]);
    this.handlers.onSeen();
  }

  /** 変更前の側に付けたものは、行が右側と合わないので、最初に変わる行を見せる */
  private async openOnStep(plan: PlanView | undefined, comment: Comment): Promise<void> {
    // コメントを付けた断片を、今の計画から探す
    const { ファイル: file, 行: lines, キー: key, 側: side } = comment.場所;
    const step = plan?.手順.find((candidate) => candidate.印 === key);

    // コメントを付けた行の差分を見せる。断片が計画からなくなっていれば、コメントの最後の文を添えて警告する
    if (plan && step) await this.code.openStep(plan, step, file!, side === "前" ? undefined : lines![0]);
    else void vscode.window.showWarningMessage(`ai-desk: コメントを付けた断片が、計画にありません。${comment.やりとり.at(-1)!.文}`);
  }
}
