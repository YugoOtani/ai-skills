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
  // 書き換える前と後の、成果物の中身を用意する。書き換える文が成果物になければ、見た記録を変えない
  const before = source === "解説" ? store.onboarding.data : store.feature(feature!)?.sources[source].data;
  const after = structuredClone(before);
  if (!before || applyChange(after, change).kind !== "できた") return;

  // 本人が書き換えた成果物の画面のうち、すでに見ていた画面を、見た状態のままにする
  if (source === "解説") keepPagesSeen(store, before, after);
  else SCREENS.filter((screen) => screen.source === source).forEach((screen) => keepScreenSeen(store, feature!, screen, before, after));
}

function keepPagesSeen(store: ArtifactStore, before: any, after: any): void {
  // すでに見ていたページのうち、本人の書き換えで中身が変わったページに絞る
  const [old, now] = [onboardingPages(before), onboardingPages(after)];
  const changed = sameNames(old, store.record.read().見た解説).filter((page) => !isDeepStrictEqual(old[page], now[page]));

  // 本人が書き換えたページを、見た状態のままにする
  changed.forEach((page) => store.record.markPageSeen(page, now[page]));
}

function keepScreenSeen(store: ArtifactStore, feature: string, screen: Screen, before: any, after: any): void {
  // 一度も見ていない画面と、書き換えで中身が変わらない画面では、見た記録を変えない
  const [old, now] = [screen.contentOf(before), screen.contentOf(after)];
  const seen = store.record.read().見た中身[feature]?.[screen.name];
  if (seen === undefined || isDeepStrictEqual(old, now)) return;

  // すでに見ていた画面や項目を、書き換え後の中身でも見た状態のままにする
  if (screen.hasChildren) sameNames(old as Children, seen as Children).forEach((child) => store.record.markChildSeen(feature, screen.name, child, now as Children));
  else if (isDeepStrictEqual(old, seen)) store.record.markSeen(feature, screen.name, now);
}

const sameNames = (contents: Children, seen: Children): string[] => Object.keys(contents).filter((name) => isDeepStrictEqual(contents[name], seen[name]));

// ---- コメントと残した質問 ----
/** その文に付いたコメントと残した質問が、行き先を見失わないようにする */
function moveCommentedTexts(store: ArtifactStore, name: string, screen: string, { before, after }: TextChange): void {
  // 書き換えによって、付けた文が画面から消えるコメントと質問を見分ける
  const text = shownText(after);
  const isLost = (commented: unknown) => typeof commented === "string" && bare(before).includes(bare(commented)) && !bare(after).includes(bare(commented));

  // 付けた文が消えるコメントと残した質問を、書き換え後の文に付け替える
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
