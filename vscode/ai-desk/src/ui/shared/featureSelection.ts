/** 選んでいる機能。ウィンドウを開き直しても覚えておく */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";

const SELECTED_FEATURE = "selectedFeature";

export class FeatureSelection {
  private selected: string | undefined;

  constructor(private readonly store: ArtifactStore, private readonly memory: vscode.Memento) {
    this.selected = memory.get<string>(SELECTED_FEATURE);
  }

  get feature(): string | undefined {
    return this.selected;
  }

  async select(feature: string): Promise<void> {
    this.selected = feature;
    await this.memory.update(SELECTED_FEATURE, feature);
  }

  forgetMissing(): void {
    if (this.selected !== undefined && !this.store.names.includes(this.selected)) this.selected = undefined;
  }
}
