/** 開いている画面から、パネルに送る中身を組み立てる */
import { ArtifactStore, MISSING } from "../../domain/artifacts/artifactStore";
import { childLabel, FLOW, FRAGILE, KNOWLEDGE, PLAN, SPEC, TESTS } from "../../domain/artifacts/screenCatalog";
import { Comment, commentsOn } from "../../domain/comments/commentFile";
import { notesOn, PlacedNote } from "../../domain/comments/keptNoteFile";
import { itemAt } from "../../domain/editing/textPath";
import { PlanView } from "../../domain/plan/planView";
import { commentsInPlan, decisionOf } from "../../domain/plan/stepDecisions";
import { missingPrerequisites, Prerequisite } from "../../domain/requests/prerequisites";
import { flowHtml, fragileHtml, knowledgeHtml, missingHtml, problemHtml, requestHtml, specHtml, testsHtml } from "../../html/documentHtml";
import { planHtml } from "../../html/planHtml";
import { REPOSITORY_PAGES } from "../../html/repositoryHtml";
import { termsOf, TextWriter } from "../../html/textWriter";
import { OpenedScreen } from "./openedScreen";
import { PlanReading } from "./planReading";
import { Page } from "./screenPanel";
import { ShownContent } from "./shownContent";
import { ArtifactScreen, OnboardingScreen, recordNameOf, screenNameOf, screenOf, ShownScreen, skillOf } from "./shownScreen";

const GROUP_LABELS: Record<string, string> = { 図にない変更: "そのほか" };

export class ScreenPages {
  constructor(private readonly store: ArtifactStore, private readonly contents: ShownContent, private readonly reading: PlanReading) {}

  pageOf(opened: OpenedScreen): Page {
    // 同じ画面を出し直したときに読んでいた位置を保てるように、画面を見分ける値を決める
    const { shown, here } = opened;
    const key = shown.kind === "依頼" ? shown.kind : JSON.stringify(shown);

    // 画面に出す、見出し、中身、残した質問、コメント、カーソルに当たる矢印をそろえる
    return { key, title: this.titleOf(shown), html: this.htmlOf(opened), notes: this.notesOf(shown), comments: this.commentsOf(shown), here };
  }

  /** 作る前に要るもののうち、足りないもの */
  missingFor(shown: ShownScreen): Prerequisite[] {
    const spec = shown.kind === "成果物" ? this.store.feature(shown.feature)?.sources.仕様 : undefined;
    return missingPrerequisites(skillOf(shown), this.store.onboarding, spec ?? MISSING);
  }

  /** 画面に出すコメント */
  commentsOf(shown: ShownScreen): Comment[] {
    // 機能を足す画面には、コメントを出さない
    if (shown.kind === "依頼") return [];

    // 開いているページ、画面、項目に付いたコメントに絞る
    const comments = this.store.commentsOf(recordNameOf(shown)!);
    if (shown.kind === "解説") return commentsOn(shown.page, undefined, [], comments);
    return shown.child === undefined ? commentsOn(shown.screen, undefined, [], comments) : this.childCommentsOf(shown, shown.child, comments);
  }

  private childCommentsOf(shown: ArtifactScreen, child: string, comments: Comment[]): Comment[] {
    // 計画以外の成果物の画面と、計画からなくなった項目では、項目に付いたコメントをすべて出す
    const names = this.contents.childNamesOf(shown);
    const plan: PlanView | undefined = shown.screen === PLAN ? this.contents.sourceOf(shown).data : undefined;
    if (!plan || !names.includes(child)) return commentsOn(shown.screen, child, names, comments);

    // 計画の場面では、今並んでいる断片に付いたコメントを出す
    return commentsInPlan(plan, this.reading.readerOf(plan, child).listed, child, names, comments);
  }

  private notesOf(shown: ShownScreen): PlacedNote[] {
    const name = recordNameOf(shown);
    return name === undefined ? [] : notesOn(screenNameOf(shown), name, this.store.notesOf(name));
  }

  private titleOf(shown: ShownScreen): string {
    // 機能を足す画面とリポジトリの解説には、決まった名前を付ける
    if (shown.kind === "依頼") return "機能を足す";
    if (shown.kind === "解説") return shown.page;

    // 成果物の画面には、画面の名前か、開いている項目の短い名前を付ける
    const name = shown.child === undefined ? shown.screen : childLabel(screenOf(shown.screen), this.contents.sourceOf(shown).data, shown.child);
    return GROUP_LABELS[name] ?? name;
  }

  // ---- HTML ----
  /** 問題があっても、前に正しかった中身があれば下に出す */
  private htmlOf(opened: OpenedScreen): string {
    // 機能を足す画面には、依頼文を書く欄を出す。作るのに足りないものがあれば添える
    const { shown } = opened;
    const missing = opened.arePrerequisitesShown ? this.missingFor(shown) : [];
    if (shown.kind === "依頼") return requestHtml(missing);

    // 成果物の中身を出す。検査に通らなければ、最初の問題を一番上に出す
    const { data, problems } = this.contents.sourceOf(shown);
    const problem = problems.length ? problemHtml(problems[0]) : "";
    if (data !== undefined && this.contents.contentOf(shown) !== undefined) return problem + this.bodyHtml(opened, shown, data);

    // 見せられる中身がなければ、問題を出す。問題もなければ、成果物を作るボタンを出す
    return problem || missingHtml(missing);
  }

  private bodyHtml(opened: OpenedScreen, shown: ArtifactScreen | OnboardingScreen, data: any): string {
    // 画面の文で、用語の意味を見られるようにし、前に見たときから変わった文に印を付ける
    const writer = new TextWriter(termsOf(this.store.onboarding.data), opened.before, opened.ownTexts);

    // リポジトリの解説か成果物を、開いているページや画面に合った形で出す
    if (shown.kind === "解説") return REPOSITORY_PAGES[shown.page](data, writer);
    const renderers: Record<string, () => string> = {
      [SPEC]: () => specHtml(data, writer),
      [TESTS]: () => testsHtml(data, writer),
      [KNOWLEDGE]: () => knowledgeHtml(data.前提知識, writer),
      [FLOW]: () => this.flowBodyHtml(shown, data, opened.arrow, writer),
      [FRAGILE]: () => fragileHtml(data.壊しやすいところ, writer),
      [PLAN]: () => this.planBodyHtml(shown, data, writer),
    };
    return renderers[shown.screen]();
  }

  private flowBodyHtml(shown: ArtifactScreen, tasks: any, arrow: number, writer: TextWriter): string {
    const scene = this.contents.sceneOf(shown);
    return flowHtml(scene, arrow, [FLOW, itemAt(tasks.既存の処理.indexOf(scene), scene, "場面")], writer);
  }

  private planBodyHtml(shown: ArtifactScreen, view: PlanView, writer: TextWriter): string {
    const comments = this.store.commentsOf(shown.feature);
    return planHtml(view, this.reading.readerOf(view, shown.child!), writer, (step) => decisionOf(step, view, comments));
  }
}
