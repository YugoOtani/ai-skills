/** AIへの頼みごとと質問を、ターミナルに入れる */
import * as vscode from "vscode";
import { excludeAiFolder } from "../../domain/artifacts/gitExclude";
import { requestTarget } from "../../domain/requests/requestFile";
import { askText, commentText, createText, fixText, remakeText, Skill, SKILL_OF } from "../../domain/requests/terminalText";
import { ScreenNode } from "../lists/screenTree";
import { FeatureSelection } from "../shared/featureSelection";
import { typeInTerminal } from "./terminal";

export class TerminalRequests {
  constructor(private readonly root: string, private readonly selection: FeatureSelection) {}

  create(skill: Skill, feature?: string): void {
    this.type(createText(this.prefix, skill, feature));
  }

  async createFromRequest(request: string): Promise<void> {
    // 複数行の依頼文は、ファイルに保存し、そのファイルの場所を示す1行の文に替える
    const target = requestTarget(this.root, request, new Date());

    // 依頼文を残す .ai/ を、Gitの対象から外す
    await excludeAiFolder(this.root);

    // 依頼文をもとに仕様を作るように頼む文を、ターミナルに入れる
    this.create("spec-qa", target);
  }

  remake({ row: { screen } }: ScreenNode): void {
    this.type(remakeText(this.prefix, SKILL_OF[screen.source], this.selection.feature!, screen.name));
  }

  fix(target: string): void {
    this.type(fixText(this.prefix, target));
  }

  answerComments(names: string[]): void {
    if (names.length) this.type(commentText(this.prefix, names));
  }

  /** 場所がなければ、何もしない */
  ask(place: string | undefined, question: string): void {
    if (place) this.type(askText(place, question));
  }

  private type(text: string): void {
    typeInTerminal(text, this.root);
  }

  private get prefix(): string {
    return vscode.workspace.getConfiguration("aiDesk").get("skillPrefix", "/");
  }
}
