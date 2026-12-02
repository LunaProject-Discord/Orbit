import type { Calendar } from "@/lib/calendar/api";
import {
  isHiddenAccountHolidays,
  mergeKindOf,
} from "@/lib/calendar/merged-calendars";

/**
 * 新しい予定を入れるカレンダー。
 * 1. 前回追加したカレンダー (lastId) が、書き込めて表示中なら、それ
 * 2. 書き込めるカレンダー (並び順) のうち表示中の先頭、無ければ先頭を選び、そのアカウントに表示中の
 *    既定のカレンダー (Google の primary、Microsoft の既定の予定表、iCloud など CalDAV のサーバーが
 *    知らせる既定) があれば、そちら
 */
export function defaultCalendarFor(
  writable: readonly Pick<
    Calendar,
    "id" | "accountId" | "visible" | "accountDefault"
  >[],
  lastId: string | null = null,
): string | null {
  if (lastId) {
    const last = writable.find((calendar) => calendar.id === lastId);
    if (last?.visible) return last.id;
  }
  const first = writable.find((calendar) => calendar.visible) ?? writable[0];
  if (!first) return null;
  if (first.accountId) {
    const accountDefault = writable.find(
      (calendar) =>
        calendar.accountId === first.accountId &&
        calendar.accountDefault === true &&
        (calendar.visible || !first.visible),
    );
    if (accountDefault) return accountDefault.id;
  }
  return first.id;
}

/**
 * アカウントのカレンダーが 1 つだけ (誕生日・祝日を除く) なら、そのカレンダーをアカウントの既定として扱う
 * (色を選んでいなければアカウントの色で出す。2026-12-02 あおいさん指定)。サービスを問わず、
 * サーバーが既定を知らせないとき (iCloud が返さない場合など) も同じ。変えないカレンダーはそのまま返す。
 */
export function withSoleAccountDefaults<
  T extends Pick<
    Calendar,
    | "accountId"
    | "accountDefault"
    | "source"
    | "birthdays"
    | "holidays"
    | "holidayRegion"
  >,
>(calendars: readonly T[]): T[] {
  const counts = new Map<string, number>();
  const regular = (calendar: T) =>
    calendar.accountId !== null &&
    mergeKindOf(calendar) === null &&
    !isHiddenAccountHolidays(calendar);
  for (const calendar of calendars) {
    if (!regular(calendar)) continue;
    const id = calendar.accountId as string;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return calendars.map((calendar) =>
    regular(calendar) &&
    calendar.accountDefault !== true &&
    counts.get(calendar.accountId as string) === 1
      ? { ...calendar, accountDefault: true }
      : calendar,
  );
}
