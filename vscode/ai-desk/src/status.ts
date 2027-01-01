/** 未作成・未読・古い・問題ありの判定。VS Codeには触らない */
import { isDeepStrictEqual } from "node:util";
import { Comment, commentsOn, hasNewReply, SeenReplies } from "./comments";
import { RecordData } from "./record";
import { Children, Content, FLOW, isEmpty, labelOf, ONBOARDING_PAGES, onboardingPages, PLAN, Screen, SCREENS, TESTS } from "./screens";
import { Answers, Feature, Source } from "./store";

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

export interface Row {
  screen: Screen;
  status: Status;
  children: ChildRow[];
}

/** 画面と、控えの名前。既存の処理は、タスクと同じときに同じ答えから作る */
const NOTE_OF: Record<string, string> = { [TESTS]: TESTS, [FLOW]: "タスク", [PLAN]: PLAN };

export function rowsOf(feature: Feature, record: RecordData): Row[] {
  return SCREENS.map((screen) => rowOf(screen, feature, record)).filter((row) => row !== undefined);
}

export function contentOf(screen: Screen, feature: Feature): Content | undefined {
  const { data } = feature.sources[screen.source];
  return data && screen.contentOf(data);
}

/** 中身が空なら、画面ごと出さない */
function rowOf(screen: Screen, feature: Feature, record: RecordData): Row | undefined {
  const source = feature.sources[screen.source];
  const content = contentOf(screen, feature);
  if (content && isEmpty(content)) return undefined;
  const seen = record.見た中身[feature.name]?.[screen.name];
  const changed = changedAnswers(screen, feature);
  const children = content && screen.hasChildren ? childRows(content as Children, (seen ?? {}) as Children, (name) => labelOf(screen, source.data, name)) : [];
  const replied = (child?: string) => hasNewReply(commentsOn(screen.name, child, children.map((row) => row.name), feature.comments), record.見た返事[feature.name]);
  children.forEach((child) => (child.status.unread ||= replied(child.name)));
  const unread = screen.hasChildren ? children.some((child) => child.status.unread) : isUnread(content, seen) || replied();
  return { screen, children, status: { missing: !source.exists, unread, old: changed.length > 0, problems: source.problems } };
}

function childRows(contents: Children, seen: Children, labelOfChild: (name: string) => string): ChildRow[] {
  const statusOf = (name: string, content: Content): Status => ({ missing: false, unread: isUnread(content, seen[name]), old: false, problems: [] });
  return Object.entries(contents).map(([name, content]) => ({ name, label: labelOfChild(name), status: statusOf(name, content) }));
}

const isUnread = (content: Content | undefined, seen: Content | undefined): boolean => content !== undefined && !isDeepStrictEqual(content, seen);

/** 作ったときの控えと、答えが違う番号。消えた問いも含む */
function changedAnswers(screen: Screen, feature: Feature): string[] {
  const note: Answers = feature.basedOn[NOTE_OF[screen.name]] ?? {};
  const spec = feature.sources.仕様.data;
  if (!spec || !feature.sources[screen.source].exists) return [];
  const answers = new Map<string, string>(spec.仕様.map((question: any) => [question.番号, question.答え]));
  return Object.keys(note).filter((number) => answers.get(number) !== note[number]);
}

export function hasUnread(feature: Feature, record: RecordData): boolean {
  return rowsOf(feature, record).some((row) => row.status.unread) || hasNewReply(feature.comments, record.見た返事[feature.name]);
}

export function pageRows(source: Source, record: RecordData, comments: Comment[], seen: SeenReplies | undefined): ChildRow[] {
  const contents: Children = source.data ? onboardingPages(source.data) : {};
  const statusOf = (page: string): Status => ({ missing: !source.exists, unread: isUnread(contents[page], record.見た解説[page]) || hasNewReply(commentsOn(page, undefined, [], comments), seen), old: false, problems: source.problems });
  return ONBOARDING_PAGES.map((name) => ({ name, label: name, status: statusOf(name) }));
}
