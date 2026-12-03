import { Temporal } from "temporal-polyfill";
import type { DisplayItem } from "@/components/calendar/types";
import { showsInAllDayRow } from "@/lib/calendar/dates";

/** 日ごとの予定の点。終日・日をまたぐ予定は横長 (long)。 */
export type DayDot = { color: string; long: boolean };

/**
 * 予定を日 (YYYY-MM-DD) ごとの点にする。終日・日をまたぐ予定は横長の印、時刻付きの予定は丸
 * (終日を先に)。スマホの月の表示とサイドバーの小さな月のカレンダーで使う。
 */
export function dayDots(items: readonly DisplayItem[]): Map<string, DayDot[]> {
  const map = new Map<string, DayDot[]>();
  for (const item of items) {
    const long =
      showsInAllDayRow(item.local) ||
      Temporal.PlainDate.compare(item.local.firstDay, item.local.lastDay) !== 0;
    for (
      let day = item.local.firstDay;
      Temporal.PlainDate.compare(day, item.local.lastDay) <= 0;
      day = day.add({ days: 1 })
    ) {
      const key = day.toString();
      const list = map.get(key) ?? [];
      list.push({ color: item.color, long });
      map.set(key, list);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => Number(b.long) - Number(a.long));
  }
  return map;
}
