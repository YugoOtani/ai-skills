/** 成果物のJSONを、一覧の行と、見たかどうかを比べる中身に分ける。VS Codeには触らない */

export const SPEC = "仕様";
export const TESTS = "テスト観点";
export const KNOWLEDGE = "前提知識";
export const FLOW = "既存の処理";
export const RELATED = "関連する処理";
export const FRAGILE = "壊しやすいところ";
export const PLAN = "計画";

/** 画面のもとになるJSON。「タスク」は taskify が作る docs/tasks/ のもの */
export type SourceName = "仕様" | "タスク" | "計画";
/** 画面の中身。下に並ぶものがある画面は、名前ごとに分ける */
export type Content = unknown;
export type Children = Record<string, Content>;

export interface Screen {
  name: string;
  source: SourceName;
  hasChildren: boolean;
  /** データから、画面の中身を取り出す */
  contentOf(data: any): Content;
  /** 下に並ぶ場面。短い名を引くのに使う */
  scenesOf?(data: any): any[];
}

/** 一覧とタブに出すだけの名前。変わっても未読にしない */
const SHORT_NAME = "短い名";
const HIDDEN_IN_SPEC = ["決め方", "前提", "根拠", "理由", "捨てた案"];
export const ONBOARDING_PAGES = ["何をする道具か", "前提知識", "用語集", "アプリ以外のファイル", "UML", "ソースファイル"];
const TYPES_GROUP = "型";

const without = (item: object, names: string[]): object => Object.fromEntries(Object.entries(item).filter(([name]) => !names.includes(name)));

const byName = (items: any[], nameKey: string): Children => Object.fromEntries(items.map((item) => [item[nameKey], item]));

const shownStep = (step: any): object => ({ 印: step.印, 変更内容: step.変更内容, 例: (step.例 ?? []).map((example: any) => example.例), なぜ: step.文.map((statement: any) => statement.なぜ) });

/** 行番号やコードは、ほかの断片が変わっただけでもずれるので比べない */
const shownPlace = (place: any): object => without(place, ["開始", "コード", "関係する手順"]);

/** 場面ごとと、型と、図にない変更ごとの中身。空のものは除く */
function planGroups(view: any): Children {
  // 計画の図の場所と断片を、場面、型、図にない変更のどれに属するかで分ける
  const placesOfGroup = planPlacesByGroup(view);
  const stepsOfGroup = (group: string): any[] => view.手順.filter((step: any) => step.まとまり === group);
  const groups = new Set<string>([...Object.keys(placesOfGroup), ...view.手順.map((step: any) => step.まとまり)]);

  // 図の場所も断片もないまとまりを、計画の画面の項目から除く
  const contents = [...groups].map((group) => [group, { 図: (placesOfGroup[group] ?? []).map(shownPlace), 断片: stepsOfGroup(group).map(shownStep) }] as const);
  return Object.fromEntries(contents.filter(([, content]) => content.図.length + content.断片.length > 0));
}

const planPlacesByGroup = (view: any): Record<string, any[]> => ({ [TYPES_GROUP]: view.型, ...Object.fromEntries(view.場面.map((scene: any) => [scene.場面, scene.手順])) });

export const SCREENS: Screen[] = [
  { name: SPEC, source: "仕様", hasChildren: false, contentOf: (spec) => spec.仕様.map((question: object) => without(question, HIDDEN_IN_SPEC)) },
  { name: TESTS, source: "仕様", hasChildren: false, contentOf: (spec) => spec.テスト観点 },
  { name: KNOWLEDGE, source: "タスク", hasChildren: false, contentOf: (tasks) => tasks.前提知識 },
  { name: FLOW, source: "タスク", hasChildren: true, contentOf: (tasks) => byName(tasks.既存の処理.map((scene: object) => without(scene, [SHORT_NAME])), "場面"), scenesOf: (tasks) => tasks.既存の処理 },
  { name: RELATED, source: "タスク", hasChildren: true, contentOf: (tasks) => byName(tasks.関連する処理, "見出し") },
  { name: FRAGILE, source: "タスク", hasChildren: false, contentOf: (tasks) => tasks.壊しやすいところ },
  { name: PLAN, source: "計画", hasChildren: true, contentOf: planGroups, scenesOf: (view) => view.場面 },
];

/** 一覧とタブに出す名前。短い名がなければ、もとの名前 */
export const childLabel = (screen: Screen, data: any, name: string): string =>
  (data && screen.scenesOf?.(data).find((scene) => scene.場面 === name)?.[SHORT_NAME]) ?? name;

/** リポジトリの解説。1ページずつ分ける */
export const onboardingPages = (onboarding: any): Children => Object.fromEntries(ONBOARDING_PAGES.map((page) => [page, onboarding[page]]));

export const isEmpty = (content: Content): boolean => Object.keys(content as object).length === 0;
