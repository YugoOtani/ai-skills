/** 断片の差分を開くURIと、そのURIから断片を引くこと */
import * as vscode from "vscode";
import { Comment } from "../../domain/comments/commentFile";
import { ChangedFile, PlanView, Step } from "../../domain/plan/planView";
import { Decision, decisionOf } from "../../domain/plan/stepDecisions";
import { committedUri } from "./documentUris";

/** 差分の左側。断片を当てる前 */
export const beforeUri = (view: PlanView, step: Step, file: ChangedFile): vscode.Uri => committedUri({ work: view.作業場所, revision: `${step.コミット}^`, file: file.ファイル });

/** 差分の右側。断片を当てたあと */
export const afterUri = (view: PlanView, step: Step, file: ChangedFile): vscode.Uri => committedUri({ work: view.作業場所, revision: step.コミット, file: file.ファイル });

const afterUris = (view: PlanView, step: Step): string[] => step.ファイル.map((file) => afterUri(view, step, file).toString());

/** 差分の右側を開いているURIから、断片を探す */
export const stepAt = (view: PlanView, uri: vscode.Uri): Step | undefined => view.手順.find((step) => afterUris(view, step).includes(uri.toString()));

/** 採否ごとの、差分の右側のURI。エディタの右上に出すアイコンを決める */
export function urisByDecision(view: PlanView | undefined, comments: Comment[]): Record<Decision, string[]> {
  // 断片の差分を、未決・採用・不採用に分ける
  const urisOf = (wanted: Decision) => (view?.手順 ?? []).filter((step) => decisionOf(step, view!, comments) === wanted).flatMap((step) => afterUris(view!, step));
  return { 未決: urisOf("未決"), 採用: urisOf("採用"), 不採用: urisOf("不採用") };
}
