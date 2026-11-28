import type { CalendarEvent } from "@/lib/calendar/api";

/** 予定の検索結果の並び順。サーバー (apps/api の /events/search) と同じ決まりで並べる。 */
export type EventSearchSortKey = "date" | "title";
export type EventSearchSort = {
  key: EventSearchSortKey;
  order: "asc" | "desc";
};

/** 標準の並び順 (古い順)。 */
export const DEFAULT_EVENT_SEARCH_SORT: EventSearchSort = {
  key: "date",
  order: "asc",
};

/**
 * 見出しを押したあとの並び順。同じ見出しなら向きを逆に、別の見出しなら日時は古い順、
 * タイトルは昇順から始める (Mail の一覧の見出しと同じ動き)。
 */
export function nextEventSearchSort(
  current: EventSearchSort,
  key: EventSearchSortKey,
): EventSearchSort {
  if (current.key === key) {
    return { key, order: current.order === "asc" ? "desc" : "asc" };
  }
  return { key, order: "asc" };
}

function startOf(event: CalendarEvent): number {
  if (event.startAt) return Date.parse(event.startAt);
  if (event.startDate) return Date.parse(`${event.startDate}T00:00:00Z`);
  return 0;
}

/** 文字コード順で比べる (サーバーの照合順序 "C" に合わせる)。 */
function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  const left = Array.from(a);
  const right = Array.from(b);
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const x = left[i]?.codePointAt(0) ?? 0;
    const y = right[i]?.codePointAt(0) ?? 0;
    if (x !== y) return x - y;
  }
  return left.length - right.length;
}

function compareIds(a: CalendarEvent, b: CalendarEvent): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 並び順で比べる関数。a が b より後ろなら正。
 * タイトルが同じ予定は、向きにかかわらず開始日時の古い順に並べる。
 */
export function eventSearchComparator(
  sort: EventSearchSort,
): (a: CalendarEvent, b: CalendarEvent) => number {
  const sign = sort.order === "asc" ? 1 : -1;
  if (sort.key === "title") {
    return (a, b) =>
      sign *
        compareCodePoints(
          (a.summary ?? "").toLowerCase(),
          (b.summary ?? "").toLowerCase(),
        ) ||
      startOf(a) - startOf(b) ||
      compareIds(a, b);
  }
  return (a, b) => sign * (startOf(a) - startOf(b)) || sign * compareIds(a, b);
}
