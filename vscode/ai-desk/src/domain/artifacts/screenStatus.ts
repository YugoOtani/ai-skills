/** 未作成・未読・古い・問題ありの判定。VS Codeには触らない */
import { isDeepStrictEqual } from "node:util";
import { Comment, commentsOn, hasNewReply, SeenReplies } from "../comments/commentFile";
import { Answers, Feature, Source } from "./artifactStore";
import { childLabel, Children, Content, FLOW, isEmpty, ONBOARDING_PAGES, onboardingPages, PLAN, Screen, SCREENS, TESTS } from "./screenCatalog";
import { RecordData } from "./seenRecord";

export interface Status {
  missing: boolean;
  unread: boolean;
  old: boolean;
  problems: string[];
}

export interface ChildRow {
  /** 記録やコメントと照らし合わせる名前 */
  name: string;
  /** 一覧に出す名前 */
  label: string;
  status: Status;
}

export interface ScreenRow {
  screen: Screen;
  status: Status;
  children: ChildRow[];
}

/** 画面と、控えの名前。既存の処理は、タスクと同じときに同じ答えから作る */
const BASED_ON_NAMES: Record<string, string> = { [TESTS]: TESTS, [FLOW]: "タスク", [PLAN]: PLAN };

// ---- 機能の画面 ----
/** 中身が空の画面は出さない */
export function rowsOf(feature: Feature, record: RecordData): ScreenRow[] {
  const isShown = (screen: Screen): boolean => {
    const content = screenContent(screen, feature);
    return !content || !isEmpty(content);
  };
  return SCREENS.filter(isShown).map((screen) => rowOf(screen, feature, record));
}

export function screenContent(screen: Screen, feature: Feature): Content | undefined {
  const { data } = feature.sources[screen.source];
  return data && screen.contentOf(data);
}

export function hasUnread(feature: Feature, record: RecordData): boolean {
  return rowsOf(feature, record).some((row) => row.status.unread) || hasNewReply(feature.comments, record.見た返事[feature.name]);
}

function rowOf(screen: Screen, feature: Feature, record: RecordData): ScreenRow {
  // 下に項目が並ぶ画面は、未読の項目が1つでもあれば未読とする。項目のない画面は、画面の中身と返事で未読を決める
  const { exists, problems } = feature.sources[screen.source];
  const children = childRows(screen, feature, record);
  const unread = screen.hasChildren ? children.some((child) => child.status.unread) : isScreenUnread(screen, feature, record);

  // 画面に、未作成・未読・古い・問題ありの状態を付ける
  return { screen, children, status: { missing: !exists, unread, old: hasChangedAnswer(screen, feature), problems } };
}

function childRows(screen: Screen, feature: Feature, record: RecordData): ChildRow[] {
  // 左の一覧で画面の行の下に並ぶ項目ごとに、今の中身と、利用者が前に見た中身を用意する
  const contents = screen.hasChildren ? ((screenContent(screen, feature) ?? {}) as Children) : {};
  const seen = (record.見た中身[feature.name]?.[screen.name] ?? {}) as Children;
  const names = Object.keys(contents);

  // 中身が変わった項目と、まだ見ていない返事がある項目を、未読とする
  const isChildUnread = (name: string) => isUnread(contents[name], seen[name]) || hasNewReply(commentsOn(screen.name, name, names, feature.comments), record.見た返事[feature.name]);

  // 項目に、一覧に出す名前と未読の状態を付ける
  return names.map((name) => ({
    name,
    label: childLabel(screen, feature.sources[screen.source].data, name),
    status: { missing: false, unread: isChildUnread(name), old: false, problems: [] },
  }));
}

function isScreenUnread(screen: Screen, feature: Feature, record: RecordData): boolean {
  const isContentUnread = isUnread(screenContent(screen, feature), record.見た中身[feature.name]?.[screen.name]);
  return isContentUnread || hasNewReply(commentsOn(screen.name, undefined, [], feature.comments), record.見た返事[feature.name]);
}

const isUnread = (content: Content | undefined, seen: Content | undefined): boolean => content !== undefined && !isDeepStrictEqual(content, seen);

/** 作ったときの控えと、今の答えが違うか。問いが消えたときも含む */
function hasChangedAnswer(screen: Screen, feature: Feature): boolean {
  // 仕様か、画面のもとになる成果物がなければ、画面を古いとみなさない
  const basedOn: Answers = feature.basedOn[BASED_ON_NAMES[screen.name]] ?? {};
  const spec = feature.sources.仕様.data;
  if (!spec || !feature.sources[screen.source].exists) return false;

  // 成果物を作ったときに使った仕様の答えが、1つでも変わっていれば、画面を古いとみなす
  const answers = new Map<string, string>(spec.仕様.map((question: any) => [question.番号, question.答え]));
  return Object.keys(basedOn).some((number) => answers.get(number) !== basedOn[number]);
}

// ---- リポジトリの解説 ----
export function pageRows(source: Source, record: RecordData, comments: Comment[], seen: SeenReplies | undefined): ChildRow[] {
  // 中身が変わったページと、まだ見ていない返事があるページを、未読とする
  const contents: Children = source.data ? onboardingPages(source.data) : {};
  const isPageUnread = (page: string) => isUnread(contents[page], record.見た解説[page]) || hasNewReply(commentsOn(page, undefined, [], comments), seen);

  // リポジトリの解説の全ページに、未作成・未読・問題ありの状態を付ける
  return ONBOARDING_PAGES.map((name) => ({ name, label: name, status: { missing: !source.exists, unread: isPageUnread(name), old: false, problems: source.problems } }));
}
