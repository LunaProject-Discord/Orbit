"use client";

import { cn } from "cn";
import { useMemo } from "react";
import { Temporal } from "temporal-polyfill";
import { AgendaList } from "@/components/calendar/agenda-list";
import { CALENDAR_BRAND, weekdayTone } from "@/components/calendar/colors";
import {
  PAN_TRANSITION,
  PeriodSwipe,
} from "@/components/calendar/period-swipe";
import type { DisplayItem, SelectHandler } from "@/components/calendar/types";
import {
  startOfWeek,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";

/** 1 週の行の高さ (px)。h-12 と同じ。 */
const WEEK_ROW = 48;

/** その月の 1 日を含む週の日曜日。 */
function monthStartWeek(month: Temporal.PlainDate): Temporal.PlainDate {
  return startOfWeek(month.with({ day: 1 }));
}

/** start の週から、end の週の手前までの週の日曜日。 */
function weeksBetween(
  start: Temporal.PlainDate,
  end: Temporal.PlainDate,
): Temporal.PlainDate[] {
  const weeks: Temporal.PlainDate[] = [];
  for (let week = start; Temporal.PlainDate.compare(week, end) < 0; ) {
    weeks.push(week);
    week = week.add({ weeks: 1 });
  }
  return weeks;
}

/**
 * スマホの月の表示。日ごとに予定の色の点を出し、下に選んだ日の予定を並べる。
 * 月の格子は縦に払うと前後の月へ移る (上へ払うと次の月)。前後の月の週も続けて描いておき、
 * 払っている途中も途切れずにつながって見えるようにする (同じ週を 2 度描かない)。
 * 下の予定は、その部分だけでスクロールする。
 */
export function MobileMonth({
  month,
  selected,
  items,
  today,
  holidays,
  selectedKey,
  onSelect,
  onSelectDay,
  onShiftMonth,
}: {
  month: Temporal.PlainDate;
  /** 下に予定を出す日。 */
  selected: Temporal.PlainDate;
  /** 前後の月の分も含めた予定。 */
  items: DisplayItem[];
  today: Temporal.PlainDate;
  holidays: ReadonlySet<string>;
  selectedKey: string | null;
  onSelect: SelectHandler;
  onSelectDay: (day: Temporal.PlainDate) => void;
  onShiftMonth: (direction: 1 | -1) => void;
}) {
  const dots = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of items) {
      for (
        let day = item.local.firstDay;
        Temporal.PlainDate.compare(day, item.local.lastDay) <= 0;
        day = day.add({ days: 1 })
      ) {
        const key = day.toString();
        const list = map.get(key) ?? [];
        list.push(item.color);
        map.set(key, list);
      }
    }
    return map;
  }, [items]);
  const first = month.with({ day: 1 });
  const prevStart = monthStartWeek(first.subtract({ months: 1 }));
  const start = monthStartWeek(first);
  const nextStart = monthStartWeek(first.add({ months: 1 }));
  const afterNext = startOfWeek(
    first.add({ months: 2 }).subtract({ days: 1 }),
  ).add({ weeks: 1 });
  // 前の月だけの週 / この月が始まる週から次の月が始まる週の手前まで / 次の月の週。
  const blocks = [
    weeksBetween(prevStart, start),
    weeksBetween(start, nextStart),
    weeksBetween(nextStart, afterNext),
  ];
  // 見せる高さは、この月の週の数 (最後の週が次の月と重なるときは、その週も含める)。
  const monthEnd = startOfWeek(first.add({ months: 1 }).subtract({ days: 1 }));
  const rows = start.until(monthEnd).days / 7 + 1;

  const week = (sunday: Temporal.PlainDate) => (
    <div key={sunday.toString()} className="grid grid-cols-7 text-center">
      {Array.from({ length: 7 }, (_, index) => {
        const day = sunday.add({ days: index });
        const key = day.toString();
        const outside = day.month !== month.month || day.year !== month.year;
        const isToday = Temporal.PlainDate.compare(day, today) === 0;
        const isSelected = Temporal.PlainDate.compare(day, selected) === 0;
        const weekday = weekdayIndex(day);
        return (
          <button
            key={key}
            type="button"
            data-calendar-day={key}
            onClick={() => onSelectDay(day)}
            aria-label={`${day.month}月${day.day}日`}
            className="flex h-12 flex-col items-center gap-1 pt-1"
          >
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-sm tabular-nums",
                weekday === 0 || weekday === 6 || holidays.has(key)
                  ? weekdayTone(weekday, holidays.has(key))
                  : "text-foreground",
                outside && "text-muted-foreground/50!",
                isSelected && !isToday && "bg-muted",
                isToday && "font-semibold text-white!",
              )}
              style={isToday ? { background: CALENDAR_BRAND } : undefined}
            >
              {day.day}
            </span>
            <span className="flex gap-0.5">
              {!outside &&
                (dots.get(key) ?? []).slice(0, 3).map((color, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: 同じ色が並ぶので位置で見分ける
                    key={index}
                    className="size-1.5 rounded-full"
                    style={{ background: color }}
                  />
                ))}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7 px-2 text-center text-xs">
        {WEEKDAY_LABELS.map((label, index) => (
          <span key={label} className={cn("py-1.5", weekdayTone(index))}>
            {label}
          </span>
        ))}
      </div>
      <PeriodSwipe
        axis="y"
        className="shrink-0 px-2"
        resetKey={month.toString()}
        onShift={onShiftMonth}
      >
        {/* 月によって週の数が変わるときは、高さをなめらかに変える。 */}
        <div
          className="transition-[height] duration-200 ease-out motion-reduce:transition-none"
          style={{ height: rows * WEEK_ROW }}
        >
          <div
            className={PAN_TRANSITION}
            style={{
              transform: `translateY(calc(${-blocks[0].length * WEEK_ROW}px + var(--pan, 0px)))`,
            }}
          >
            <div data-pan-prev="">{blocks[0].map(week)}</div>
            <div data-pan-current="">{blocks[1].map(week)}</div>
            <div>{blocks[2].map(week)}</div>
          </div>
        </div>
      </PeriodSwipe>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto border-t">
        <AgendaList
          compact
          items={items}
          from={selected}
          to={selected.add({ days: 1 })}
          today={today}
          holidays={holidays}
          selectedKey={selectedKey}
          emptyLabel="予定はありません。"
          emptyAtTop
          onSelect={onSelect}
        />
      </div>
    </div>
  );
}
