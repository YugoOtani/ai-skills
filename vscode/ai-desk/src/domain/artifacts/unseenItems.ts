/** 一覧の上の丸で知らせる、まだ見ていないもの。VS Codeには触らない */
import { Comment, isNewReply, isOnCode } from "../comments/commentFile";
import { ArtifactStore } from "./artifactStore";
import { hasUnread } from "./screenStatus";

/** 選んでいる機能のほかに、まだ見ていないものがあるか。片付けた機能は数えない */
export function hasOtherUnread(store: ArtifactStore, selected: string | undefined): boolean {
  // 未読を知らせる対象を、選んでいる機能と片付けた機能を除いた、ほかの機能に限る
  const record = store.record.read();
  const others = store.names.filter((name) => name !== selected && !record.片付けた機能.includes(name));

  // 対象の機能のどれかに、まだ見ていない画面か返事があるかを判定する
  return others.flatMap((name) => store.feature(name) ?? []).some((feature) => hasUnread(feature, record));
}

/** コードに付けたコメントへの、まだ見ていない返事 */
export function newCodeReplies(store: ArtifactStore, feature: string | undefined): Comment[] {
  if (feature === undefined) return [];
  const seen = store.record.read().見た返事[feature];
  return store.commentsOf(feature).filter((comment) => isOnCode(comment) && isNewReply(comment, seen));
}
