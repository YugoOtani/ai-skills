/** plan-impl の review.py view が返す形。キーは plan.json に合わせて日本語にしている */

/** 種類、行番号、中身。種類は "+" "-" " "。"@" は離れた場所の区切り */
export type DiffLine = [kind: string, line: number, text: string];

export interface ChangedFile {
  ファイル: string;
  行: DiffLine[];
}

export interface Statement {
  ファイル: string;
  /** 断片を当てたあとのファイルでの [開始, 終了]。1始まり */
  行: [number, number];
  文: string;
  なぜ: string;
  もと?: string[];
}

/** 断片が足したwhatコメントと、その例 */
export interface StepExample {
  ファイル: string;
  行: [number, number];
  what: string;
  例: string;
}

export interface Step {
  番号: number;
  変更内容: string;
  仕様: string[];
  前提: string[];
  /** この断片が書き換える行やファイルを作る断片の、変更内容。古いスキルの review.py は出さない */
  先に当てる?: string[];
  /** 例を付けない版のスキルで作った計画にはない */
  例?: StepExample[];
  文: Statement[];
  ファイル: ChangedFile[];
  印: string;
  コミット: string;
  まとまり: string;
}

export interface PlanPlace {
  ファイル: string;
  先頭: string;
  開始: number;
  コード: string[];
  関係する手順: number[];
}

export interface TypePlace extends PlanPlace {
  名前: string;
  説明: string;
}

export interface Call extends PlanPlace {
  から: string;
  へ: string;
  すること: string;
  型?: string[];
}

export interface Scene {
  場面: string;
  短い名?: string;
  登場: string[];
  手順: Call[];
}

export interface PlanView {
  機能: string;
  作業場所: string;
  リポジトリ: string;
  手順: Step[];
  型: TypePlace[];
  場面: Scene[];
  仕様: Record<string, [question: string, answer: string]>;
  図の問題: string[];
  /** 採用済みの断片の印 */
  採用: string[];
}

/** 差分の右側で、最初に変わる行 */
export function firstChangedLine(file: ChangedFile): number {
  const firstOf = (wanted: string) => file.行.find(([kind]) => kind === wanted)?.[1];
  return firstOf("+") ?? firstOf(" ") ?? 1;
}
