/** 機能を選ぶリスト。各行のアイコンで、片付ける・戻す */
import * as vscode from "vscode";
import { ArtifactStore } from "../../domain/artifacts/artifactStore";
import { hasUnread } from "../../domain/artifacts/screenStatus";
import { RecordData } from "../../domain/artifacts/seenRecord";

const ARCHIVE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("archive"), tooltip: "終わったものに移す" };
const RESTORE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("discard"), tooltip: "戻す" };
const ARCHIVED_SEPARATOR: FeatureItem = { label: "終わったもの", kind: vscode.QuickPickItemKind.Separator };

interface FeatureItem extends vscode.QuickPickItem {
  feature?: string;
}

export function chooseFeature(store: ArtifactStore, selected: string | undefined, onChoose: (feature: string) => void, onArchive: () => void): void {
  // 利用者が機能を選ぶリストで、今選んでいる機能に目印を付ける
  const picker = vscode.window.createQuickPick<FeatureItem>();
  picker.items = itemsOf(store, selected);
  picker.activeItems = picker.items.filter((item) => item.feature === selected && item.feature !== undefined);

  // 利用者が行のアイコンを押すと、その機能を片付けるか、片付ける前に戻す
  picker.onDidTriggerItemButton(({ item, button }) => {
    store.record.setArchived(item.feature!, button === ARCHIVE);
    picker.items = itemsOf(store, selected);
    onArchive();
  });

  // 利用者が選んだ機能に切り替える
  picker.onDidAccept(() => {
    const feature = picker.selectedItems[0]?.feature;
    picker.hide();
    if (feature) onChoose(feature);
  });

  // 機能を選ぶリストを画面に出し、利用者が閉じたら消す
  picker.onDidHide(() => picker.dispose());
  picker.show();
}

/** 機能を選ぶリストに並べる行 */
function itemsOf(store: ArtifactStore, selected: string | undefined): FeatureItem[] {
  // 機能を、画面に出る名前の順に並べる
  const record = store.record.read();
  const names = [...store.names].sort((a, b) => store.titleOf(a).localeCompare(store.titleOf(b), "ja"));

  // 使っている機能には片付けるアイコンと未読の印を、片付けた機能には戻すアイコンを付ける
  const isArchived = (name: string) => record.片付けた機能.includes(name);
  const current = names.filter((name) => !isArchived(name)).map((name) => itemOf(store, name, name === selected, ARCHIVE, isFeatureUnread(store, name, record)));
  const archived = names.filter(isArchived).map((name) => itemOf(store, name, name === selected, RESTORE, false));

  // 片付けた機能を、「終わったもの」の区切りの下に並べる
  return [...current, ...(archived.length ? [ARCHIVED_SEPARATOR] : []), ...archived];
}

function isFeatureUnread(store: ArtifactStore, name: string, record: RecordData): boolean {
  const feature = store.feature(name);
  return feature !== undefined && hasUnread(feature, record);
}

const itemOf = (store: ArtifactStore, name: string, isSelected: boolean, button: vscode.QuickInputButton, isUnread: boolean): FeatureItem => ({
  feature: name,
  label: `$(${isSelected ? "check" : "blank"}) ${store.titleOf(name)}`,
  description: isUnread ? "●" : undefined,
  buttons: [button],
});
