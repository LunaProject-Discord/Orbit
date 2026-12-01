import type { SenderBrandListStatus } from "@orbit/core/sender-brands";
import { type DateStyle, formatFullDate } from "@/lib/format";

/** なりすましの判定に使う組織の一覧の状態を文にする。 */
export function senderBrandListText(
  status: SenderBrandListStatus,
  dateStyle?: DateStyle,
): string {
  const reason = status.lastError;
  if (status.source === "builtin") {
    const using = `判定には、サーバーに組み込まれた一覧 (${status.count} 件) を使っています。`;
    if (!status.updates) {
      return `${using}このサーバーは、新しい一覧を取得しない設定です。`;
    }
    return reason
      ? `${using}新しい一覧は取得できていません。理由: ${reason}`
      : `${using}新しい一覧は、まだ取得できていません。`;
  }
  const fetched = status.fetchedAt
    ? `、最終更新: ${formatFullDate(status.fetchedAt, dateStyle)}`
    : "";
  const using = `判定には、サーバーが取得した一覧 (${status.count} 件${fetched}) を使っています。`;
  return reason
    ? `${using}その後の更新は取得できていません。理由: ${reason}`
    : using;
}
