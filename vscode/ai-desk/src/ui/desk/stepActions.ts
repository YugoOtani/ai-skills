/** 計画の断片の、採用・不採用・取り消し */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { Comment } from "../../domain/comments/commentFile";
import { PlanView, Step } from "../../domain/plan/planView";
import { basesOf, cancelRejection, decisionOf, rejectStep } from "../../domain/plan/stepDecisions";
import { fileOf } from "../code/documentUris";
import { stepAt } from "../code/stepUris";
import { reportErrors } from "../shared/errorReport";
import { FeatureSelection } from "../shared/featureSelection";
import { SaveQueue } from "./saveQueue";

const ADOPT_ALL = "まとめて採用";

export class StepActions {
  /** onChanged は、採否が変わったあとに呼ぶ */
  constructor(private readonly store: ArtifactStore, private readonly selection: FeatureSelection, private readonly saves: SaveQueue, private readonly onChanged: () => void) {}

  // ---- 右上のアイコン。uri は差分の右側 ----
  adoptAt(uri: vscode.Uri): void {
    this.decideAt(uri, (step, view) => this.adopt(step, view));
  }

  rejectAt(uri: vscode.Uri): void {
    this.decideAt(uri, (step) => this.reject(step));
  }

  undoAt(uri: vscode.Uri): void {
    this.decideAt(uri, (step, view) => this.undo(step, view));
  }

  private decideAt(uri: vscode.Uri, decide: (step: Step, view: PlanView) => Promise<void>): void {
    // 利用者が見ている差分の断片を、選んでいる機能の計画から探し、採否を変える
    const view = this.store.planOf(this.selection.feature);
    const step = view && stepAt(view, uri);
    if (step) void reportErrors(() => decide(step, view));
  }

  // ---- 採否 ----
  /** 土台の断片がないと当てる場所がないので、見せてから一緒に採用する */
  private async adopt(step: Step, view: PlanView): Promise<void> {
    // 土台の断片に不採用のものがあれば、採用を断る
    const bases = basesOf(step, view);
    requireNotRejected(bases, view, this.store.commentsOf(this.selection.feature!));

    // 土台の断片も一緒に採用してよいかを利用者に確かめ、断られたら採用しない
    if (bases.length && !(await confirmBases(bases))) return;

    // 土台の断片と、利用者が選んだ断片を、リポジトリに反映する
    await this.moveSteps("adopt", [...bases, step]);
  }

  private async reject(step: Step): Promise<void> {
    // 利用者に不採用の理由を書いてもらう。入力をやめたときは、採否を変えない
    const file = this.store.files.commentsFile(this.selection.feature!);
    const reason = await vscode.window.showInputBox({ title: step.変更内容, placeHolder: "不採用にする理由", ignoreFocusOut: true });
    if (reason === undefined) return;

    // 断片を、書かれた理由と一緒に不採用にする
    rejectStep(file, step, reason);
    this.onChanged();
  }

  private async undo(step: Step, view: PlanView): Promise<void> {
    // 採用した断片は、リポジトリに反映した変更を元に戻す
    const feature = this.selection.feature!;
    const comments = this.store.commentsOf(feature);
    if (decisionOf(step, view, comments) === "採用") return this.moveSteps("withdraw", [step]);

    // 不採用にした断片は、不採用を取り消して、決めていない状態に戻す
    cancelRejection(this.store.files.commentsFile(feature), step, comments);
    this.onChanged();
  }

  /** 書き換えの保存と同じ列に並べる。計画のファイルを同時に触らないように */
  private moveSteps(operation: "adopt" | "withdraw", steps: Step[]): Promise<void> {
    const feature = this.selection.feature!;
    return this.saves.run(async () => {
      // 断片が変えるファイルに保存していない変更がなければ、断片をリポジトリに反映するか、反映を元に戻す
      requireSaved(steps, this.store.root);
      try {
        await this.store.moveSteps(operation, feature, steps.map((step) => step.印));
      } finally {
        await this.store.reload(feature); // 途中で止まっても、そこまでの採用は残っている
        this.onChanged();
      }
    });
  }
}

function requireNotRejected(bases: Step[], view: PlanView, comments: Comment[]): void {
  // 土台に不採用の断片があれば、その変更内容を示して採用を止める
  const rejected = bases.filter((base) => decisionOf(base, view, comments) === "不採用");
  if (rejected.length) throw new Error(`土台の断片が不採用になっています: ${rejected.map((base) => `「${base.変更内容}」`).join("、")}`);
}

async function confirmBases(bases: Step[]): Promise<boolean> {
  // 採用に要る土台の断片を利用者に見せて、まとめて採用するかどうかを聞く
  const detail = bases.map((base) => `・${base.変更内容}`).join("\n");
  const message = `この断片が書き換えるコードは、まだ採用していない${bases.length}件が作ります`;
  return (await vscode.window.showInformationMessage(message, { modal: true, detail }, ADOPT_ALL)) === ADOPT_ALL;
}

/** 保存していない変更があるファイルには、断片を反映しない。エディタの中身と食い違うため */
function requireSaved(steps: Step[], root: string): void {
  // 断片が変えるファイルのうち、エディタで保存していない変更があるものを探す
  const files = steps.flatMap((step) => step.ファイル.map((file) => file.ファイル));
  const isUnsaved = ({ isDirty, uri }: vscode.TextDocument) => isDirty && uri.scheme === "file" && files.includes(fileOf(uri, root) ?? "");
  const unsaved = vscode.workspace.textDocuments.find(isUnsaved);

  // 保存していない変更があれば、ファイル名を示して、断片の反映を止める
  if (unsaved) throw new Error(`${fileOf(unsaved.uri, root)} に保存していない変更があります`);
}
