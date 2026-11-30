import {
  isEmptyEventSearch,
  matchEventSearch,
  parseEventSearch,
} from "@orbit/core/event-search";
import type { Calendar, CalendarEvent } from "@/lib/calendar/api";
import { mergeKindOf } from "@/lib/calendar/merged-calendars";
import {
  DEFAULT_EVENT_SEARCH_SORT,
  type EventSearchSort,
  eventSearchComparator,
} from "@/lib/calendar/search-sort";

/**
 * 端末内の検索 (2.3)。サーバーに届かないときだけ使う。
 * 書き方はサーバーと同じ (@orbit/core/event-search の parseEventSearch。title: や is:allday なども使える)。
 * 当てはまる予定を sort の順に返す。
 */

export type LocalSearchOptions = {
  /** after: / before: / during: の日付の区切りに使うタイムゾーン。省略すると端末のもの。 */
  timeZone?: string;
  /** カレンダーの、calendar: で指定できる名前。省略すると calendar: には何も当てはまらない。 */
  calendarNames?: (calendarId: string) => readonly string[];
  limit?: number;
};

/**
 * calendar: で指定できる名前 (カレンダーの名前と、誕生日・祝日をまとめた「誕生日」「祝日」)。
 * 画面では誕生日・祝日を 1 つずつにまとめて出すので、その名前でも探せるようにする。
 */
export function calendarSearchNames(
  calendar: Pick<Calendar, "name" | "source" | "birthdays" | "holidays">,
): string[] {
  const kind = mergeKindOf(calendar);
  const merged =
    kind === "birthdays" ? "誕生日" : kind === "holidays" ? "祝日" : null;
  return merged && merged !== calendar.name
    ? [calendar.name, merged]
    : [calendar.name];
}

/** カレンダーの一覧から、calendar: の名前を引く関数を作る。 */
export function calendarNamesOf(
  calendars: Iterable<Calendar>,
): (calendarId: string) => readonly string[] {
  const names = new Map<string, string[]>();
  for (const calendar of calendars) {
    names.set(calendar.id, calendarSearchNames(calendar));
  }
  return (calendarId) => names.get(calendarId) ?? [];
}

export function searchLocal(
  events: Iterable<CalendarEvent>,
  q: string,
  sort: EventSearchSort = DEFAULT_EVENT_SEARCH_SORT,
  options: LocalSearchOptions = {},
): CalendarEvent[] {
  const search = parseEventSearch(q, { grouping: false });
  if (isEmptyEventSearch(search)) return [];
  const context = {
    timeZone:
      options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    calendarNames: options.calendarNames ?? (() => []),
  };
  const found: CalendarEvent[] = [];
  for (const event of events) {
    if (matchEventSearch(search, event, context)) found.push(event);
  }
  found.sort(eventSearchComparator(sort));
  return found.slice(0, options.limit ?? 50);
}
