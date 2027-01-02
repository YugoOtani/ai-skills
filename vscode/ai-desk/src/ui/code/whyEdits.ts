/** whyと例を、枠の中で書き換える */
import * as vscode from "vscode";
import { EditTarget, Outcome } from "../../domain/editing/textEdit";
import { TextChange } from "../../domain/editing/textPath";
import { BoxComment, shownComment } from "./noteBoxes";
import { NoteThreads } from "./noteThreads";

export const NOW_IN_FILE = "今のファイルの文";
const NOT_SAVED = "保存できません";

interface WhyEdit {
  input: BoxComment;
  before: string;
  /** 書き換える前に、枠に並んでいたもの */
  others: readonly vscode.Comment[];
}

type Save = (source: EditTarget["source"], change: TextChange) => Promise<Outcome>;

export class WhyEdits {
  private readonly edits = new WeakMap<vscode.CommentThread, WhyEdit>();

  /** onEnd は、枠を今のデータで作り直す */
  constructor(private readonly threads: NoteThreads, private readonly save: Save, private readonly onEnd: (document: vscode.TextDocument) => Promise<void>) {}

  start(why: BoxComment): void {
    // すでに書き換えを始めている枠では、新しい書き換えを始めない
    const thread = this.threadOf(why);
    if (!thread || this.threads.isPinned(thread)) return;

    // 書き換えの途中で枠が作り直されないようにし、書き換える前の内容を控える
    const { raw } = why.why!.origin;
    const input = inputOf(why, raw);
    const others = thread.comments;
    this.threads.pin(thread);
    this.edits.set(thread, { input, before: raw, others });

    // 利用者が選んだwhyか例を、その場で書き換えられる入力欄に替える
    thread.comments = others.map((comment) => (comment === why ? input : comment));
  }

  async finish(why: BoxComment): Promise<void> {
    // 書き換えている途中の枠でなければ、何も保存しない
    const thread = this.threadOf(why);
    const edit = thread && this.editOf(thread);
    if (!edit) return;

    // 利用者が文を変えていなければ、保存せずに書き換えを終える
    const after = typeof why.body === "string" ? why.body : why.body.value;
    if (after.trim() === edit.before) return this.end(thread);

    // 書き換えた文を、もとの成果物に保存する
    const { source, origin } = why.why!;
    const outcome = await this.save(source, { paths: origin.paths, before: edit.before, after });

    // 保存できたら書き換えを終え、できなければ利用者に書き直してもらう
    if (outcome.kind === "保存した") this.end(thread);
    else this.askAgain(thread, edit, inputOf(why, after), outcome);
  }

  cancel(why: BoxComment): void {
    const thread = this.threadOf(why);
    if (thread) this.end(thread);
  }

  /** 理由か今の文を添えて、入力欄を残す */
  private askAgain(thread: vscode.CommentThread, edit: WhyEdit, input: BoxComment, outcome: Exclude<Outcome, { kind: "保存した" }>): void {
    // 保存できなかった理由か、ファイルの今の文を、利用者に見せる文にする
    const isDifferent = outcome.kind === "違う";
    const notice = isDifferent ? shownComment(NOW_IN_FILE, new vscode.MarkdownString(outcome.current)) : shownComment(NOT_SAVED, new vscode.MarkdownString(outcome.reason));

    // ファイルの文が別に変わっていたときは、次の保存を、利用者に見せた今の文からの書き換えとして扱う
    const others = edit.others.filter((comment) => (comment as BoxComment).why !== input.why);
    this.threads.pin(thread);
    this.edits.set(thread, { ...edit, input, before: isDifferent ? outcome.current : edit.before });

    // 利用者が書いた文を、入力欄に残したまま見せる
    thread.comments = [notice, input, ...others];
  }

  /** 枠を作り直し、開いたままにする */
  private end(thread: vscode.CommentThread): void {
    if (!this.editOf(thread)) return;

    // 書き換えに使った枠を消す
    const line = thread.range?.end.line;
    const document = this.threads.discard(thread);
    this.edits.delete(thread);

    // 書き換えを終えた行に、今の説明の枠を出し直し、開いた状態にする
    if (document) void this.onEnd(document).then(() => this.threads.expandNoteAt(document, line));
  }

  private editOf(thread: vscode.CommentThread): WhyEdit | undefined {
    return this.threads.isPinned(thread) ? this.edits.get(thread) : undefined;
  }

  private threadOf(why: BoxComment): vscode.CommentThread | undefined {
    return this.threads.find((thread) => thread.comments.includes(why) || this.editOf(thread)?.input === why);
  }
}

const inputOf = (why: BoxComment, body: string): BoxComment => ({ ...why, body, mode: vscode.CommentMode.Editing });
