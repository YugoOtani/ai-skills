/** 書き換えを保存したあとの、記録とコメントの直し。VS Codeには触らない */
import { isDeepStrictEqual } from "node:util";
import { ArtifactStore } from "../artifacts/artifactStore";
import { Children, onboardingPages, Screen, SCREENS } from "../artifacts/screenCatalog";
import { withoutTerms } from "../code/codeRemarks";
import { REPOSITORY } from "../requests/terminalText";
import { readJson, writeJson } from "../shared/jsonFile";
import { EditTarget } from "./textEdit";
import { applyChange, TextChange } from "./textPath";

export function followEdit(store: ArtifactStore, target: EditTarget, change: TextChange): void {
  keepSeen(store, target, change);
  if (target.screen !== undefined) moveCommentedTexts(store, target.feature ?? REPOSITORY, target.screen, change);
}

// ---- 見た中身 ----
/** 自分で直した文は、未読にしない。まだ見ていなかった画面は、未読のまま残す */
function keepSeen(store: ArtifactStore, { source, feature }: EditTarget, change: TextChange): void {
  const before = source === "解説" ? store.onboarding.data : store.feature(feature!)?.sources[source].data;
  const after = structuredClone(before);
  if (!before || applyChange(after, change).kind !== "できた") return;
  if (source === "解説") keepPagesSeen(store, before, after);
  else SCREENS.filter((screen) => screen.source === source).forEach((screen) => keepScreenSeen(store, feature!, screen, before, after));
}

function keepPagesSeen(store: ArtifactStore, before: any, after: any): void {
  const [old, now] = [onboardingPages(before), onboardingPages(after)];
  const changed = sameNames(old, store.record.read().見た解説).filter((page) => !isDeepStrictEqual(old[page], now[page]));
  changed.forEach((page) => store.record.markPageSeen(page, now[page]));
}

function keepScreenSeen(store: ArtifactStore, feature: string, screen: Screen, before: any, after: any): void {
  const [old, now] = [screen.contentOf(before), screen.contentOf(after)];
  const seen = store.record.read().見た中身[feature]?.[screen.name];
  if (seen === undefined || isDeepStrictEqual(old, now)) return;
  if (screen.hasChildren) sameNames(old as Children, seen as Children).forEach((child) => store.record.markChildSeen(feature, screen.name, child, now as Children));
  else if (isDeepStrictEqual(old, seen)) store.record.markSeen(feature, screen.name, now);
}

const sameNames = (contents: Children, seen: Children): string[] => Object.keys(contents).filter((name) => isDeepStrictEqual(contents[name], seen[name]));

// ---- コメントと残した質問 ----
/** その文に付いたコメントと残した質問が、行き先を見失わないようにする */
function moveCommentedTexts(store: ArtifactStore, name: string, screen: string, { before, after }: TextChange): void {
  const text = shownText(after);
  const isLost = (commented: unknown) => typeof commented === "string" && bare(before).includes(bare(commented)) && !bare(after).includes(bare(commented));
  rewriteItems(store.files.commentsFile(name), (comment) => (comment?.場所?.画面 === screen && isLost(comment.場所.文) ? { ...comment, 場所: { ...comment.場所, 文: text } } : comment));
  rewriteItems(store.files.notesFile(name), (note) => (String(note?.場所).startsWith(screen) && isLost(note.文) ? { ...note, 文: text } : note));
}

/** 画面に出る文。用語とコードの印を外す */
const shownText = (text: string): string => withoutTerms(text).replace(/`/g, "");
const bare = (text: string): string => shownText(text).replace(/\s/g, "");

/** 変わるものがなければ書かない */
function rewriteItems(file: string, rewrite: (item: any) => any): void {
  const items = readItems(file);
  const rewritten = items.map(rewrite);
  if (!isDeepStrictEqual(items, rewritten)) writeJson(file, rewritten);
}

/** 壊れたファイルには触らないように、空とみなす */
function readItems(file: string): unknown[] {
  try {
    const items = readJson(file);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}
