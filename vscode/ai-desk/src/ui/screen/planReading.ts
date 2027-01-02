/** 計画の画面で、どの断片を読んでいるか。場面を移っても続ける */
import { Comment } from "../../domain/comments/commentFile";
import { PlanReader } from "../../domain/plan/planReader";
import { PlanView } from "../../domain/plan/planView";
import { stepOf } from "../../domain/plan/stepDecisions";

export class PlanReading {
  private current: { view: PlanView; reader: PlanReader } | undefined;

  get view(): PlanView | undefined {
    return this.current?.view;
  }

  get reader(): PlanReader | undefined {
    return this.current?.reader;
  }

  clear(): void {
    this.current = undefined;
  }

  /** 計画が新しくなったら、読んでいた断片を探して続ける */
  readerOf(view: PlanView, group: string): PlanReader {
    if (this.current?.view === view) return this.current.reader;
    const reader = this.current?.reader ?? new PlanReader(view);
    if (this.current) reader.replaceView(view);
    if (reader.tab !== group || !this.current) reader.selectTab(group);
    this.current = { view, reader };
    return reader;
  }

  /** コメントを付けた断片から読む。断片が並ぶ場面の名前を返す */
  startAtComment(view: PlanView, group: string, comment: Comment): string {
    const reader = new PlanReader(view);
    const step = stepOf(view, comment);
    reader.selectTab(group);
    if (step) reader.goTo(step);
    this.current = { view, reader };
    return reader.tab;
  }

  selectStep(key: string, file?: string): void {
    const step = this.current?.view.手順.find((candidate) => candidate.印 === key);
    if (!this.current || !step) return;
    this.current.reader.goTo(step);
    this.current.reader.file = file ?? this.current.reader.file;
  }
}
