import { describe, expect, it } from "vitest";
import { dayDots } from "@/components/calendar/day-dots";
import type { DisplayItem } from "@/components/calendar/types";
import { type LocalOccurrence, toLocal } from "@/lib/calendar/dates";

const TZ = "Asia/Tokyo";

function item(fields: Record<string, unknown>): DisplayItem {
  const local = toLocal(
    fields as unknown as LocalOccurrence["occurrence"],
    TZ,
  ) as LocalOccurrence;
  return { key: "k", local, color: "#f00" } as unknown as DisplayItem;
}

describe("dayDots", () => {
  it("24 時間より短い日またぎの予定は始まる日だけに丸", () => {
    const map = dayDots([
      item({
        allDay: false,
        startAt: "2026-12-14T14:00:00Z",
        endAt: "2026-12-14T17:00:00Z",
      }),
    ]);
    expect(map.get("2026-12-14")).toEqual([{ color: "#f00", long: false }]);
    expect(map.has("2026-12-15")).toBe(false);
  });

  it("24 時間以上の時刻付きの予定と終日の予定は日ごとに横長", () => {
    const map = dayDots([
      item({
        allDay: false,
        startAt: "2026-12-14T14:00:00Z",
        endAt: "2026-12-15T14:00:00Z",
      }),
      item({ allDay: true, startDate: "2026-12-20", endDate: "2026-12-22" }),
    ]);
    expect(map.get("2026-12-15")).toEqual([{ color: "#f00", long: true }]);
    expect(map.get("2026-12-21")).toEqual([{ color: "#f00", long: true }]);
    expect(map.has("2026-12-22")).toBe(false);
  });
});
