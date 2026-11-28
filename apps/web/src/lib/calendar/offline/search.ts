import type { CalendarEvent } from "@/lib/calendar/api";
import {
  DEFAULT_EVENT_SEARCH_SORT,
  type EventSearchSort,
  eventSearchComparator,
} from "@/lib/calendar/search-sort";

/**
 * 端末内の検索 (2.3)。サーバーに届かないときだけ使う。
 * 題名・場所・メモに、空白で区切った語がすべて含まれる予定を、sort の順に返す。
 * 正規化は全角半角 (NFKC) と小文字化だけなので、サーバーの索引とは結果が少し違い得る。
 */

export function normalizeText(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

export function searchLocal(
  events: Iterable<CalendarEvent>,
  q: string,
  sort: EventSearchSort = DEFAULT_EVENT_SEARCH_SORT,
  limit = 50,
): CalendarEvent[] {
  const terms = normalizeText(q).split(/\s+/).filter(Boolean).slice(0, 10);
  if (terms.length === 0) return [];
  const found: CalendarEvent[] = [];
  for (const event of events) {
    const doc = normalizeText(
      [event.summary, event.location, event.description]
        .filter((value): value is string => Boolean(value))
        .join("\n"),
    );
    if (terms.every((term) => doc.includes(term))) found.push(event);
  }
  found.sort(eventSearchComparator(sort));
  return found.slice(0, limit);
}
