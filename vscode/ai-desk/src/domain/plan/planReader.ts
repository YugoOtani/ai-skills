/** 計画の中で、今どこを読んでいるか。VS Codeには触らない */
import { PlanPlace, PlanView, Step } from "./planView";

export const TYPES = "型";
export const REST = "図にない変更";

export class PlanReader {
  tab = "";
  placeIndex = 0;
  file = "";
  private key = "";

  constructor(private view: PlanView) {
    this.goTo(view.手順[0]);
  }

  get tabs(): string[] {
    // 計画を、型、場面、図にない変更の順に読めるようにする。型と図にない変更は、中身があるときだけ加える
    const types = this.view.型.length ? [TYPES] : [];
    const scenes = this.view.場面.map((scene) => scene.場面);
    const rest = this.view.手順.some((step) => step.まとまり === REST) ? [REST] : [];
    return [...types, ...scenes, ...rest];
  }

  get step(): Step {
    return this.view.手順.find((step) => step.印 === this.key) ?? this.view.手順[0];
  }

  get place(): PlanPlace | undefined {
    return this.placesOf(this.tab)[this.placeIndex];
  }

  /** 図の下に並べる断片。選んだ場所に入るものか、図にないもの */
  get listed(): Step[] {
    return this.tab === REST ? this.view.手順.filter((step) => step.まとまり === REST) : this.stepsIn(this.place);
  }

  goTo(step: Step): void {
    this.key = step.印;
    this.followStep();
    this.file = this.firstFile;
  }

  /** 読む順に進む。端では動かず、false を返す */
  move(offset: number): boolean {
    // 計画の最初の断片より前と、最後の断片より後ろへは移らない
    const step = this.view.手順[this.view.手順.indexOf(this.step) + offset];
    if (!step) return false;

    // 読んでいる断片を、移った先の断片に替える
    this.goTo(step);
    return true;
  }

  /** 場所を選ぶ。断片が入らない場所なら、false を返す */
  selectPlace(index: number): boolean {
    this.placeIndex = index;
    return this.openFirst(this.listed);
  }

  selectTab(tab: string): boolean {
    // 計画の画面で開いたタブで、断片が関わる最初の場所を選ぶ。断片が関わる場所がなければ、先頭の場所を選ぶ
    const changed = tab === REST ? -1 : this.placesOf(tab).findIndex((place) => place.関係する手順.length > 0);
    this.tab = tab;
    this.placeIndex = Math.max(changed, 0);

    // 計画の図で選んだ場所に関わる断片を、読んでいる断片にする
    return this.openFirst(this.listed);
  }

  /** 計画が新しくなったら、同じ変更内容の断片を探して続ける。読んでいる所が変わっていなければ、何も動かさない */
  replaceView(view: PlanView): void {
    // 読んでいる断片と図の場所が、新しい計画にも残っているかを確かめる
    const { step } = this;
    const isStill = this.isSameSpotIn(view);

    // 新しい計画に替える。読んでいる断片か場所がなくなっていれば、一番近い断片へ移る
    this.view = view;
    if (!isStill) this.goTo(closestStep(view, step));
  }

  private isSameSpotIn(view: PlanView): boolean {
    // 新しい計画の図でも、読んでいた位置の矢印か型が、同じコードを指しているかを確かめる
    const next = new PlanReader(view);
    const isSamePlace = next.tabs.includes(this.tab) && next.placesOf(this.tab)[this.placeIndex]?.先頭 === this.place?.先頭;

    // 場所も読んでいる断片も残っていれば、読んでいる所は変わっていないとみなす
    return isSamePlace && view.手順.some((step) => step.印 === this.step.印);
  }

  /** 選んだ場所のファイルを先に見せる。断片がそこを変えていなければ、先頭のファイル */
  private get firstFile(): string {
    const files = this.step.ファイル.map((file) => file.ファイル);
    return files.find((file) => file === this.place?.ファイル) ?? files[0];
  }

  private openFirst(steps: Step[]): boolean {
    // 計画の図で選んだ場所に断片が関わらなければ、読んでいる断片を変えない
    if (!steps.length) return false;

    // 読んでいる断片が選んだ場所にも関われば読み続け、関わらなければその場所の最初の断片を読む
    const next = steps.includes(this.step) ? this.step : steps[0];
    this.key = next.印;
    this.file = this.firstFile;
    return true;
  }

  /** 計画の画面のタブと図の場所を、読んでいる断片に合わせる */
  private followStep(): void {
    // 読んでいる断片が今のタブになければ、その断片が最初に出てくるタブへ移る
    if (!this.holdsStep(this.tab)) this.tab = this.tabs.find((tab) => this.holdsStep(tab)) ?? this.tabs[0];

    // 読んでいる断片が今の場所に関わらなければ、その断片が関わる最初の場所を選ぶ
    if (!this.listed.includes(this.step)) this.placeIndex = this.placesOf(this.tab).findIndex((place) => this.stepsIn(place).includes(this.step));
  }

  private holdsStep(tab: string): boolean {
    if (!this.tabs.includes(tab)) return false;
    if (tab === REST) return this.step.まとまり === REST;
    return this.placesOf(tab).some((place) => this.stepsIn(place).includes(this.step));
  }

  private placesOf(tab: string): PlanPlace[] {
    return tab === TYPES ? this.view.型 : (this.view.場面.find((scene) => scene.場面 === tab)?.手順 ?? []);
  }

  private stepsIn(place: PlanPlace | undefined): Step[] {
    return this.view.手順.filter((step) => place?.関係する手順.includes(step.番号));
  }
}

/** 同じ変更内容の断片。なければ、番号が同じところ */
function closestStep(view: PlanView, { 変更内容, 番号 }: Step): Step {
  const lastIndex = view.手順.length - 1;
  return view.手順.find((step) => step.変更内容 === 変更内容) ?? view.手順[Math.min(番号 - 1, lastIndex)];
}
