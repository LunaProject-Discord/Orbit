import type { Calendar } from "@/lib/calendar/api";
import type { EventForm } from "@/lib/calendar/event-form";

/**
 * 予定を別のカレンダーへ移すときの決まり (サーバーの @orbit/core の eventMoveKeepsInvites と同じ)。
 * Google の同じアカウントの中は Google の移動で移すので、招待・会議の URL がそのまま残る。
 * ほかは移動先に作り直して移動元から消すので、参加者には取り消しと新しい招待が届く。
 */
export function moveKeepsInvites(
  from: Pick<Calendar, "source" | "accountId"> | undefined,
  to: Pick<Calendar, "source" | "accountId"> | undefined,
): boolean {
  return (
    from?.source === "google" &&
    to?.source === "google" &&
    from.accountId !== null &&
    from.accountId === to.accountId
  );
}

/** 移すと参加者に取り消しと新しい招待が届くか (保存の前に確かめる)。 */
export function moveNotifiesAttendees(
  form: Pick<EventForm, "attendees">,
  from: Pick<Calendar, "source" | "accountId"> | undefined,
  to: Pick<Calendar, "source" | "accountId"> | undefined,
): boolean {
  // 参加者の変更は移す前に送るので、保存する内容 (自分を除く参加者) で決める。
  return !moveKeepsInvites(from, to) && form.attendees.list.length > 0;
}
