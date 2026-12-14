import { Temporal } from "temporal-polyfill";
import type { DisplayItem } from "@/components/calendar/types";
import { showsInAllDayRow } from "@/lib/calendar/dates";

/** 日ごとの予定の点。終日と 24 時間以上の予定は横長 (long)。 */
export type DayDot = { color: string; long: boolean };

/**
 * 予定を日 (YYYY-MM-DD) ごとの点にする。終日と 24 時間以上の予定は横長の印、時刻付きの予定は丸
 * (終日を先に)。スマホの月の表示とサイドバーの小さな月のカレンダーで使う。
 */
export function dayDots(items: readonly DisplayItem[]): Map<string, DayDot[]> {
  const map = new Map<string, DayDot[]>();
  for (const item of items) {
    const long = showsInAllDayRow(item.local);
    // 24 時間より短い時刻付きの予定は、日をまたいでも始まる日だけに丸を付ける (月の表示と同じ)。
    const lastDay = long ? item.local.lastDay : item.local.firstDay;
    for (
      let day = item.local.firstDay;
      Temporal.PlainDate.compare(day, lastDay) <= 0;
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
