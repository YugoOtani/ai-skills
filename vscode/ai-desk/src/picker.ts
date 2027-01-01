/** 機能を選ぶリスト。各行のアイコンで、片付ける・戻す */
import * as vscode from "vscode";
import { hasUnread } from "./status";
import { Store } from "./store";

const ARCHIVE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("archive"), tooltip: "終わったものに移す" };
const RESTORE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("discard"), tooltip: "戻す" };

interface FeatureItem extends vscode.QuickPickItem {
  feature?: string;
}

export function chooseFeature(store: Store, selected: string | undefined, onChoose: (feature: string) => void, onArchive: () => void): void {
  const picker = vscode.window.createQuickPick<FeatureItem>();
  picker.items = itemsOf(store, selected);
  picker.activeItems = picker.items.filter((item) => item.feature === selected && item.feature !== undefined);
  picker.onDidTriggerItemButton(({ item, button }) => {
    store.record.setArchived(item.feature!, button === ARCHIVE);
    picker.items = itemsOf(store, selected);
    onArchive();
  });
  picker.onDidAccept(() => {
    const feature = picker.selectedItems[0]?.feature;
    picker.hide();
    if (feature) onChoose(feature);
  });
  picker.onDidHide(() => picker.dispose());
  picker.show();
}

function itemsOf(store: Store, selected: string | undefined): FeatureItem[] {
  const record = store.record.read();
  const itemOf = (name: string, button: vscode.QuickInputButton): FeatureItem => {
    const feature = store.feature(name);
    const unread = button === ARCHIVE && feature && hasUnread(feature, record);
    return { feature: name, label: `$(${name === selected ? "check" : "blank"}) ${store.titleOf(name)}`, description: unread ? "●" : undefined, buttons: [button] };
  };
  const names = [...store.names].sort((a, b) => store.titleOf(a).localeCompare(store.titleOf(b), "ja"));
  const archived = names.filter((name) => record.片付けた機能.includes(name));
  const current = names.filter((name) => !archived.includes(name));
  const separator: FeatureItem = { label: "終わったもの", kind: vscode.QuickPickItemKind.Separator };
  return [...current.map((name) => itemOf(name, ARCHIVE)), ...(archived.length ? [separator] : []), ...archived.map((name) => itemOf(name, RESTORE))];
}
