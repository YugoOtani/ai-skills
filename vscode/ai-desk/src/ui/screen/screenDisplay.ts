/** 今どの画面を出しているか。開くこと、見たことの記録、押されたときの動き */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { FLOW, ONBOARDING_PAGES, PLAN, RELATED, SPEC } from "../../domain/artifacts/screenCatalog";
import { CodePlace, parsePlace } from "../../domain/code/codePlace";
import { addComment, appendComment, closeComment, Comment, dropComment } from "../../domain/comments/commentFile";
import { KeptNote, removeNote } from "../../domain/comments/keptNoteFile";
import { saveChoice } from "../../domain/editing/testChoice";
import { EditTarget, Outcome } from "../../domain/editing/textEdit";
import { TextChange } from "../../domain/editing/textPath";
import { Prerequisite } from "../../domain/requests/prerequisites";
import { REPOSITORY, Skill } from "../../domain/requests/terminalText";
import { SOURCE_PAGE } from "../../html/repositoryHtml";
import { CodePane } from "../code/codePane";
import { DocumentLines } from "../code/documentLines";
import { CAN_MOVE, setContext } from "../shared/contextKeys";
import { arrowsAt, Cursor, flowPlaces, planPlaces } from "./arrowPlaces";
import { commentedArtifact, commentedPage } from "./commentedScreen";
import { OpenedScreen } from "./openedScreen";
import { PlanReading } from "./planReading";
import { CommentPress, ContentPress, Press } from "./press";
import { ScreenPages } from "./screenPages";
import { Page, ScreenPanel } from "./screenPanel";
import { ShownContent } from "./shownContent";
import { artifactNameOf, ArtifactScreen, commentPlaceOf, editTargetOf, isMovable, recordNameOf, ShownScreen, skillOf } from "./shownScreen";

interface DisplayHandlers {
  onSeen(): void;
  onPage(page: string): void;
  /** キーかコメントの一覧から、ほかの画面や場面へ移った */
  onScene(screen: string, child?: string): void;
  run(action: () => Promise<void>): void;
  onCreate(skill: Skill, feature?: string): void;
  onRequest(request: string): Promise<void>;
  onFix(target: string): void;
  /** コメントか、残した質問が変わった */
  onNotesChanged(): void;
  onFocus(): void;
  /** 書き換えを保存して、読み直す */
  onEdit(target: EditTarget, change: TextChange): Promise<Outcome>;
}

/** 開いたときに見せる、画面の中の場所 */
type Spot = Pick<Page, "node" | "comment">;

const FIRST_PAGE = ONBOARDING_PAGES[0];

export class ScreenDisplay implements vscode.Disposable {
  private readonly panel: ScreenPanel;
  private readonly contents: ShownContent;
  private readonly reading = new PlanReading();
  private readonly pages: ScreenPages;
  private opened: OpenedScreen | undefined;
  /** コードのそばの説明を、これに関わる分に絞る。関連する処理は画面がないので、opened とは別に持つ */
  private focused: ShownScreen | undefined;
  private cursor: Cursor | undefined;

  constructor(private readonly store: ArtifactStore, private readonly code: CodePane, private readonly lines: DocumentLines, media: vscode.Uri, private readonly handlers: DisplayHandlers) {
    // 成果物の中身を画面に出し、利用者が画面で押した操作を受け付けられるようにする
    this.contents = new ShownContent(store);
    this.pages = new ScreenPages(store, this.contents, this.reading);
    this.panel = new ScreenPanel(media, {
      onPress: (press) => handlers.run(() => this.press(press)),
      onVisible: () => this.showAgain(),
      onClose: () => this.close(),
    });
  }

  dispose(): void {
    this.panel.dispose();
  }

  get active(): boolean {
    return this.panel.active;
  }

  /** 選んでいる文の場所。選んでいなければ undefined */
  get askedPlace(): string | undefined {
    return this.opened?.askedPlace;
  }

