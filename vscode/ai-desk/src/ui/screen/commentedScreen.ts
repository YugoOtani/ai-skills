/** コメントを付けた文のある画面を探す */
import { isEmpty, ONBOARDING_PAGES, SCREENS } from "../../domain/artifacts/screenCatalog";
import { Comment } from "../../domain/comments/commentFile";
import { ShownContent } from "./shownContent";
import { ArtifactScreen, OnboardingScreen } from "./shownScreen";

/** なくなっていれば、理由を投げる */
export function commentedPage(comment: Comment): OnboardingScreen {
  const { 画面: page } = comment.場所;
  if (!ONBOARDING_PAGES.includes(page)) throw new Error(goneText(page));
  return { kind: "解説", page };
}

/** 画面がなくなっていれば、理由を投げる。項目がなくなっていれば、commentsOn と同じく先頭の項目にする */
export function commentedArtifact(contents: ShownContent, feature: string, { 場所 }: Comment): ArtifactScreen {
  const screen = SCREENS.find((candidate) => candidate.name === 場所.画面);
  const shown: ArtifactScreen = { kind: "成果物", feature, screen: 場所.画面 };
  const content = screen && contents.contentOf(shown);
  if (!screen || (content !== undefined && isEmpty(content))) throw new Error(goneText(場所.画面));
  if (!screen.hasChildren || content === undefined) return shown;
  const names = contents.childNamesOf(shown);
  return { ...shown, child: names.find((name) => name === 場所.項目) ?? names[0] };
}

const goneText = (screen: string): string => `コメントを付けた画面「${screen}」は、もうありません`;
