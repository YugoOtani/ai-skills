/** 開いている1つの画面の、開いている間だけの状態 */
import { Content } from "../../domain/artifacts/screenCatalog";
import { quote } from "../../domain/requests/terminalText";
import { Target } from "./press";
import { placeNameOf, ShownScreen } from "./shownScreen";

export class OpenedScreen {
  /** この画面を開いている間に、本人が書き換えた文。変わった文とみなさない */
  readonly ownTexts: string[] = [];
  /** 既存の処理で選んでいる矢印 */
  arrow = 0;
  /** 足りないものがあるのに「作る」を押したか */
  arePrerequisitesShown = false;
  /** 選んでいる文 */
  target: Target | null = null;
  /** エディタのカーソルが当たる矢印 */
  here: number[] = [];

  /** before は、この画面を開く前に見ていた中身。変わった文は、これと比べる */
  constructor(readonly shown: ShownScreen, public before: Content | undefined) {}

  /** 選んでいる文の場所。選んでいなければ undefined */
  get askedPlace(): string | undefined {
    return this.target ? `${placeNameOf(this.shown)} ${this.target.key}${quote(this.target.text)}` : undefined;
  }
}