  /** 開いている場面や処理が指すコード。コードを指さない画面なら undefined */
  focusIn(feature: string): CodePlace[] | undefined {
    // 指定された機能の場面か処理を開いているときだけ、コードのそばの説明を、そこが指すコードに絞る
    const { focused } = this;
    const isFocused = focused?.kind === "成果物" && focused.feature === feature && focused.child !== undefined;
    return isFocused ? this.contents.codePlacesOf(focused) : undefined;
  }

  /** 選んでいる文にコメントを書く欄を開く */
  compose(): void {
    if (this.opened && this.opened.shown.kind !== "依頼") this.panel.compose();
  }

  /** 右クリックした文を書き換える */
  edit(): void {
    this.panel.edit();
  }

  // ---- 開く ----
  async open(shown: ShownScreen, spot: Spot = {}): Promise<void> {
    this.reading.clear();
    await this.openScreen(shown, spot);
  }

  /** コメントを付けた文のある画面を開き、その枠を見せる。コードに付けたものは、ここでは開かない */
  async openComment(name: string, comment: Comment): Promise<void> {
    // コメントを付けた文のあるページか画面を開き、そのコメントの枠を見せる
    const spot = { comment: comment.番号 };
    if (name === REPOSITORY) await this.openPage(commentedPage(comment).page, spot);
    else await this.openCommentedArtifact(commentedArtifact(this.contents, name, comment), comment, spot);
  }

  private async openCommentedArtifact(found: ArtifactScreen, comment: Comment, spot: Spot): Promise<void> {
    // 計画の場面に付いたコメントでは、コメントを付けた断片が並ぶ場面を開く
    const isPlanScene = found.screen === PLAN && found.child !== undefined;
    const shown = isPlanScene ? { ...found, child: this.reading.startAtComment(this.contents.sourceOf(found).data, found.child!, comment) } : found;

    // 決まった画面を開き、左の一覧でもその画面を選んだ状態にする
    if (isPlanScene) await this.openScreen(shown, spot);
    else await this.open(shown, spot);
    this.handlers.onScene(shown.screen, shown.child);
  }

  private async openPage(page: string, spot: Spot = {}): Promise<void> {
    await this.open({ kind: "解説", page }, spot);
    this.handlers.onPage(page);
  }

  private async openScreen(shown: ShownScreen, spot: Spot = {}): Promise<void> {
    // コードのそばの説明を、開く画面に関わるものに切り替える
    this.focus(shown);

    // 関連する処理は、成果物の画面でなくコードで見せる
    if (shown.kind === "成果物" && shown.screen === RELATED && shown.child !== undefined) return this.openRelated(shown);

    // 前に見たときから変わった文がわかるように、画面を左の列に開く
    const opened = new OpenedScreen(shown, this.contents.seenContentOf(shown) ?? this.contents.contentOf(shown));
    this.replaceOpened(opened);
    await this.code.makeRoom(() => this.panel.open({ ...this.pages.pageOf(opened), ...spot }));

    // 開いた画面の中身と返事を、利用者が見たことにする
    this.markSeen(shown);

    // 図のある画面では、選んでいる矢印か断片のコードも開き、カーソルがある処理の矢印を示す
    if (isMovable(shown)) await this.openSelectedCode(opened, false);
    await this.markHere();
  }

  /** 関連する処理は、画面を閉じてコードだけを開く。前の画面が残ると、コードと食い違って見える */
  private async openRelated(shown: ArtifactScreen): Promise<void> {
    // 関連する処理を、利用者が見たことにする
    this.markSeen(shown);

    // 処理のコードがある場所を求める。場所がわからなければ、今の画面を残す
    const [place] = this.contents.codePlacesOf(shown) ?? [];
    if (!place) return;

    // 前の画面を閉じ、処理のコードだけを見せる
    this.replaceOpened(undefined);
    await this.panel.close();
    await this.code.openAlone(place);
  }

  private close(): void {
    this.replaceOpened(undefined);
    this.focus(undefined);
  }

