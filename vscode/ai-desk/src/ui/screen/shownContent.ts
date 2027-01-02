/** 画面に出す中身を、成果物と記録から取り出す */
import { ArtifactStore, MISSING, Source } from "../../domain/artifacts/artifactStore";
import { Children, Content, FLOW, onboardingPages, RELATED } from "../../domain/artifacts/screenCatalog";
import { screenContent } from "../../domain/artifacts/screenStatus";
import { CodePlace, parsePlace } from "../../domain/code/codePlace";
import { ArtifactScreen, screenOf, ShownScreen } from "./shownScreen";

export class ShownContent {
  constructor(private readonly store: ArtifactStore) {}

  sourceOf(shown: ShownScreen): Source {
    if (shown.kind === "依頼") return MISSING;
    if (shown.kind === "解説") return this.store.onboarding;
    return this.store.feature(shown.feature)?.sources[screenOf(shown.screen).source] ?? MISSING;
  }

  contentOf(shown: ShownScreen): Content | undefined {
    if (shown.kind === "依頼") return undefined;
    if (shown.kind === "解説") return this.store.onboarding.data && onboardingPages(this.store.onboarding.data)[shown.page];
    const content = this.wholeContentOf(shown);
    return shown.child === undefined ? content : (content as Children | undefined)?.[shown.child];
  }

  /** 前に見たときの中身 */
  seenContentOf(shown: ShownScreen): Content | undefined {
    const record = this.store.record.read();
    if (shown.kind === "依頼") return undefined;
    if (shown.kind === "解説") return record.見た解説[shown.page];
    const seen = record.見た中身[shown.feature]?.[shown.screen];
    return shown.child === undefined ? seen : (seen as Children | undefined)?.[shown.child];
  }

  /** 今の中身を見たことにする。中身がなければ、false を返す */
  markSeen(shown: ShownScreen): boolean {
    const content = this.contentOf(shown);
    if (content === undefined || shown.kind === "依頼") return false;
    if (shown.kind === "解説") this.store.record.markPageSeen(shown.page, content);
    else if (shown.child === undefined) this.store.record.markSeen(shown.feature, shown.screen, content);
    else this.store.record.markChildSeen(shown.feature, shown.screen, shown.child, this.wholeContentOf(shown) as Children);
    return true;
  }

  /** 画面の下に並ぶ項目の名前 */
  childNamesOf(shown: ArtifactScreen): string[] {
    return Object.keys(this.wholeContentOf(shown) ?? {});
  }

  /** 開いている既存の処理の場面 */
  sceneOf(shown: ArtifactScreen): any {
    return this.sourceOf(shown).data.既存の処理.find((scene: any) => scene.場面 === shown.child);
  }

  /** 開いている場面や処理が指すコード。コードを指さない画面なら undefined */
  codePlacesOf(shown: ArtifactScreen): CodePlace[] | undefined {
    const item: any = this.contentOf(shown);
    const codes: any[] | undefined = { [FLOW]: item?.手順, [RELATED]: item && [item] }[shown.screen];
    return codes?.flatMap((code) => parsePlace(code.場所) ?? []);
  }

  /** 項目で分ける前の、画面全体の中身 */
  private wholeContentOf({ feature: name, screen }: ArtifactScreen): Content | undefined {
    const feature = this.store.feature(name);
    return feature && screenContent(screenOf(screen), feature);
  }
}
