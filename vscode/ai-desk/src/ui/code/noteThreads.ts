/** 行の下に出す枠。開いているファイルごとに、作る・動かす・消す */
import * as vscode from "vscode";
import { Comment, isReplied, isUnanswered } from "../../domain/comments/commentFile";
import { BoxComment, NoteBox } from "./noteBoxes";

const ASKED = "asked";
const ANSWERED = "answered";

export class NoteThreads implements vscode.Disposable {
  private readonly threads = new Map<vscode.TextDocument, Map<string, vscode.CommentThread>>();
  private readonly numbers = new WeakMap<vscode.CommentThread, number>();
  private readonly talkStates = new WeakMap<vscode.CommentThread, string>();
  /** 書き換えている枠。終わるまで、データが変わっても作り直さない */
  private readonly pinned = new Set<vscode.CommentThread>();

  constructor(private readonly controller: vscode.CommentController) {}

  dispose(): void {
    this.controller.dispose();
  }

  /** 中身が同じ枠は作り直さない。開いていた枠が閉じてしまうため */
  show(document: vscode.TextDocument, boxes: NoteBox[]): void {
    // 利用者が書き換えている途中の枠を、そのまま残す
    const before = this.threads.get(document) ?? new Map<string, vscode.CommentThread>();
    const pinned = [...before].filter(([, thread]) => this.pinned.has(thread));

    // 書き換えている途中の枠と重なる枠は、新しく出さない
    const wanted = new Map(boxes.filter((box) => !pinned.some((entry) => isPlaceOf(entry, box))).map((box) => [box.key, box]));

    // 今の説明やコメントに対応しなくなった枠を消す
    const unwanted = [...before].filter(([key, thread]) => !wanted.has(key) && !this.pinned.has(thread));
    unwanted.forEach(([, thread]) => this.remove(thread));

    // 今の説明とコメントの枠を、付いた行に出す
    const placed = [...wanted].map(([key, box]) => [key, this.place(document.uri, box, before.get(key))] as const);
    this.threads.set(document, new Map([...pinned, ...placed]));
  }

  /** 閉じたファイルの枠を消す */
  forget(document: vscode.TextDocument): void {
    this.threads.get(document)?.forEach((thread) => this.remove(thread));
    this.threads.delete(document);
  }

  // ---- 探す・開く ----
  /** コメントの枠なら、その番号 */
  numberOf(thread: vscode.CommentThread): number | undefined {
    return this.numbers.get(thread);
  }

  find(isWanted: (thread: vscode.CommentThread) => boolean): vscode.CommentThread | undefined {
    return this.all.find(isWanted);
  }

  expandTalk(number: number): void {
    this.all.filter((thread) => this.numbers.get(thread) === number).forEach(expand);
  }

  /** その行にある、説明の枠を開く */
  expandNoteAt(document: vscode.TextDocument, line: number | undefined): void {
    // 指定された行の下に出ている枠のうち、コメントのやりとりでない説明の枠を開く
    const inDocument = [...(this.threads.get(document)?.values() ?? [])];
    const found = inDocument.find((thread) => thread.range?.end.line === line && !this.numbers.has(thread));
    if (found) expand(found);
  }

  private get all(): vscode.CommentThread[] {
    return [...this.threads.values()].flatMap((inDocument) => [...inDocument.values()]);
  }

  // ---- 書き換えている間 ----
  pin(thread: vscode.CommentThread): void {
    this.pinned.add(thread);
  }

  isPinned(thread: vscode.CommentThread): boolean {
    return this.pinned.has(thread);
  }

  /** 枠を消し、あったファイルを返す */
  discard(thread: vscode.CommentThread): vscode.TextDocument | undefined {
    // 消す枠が、どのファイルに出ているかを調べる
    const [document, inDocument] = [...this.threads].find(([, threads]) => [...threads.values()].includes(thread)) ?? [];

    // 枠をファイルから消す
    const key = [...(inDocument ?? [])].find(([, other]) => other === thread)?.[0];
    if (key !== undefined) inDocument!.delete(key);
    this.remove(thread);
    return document;
  }

  // ---- 1つの枠 ----
  private place(uri: vscode.Uri, box: NoteBox, before?: vscode.CommentThread): vscode.CommentThread {
    // 枠を、説明が今付いている行に合わせる
    const range = new vscode.Range(box.start - 1, 0, box.end - 1, 0);
    const thread = before ?? this.create(uri, range, box.comments);
    if (!thread.range?.isEqual(range)) thread.range = range;

    // コメントの枠には、今のやりとりを出す
    if (box.talk) this.showTalk(thread, box.talk, box.comments);
    return thread;
  }

  private create(uri: vscode.Uri, range: vscode.Range, comments: BoxComment[]): vscode.CommentThread {
    // 説明の枠を、閉じていて書き足せない状態で作る
    const thread = this.controller.createCommentThread(uri, range, comments);
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
    thread.state = vscode.CommentThreadState.Resolved;
    thread.canReply = false;
    thread.label = " ";
    return thread;
  }

  /** 返事が来ても枠は作り直さない。書きかけが消えてしまうため */
  private showTalk(thread: vscode.CommentThread, talk: Comment, comments: BoxComment[]): void {
    // コメントの状態もやりとりの数も変わっていなければ、枠を変えない
    const state = `${talk.状態}${talk.やりとり.length}`;
    if (this.talkStates.get(thread) === state) return;
    this.talkStates.set(thread, state);

    // 枠に今のやりとりを出し、本人が書き足せるようにする
    this.numbers.set(thread, talk.番号);
    thread.comments = comments;
    thread.canReply = true;
    thread.state = vscode.CommentThreadState.Unresolved;

    // AIの返事がないコメントには消す操作を、返事があるコメントには閉じる操作を出す
    thread.contextValue = isUnanswered(talk) ? ASKED : ANSWERED;

    // AIの返事が来ているコメントを、初めから開いて見せる
    thread.collapsibleState = isReplied(talk) ? vscode.CommentThreadCollapsibleState.Expanded : vscode.CommentThreadCollapsibleState.Collapsed;
  }

  private remove(thread: vscode.CommentThread): void {
    this.pinned.delete(thread);
    thread.dispose();
  }
}

function expand(thread: vscode.CommentThread): void {
  thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
}

/** 同じ枠か、同じ行に出る説明の枠か */
const isPlaceOf = ([key, thread]: [string, vscode.CommentThread], box: NoteBox): boolean => key === box.key || (!box.talk && thread.range?.end.line === box.end - 1);