  private replaceOpened(opened: OpenedScreen | undefined): void {
    this.opened = opened;
    this.code.hasScreen = opened !== undefined;
    setContext(CAN_MOVE, isMovable(opened?.shown));
  }

  private focus(shown: ShownScreen | undefined): void {
    this.focused = shown;
    this.handlers.onFocus();
  }

  // ---- 描き直す ----
  /** ファイルが変わったあとに呼ぶ。見えている間だけ、見たことにする */
  refresh(): void {
    // 中身がないまま開いた画面では、初めて出てきた中身に、変わった文の印を付けない
    const { opened } = this;
    if (!opened) return;
    opened.before ??= this.contents.contentOf(opened.shown);

    // 開いている画面を今の中身に替え、利用者に見えていれば、見たことにする
    this.redraw(opened);
    if (this.panel.visible) this.markSeen(opened.shown);

    // 新しくなった図でも、カーソルがある処理の矢印を示す
    void this.markHere();
  }

  private showAgain(): void {
    this.refresh();
    this.handlers.onSeen();
  }

  private redraw(opened: OpenedScreen): void {
    this.panel.update(this.pages.pageOf(opened));
  }

  private markSeen(shown: ShownScreen): void {
    // 画面に出ているコメントの返事を、利用者が見たことにする
    const comments = this.pages.commentsOf(shown);
    if (comments.length) this.store.record.markRepliesSeen(recordNameOf(shown)!, comments);

    // 画面の中身を利用者が見たことにし、一覧の未読の印を消す
    if (this.contents.markSeen(shown)) this.handlers.onSeen();
  }

  // ---- 図とエディタ ----
  /** エディタでカーソルを動かしたときに呼ぶ */
  async follow(cursor: Cursor): Promise<void> {
    this.cursor = cursor;
    await this.markHere();
  }

  /** カーソルが当たる矢印に印を付ける。待つ間に画面かカーソルが変わったら、やめる */
  private async markHere(): Promise<void> {
    // エディタのカーソルがある処理を、図のどの矢印が指しているかを調べる
    const { opened, cursor } = this;
    const here = opened && cursor ? await this.arrowsAtCursor(opened.shown, cursor) : [];

    // 調べている間に画面かカーソルが変わっていたら、古い結果を図に出さない
    if (this.opened !== opened || this.cursor !== cursor) return;

    // カーソルがある処理を指す矢印に、図の中で印を付ける
    if (opened) opened.here = here;
    this.panel.mark(here);
  }

  private async arrowsAtCursor(shown: ShownScreen, cursor: Cursor): Promise<number[]> {
    // 図を開いていないときは、カーソルに当たる矢印がないとする
    if (shown.kind !== "成果物" || shown.child === undefined || this.contents.contentOf(shown) === undefined) return [];

    // 既存の処理か計画の図で、カーソルがあるコードを指す矢印を求める。ほかの画面では、カーソルに当たる矢印がないとする
    const { data } = this.contents.sourceOf(shown);
    if (shown.screen === FLOW) return arrowsAt(cursor, flowPlaces(this.contents.sceneOf(shown), { work: this.store.root, revision: data.コミット }), this.lines, this.store.root);
    return shown.screen === PLAN ? arrowsAt(cursor, planPlaces(data, shown.child), this.lines, this.store.root) : [];
  }

  // ---- 前後へ移る ----
  /** 次か前の、断片か矢印へ移る */
  async move(offset: number): Promise<void> {
    // 中身のある成果物の画面を開いていなければ、どこへも移らない
    const { opened } = this;
    if (opened?.shown.kind !== "成果物" || this.contents.contentOf(opened.shown) === undefined) return;

    // 既存の処理では次か前の矢印へ、計画では次か前の断片へ移る
    if (opened.shown.screen === FLOW) await this.moveArrow(opened, opened.shown, offset);
    else if (opened.shown.screen === PLAN) await this.moveStep(opened, opened.shown, offset);
  }

