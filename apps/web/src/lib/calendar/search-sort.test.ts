import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/lib/calendar/api";
import {
  DEFAULT_EVENT_SEARCH_SORT,
  eventSearchComparator,
  nextEventSearchSort,
} from "@/lib/calendar/search-sort";

function event(id: string, summary: string, startDate: string): CalendarEvent {
  return { id, summary, startDate, startAt: null } as unknown as CalendarEvent;
}

describe("eventSearchComparator", () => {
  const a = event("a", "Beta", "2026-01-02");
  const b = event("b", "alpha", "2026-03-01");
  const c = event("c", "beta", "2025-12-01");
  const ids = (sort: Parameters<typeof eventSearchComparator>[0]) =>
    [a, b, c].sort(eventSearchComparator(sort)).map((e) => e.id);

  it("既定は開始日時の古い順", () => {
    expect(ids(DEFAULT_EVENT_SEARCH_SORT)).toEqual(["c", "a", "b"]);
    expect(ids({ key: "date", order: "desc" })).toEqual(["b", "a", "c"]);
  });

  it("タイトルは大小を無視し、同じタイトルは古い順", () => {
    expect(ids({ key: "title", order: "asc" })).toEqual(["b", "c", "a"]);
    expect(ids({ key: "title", order: "desc" })).toEqual(["c", "a", "b"]);
  });
});

describe("nextEventSearchSort", () => {
  it("同じ見出しは向きを逆に、別の見出しは昇順から", () => {
    expect(nextEventSearchSort(DEFAULT_EVENT_SEARCH_SORT, "date")).toEqual({
      key: "date",
      order: "desc",
    });
    expect(
      nextEventSearchSort({ key: "date", order: "desc" }, "title"),
    ).toEqual({ key: "title", order: "asc" });
  });
});