  private async moveArrow(opened: OpenedScreen, shown: ArtifactScreen, offset: number): Promise<void> {
    // 図の最初の矢印より前と、最後の矢印より後ろへは移らない
    const arrow = opened.arrow + offset;
    const { length } = this.contents.sceneOf(shown).手順;
    if (arrow >= 0 && arrow < length) await this.selectArrow(opened, arrow);
  }

  private async moveStep(opened: OpenedScreen, shown: ArtifactScreen, offset: number): Promise<void> {
    // 計画を読む順で、次か前の断片へ移る。端の断片では移らない
    const { reader } = this.reading;
    if (!reader?.move(offset)) return;

    // 移った先の断片が同じ場面にあれば差分を見せ、別の場面にあればその場面を開く
    if (reader.tab === shown.child) return this.showSelected(opened, true);
    await this.openScreen({ ...shown, child: reader.tab });
    this.handlers.onScene(shown.screen, reader.tab);
  }

  // ---- 押されたとき ----
  private async press(press: Press): Promise<void> {
    // 画面を閉じたあとに届いた操作は、無視する
    const { opened } = this;
    if (!opened) return;

    // 利用者が画面で押したものに応じて、文の選択、AIへの依頼、書き換え、コメント、コードの表示を行う
    const { shown } = opened;
    if ("target" in press) opened.target = press.target;
    else if ("create" in press) this.create(opened);
    else if ("request" in press) await this.request(opened, press.request);
    else if ("fix" in press) this.handlers.onFix(artifactNameOf(shown));
    else if ("go" in press) await this.goToPrerequisite(shown, press.go);
    else if ("remove" in press) this.removeNote(shown, press.remove);
    else if ("edit" in press) await this.saveEdit(opened, press.edit, press.id);
    else if ("add" in press || "append" in press || "close" in press || "drop" in press) this.changeComment(shown, press);
    else await this.pressContent(opened, press);
  }

  private async pressContent(opened: OpenedScreen, press: ContentPress): Promise<void> {
    if ("module" in press) await this.openModule(press.module);
    else if ("code" in press) await this.openCode(press.code);
    else if ("choice" in press) await this.chooseTestOption(opened.shown, press.viewpoint, press.choice);
    else if ("step" in press) await this.selectStep(opened, press.step, press.file);
    else await this.selectArrow(opened, press.place);
  }

  // ---- 作る・直す ----
  private create(opened: OpenedScreen): void {
    const { shown } = opened;
    if (this.isReady(opened)) this.handlers.onCreate(skillOf(shown), shown.kind === "成果物" ? shown.feature : undefined);
  }

  private async request(opened: OpenedScreen, request: string): Promise<void> {
    if (request.trim() && this.isReady(opened)) await this.handlers.onRequest(request);
  }

  /** 足りないものがあれば、ターミナルに入れずに画面に並べる */
  private isReady(opened: OpenedScreen): boolean {
    // 先に作る成果物が足りなければ、AIに頼まずに、足りないものを画面に出す
    opened.arePrerequisitesShown = this.pages.missingFor(opened.shown).length > 0;
    this.redraw(opened);
    return !opened.arePrerequisitesShown;
  }

  private async goToPrerequisite(shown: ShownScreen, to: Prerequisite["go"]): Promise<void> {
    if (to === "解説") await this.openPage(FIRST_PAGE);
    else if (shown.kind === "成果物") await this.open({ ...shown, screen: SPEC, child: undefined });
  }

  // ---- 書き換える ----
  /** 保存の途中で失敗しても、入力欄が待ったままにならないようにする */
  private async saveEdit({ shown, ownTexts }: OpenedScreen, change: TextChange, id: string): Promise<void> {
    // 本人が書き換えた文を、変わった文とみなさないように控える
    if (shown.kind === "依頼") return;
    ownTexts.push(change.after.trim());

    // 書き換えを保存し、保存できたか、できなかった理由を、画面の入力欄に伝える
    const outcome = await this.handlers.onEdit(editTargetOf(shown), change).catch((error): Outcome => ({ kind: "断った", reason: String(error?.message ?? error) }));
    this.panel.answerEdit(id, outcome);
  }

  private changeComment(shown: ShownScreen, press: CommentPress): void {
    // 利用者の操作のとおりに、コメントを付ける、書き足す、閉じる、消す
    const file = this.store.files.commentsFile(recordNameOf(shown)!);
    if ("add" in press) addComment(file, commentPlaceOf(shown, press.add), press.body);
    else if ("append" in press) appendComment(file, press.append, press.body);
    else if ("close" in press) closeComment(file, press.close);
    else dropComment(file, press.drop);

    // 変わったコメントを、画面と一覧に出す
    this.handlers.onNotesChanged();
  }

  private removeNote(shown: ShownScreen, note: KeptNote): void {
    removeNote(this.store.files.notesFile(recordNameOf(shown)!), note);
    this.handlers.onNotesChanged();
  }

  private async chooseTestOption(shown: ShownScreen, index: number, choice: string): Promise<void> {
    // 利用者が選んだ案を、画面に出ているテスト観点の答えとして仕様に残す
    if (shown.kind !== "成果物") return;
    const viewpoint = this.store.feature(shown.feature)?.sources.仕様.data?.テスト観点[index]?.観点;
    const isSaved = saveChoice(this.store.files.specFile(shown.feature), viewpoint, choice);

    // 今の仕様を画面に出す。利用者が選ぶ前にテスト観点の文が変わっていて保存できなかったときは、案を選び直すように求める
    await this.store.load(shown.feature, () => this.refresh());
    this.refresh();
    if (!isSaved) throw new Error("このテスト観点は書き換わっていたので、保存していません。もう一度選んでください");
  }

  // ---- 選んだもののコードを開く ----
  private async openModule(module: string): Promise<void> {
    await this.openPage(SOURCE_PAGE, { node: module });
  }

  private async openCode(text: string): Promise<void> {
    const place = parsePlace(text);
    if (place) await this.code.openPlace(place);
  }

  private async selectArrow(opened: OpenedScreen, index: number): Promise<void> {
    // 利用者が選んだ矢印を、画面で選んだ状態にし、その矢印が指すコードを見せる
    opened.arrow = index;
    this.reading.reader?.selectPlace(index);
    await this.showSelected(opened, false);
  }

  private async selectStep(opened: OpenedScreen, key: string, file?: string): Promise<void> {
    this.reading.selectStep(key, file);
    await this.showSelected(opened, true);
  }

  private async showSelected(opened: OpenedScreen, isStepChosen: boolean): Promise<void> {
    // 選んだ矢印か断片を画面で示し、そのコードか差分を見せる
    this.focus(opened.shown);
    this.redraw(opened);
    await this.openSelectedCode(opened, isStepChosen);
  }

  private async openSelectedCode({ shown, arrow }: OpenedScreen, isStepChosen: boolean): Promise<void> {
    // 成果物の中身がまだなければ、コードを開かない
    if (shown.kind !== "成果物" || this.contents.contentOf(shown) === undefined) return;

    // 既存の処理では選んだ矢印のコードを、計画では読んでいる断片の差分を見せる
    if (shown.screen === FLOW) await this.openCode(this.contents.sceneOf(shown).手順[arrow]?.場所 ?? "");
    else await this.openReadStep(isStepChosen);
  }

  /** 計画の画面で選ばれている、断片か矢印のコードを開く */
  private async openReadStep(isStepChosen: boolean): Promise<void> {
    // 計画を読んでいなければ、差分もコードも開かない
    const { view, reader } = this.reading;
    if (!view || !reader) return;

    // 読んでいる断片の差分を見せる。断片が関わらない矢印では、その矢印の今のコードを見せる
    if (isStepChosen || reader.listed.length) await this.code.openStep(view, reader.step, reader.file);
    else if (reader.place) await this.code.openCurrent(reader.place);
  }
}
