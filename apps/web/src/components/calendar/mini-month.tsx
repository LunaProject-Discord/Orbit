"use client";

import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Temporal } from "temporal-polyfill";
import { CALENDAR_BRAND, weekdayTone } from "@/components/calendar/colors";
import type { DayDot } from "@/components/calendar/day-dots";
import { Button } from "@/components/ui/button";
import {
  daysBetween,
  viewRange,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";

/**
 * サイドバーの小さな月のカレンダー。表示中の期間に背景を付け、予定のある日に予定の色の点を
 * 付ける (スマホの月の表示と同じ点を小さくしたもの)。
 */
export function MiniMonth({
  today,
  selected,
  selectedRange,
  dots,
  onMonthChange,
  onSelect,
}: {
  today: Temporal.PlainDate;
  selected: Temporal.PlainDate;
  /** 表示中の期間 [from, to)。 */
  selectedRange: { from: Temporal.PlainDate; to: Temporal.PlainDate };
  /** 日 (YYYY-MM-DD) ごとの予定の点。 */
  dots: ReadonlyMap<string, readonly DayDot[]>;
  /** 出す月が変わった (その月の予定を読むため)。 */
  onMonthChange?: (month: Temporal.PlainDate) => void;
  onSelect: (date: Temporal.PlainDate) => void;
}) {
  const [month, setMonth] = useState(() => selected.with({ day: 1 }));
  // 表示中の日付が別の月へ移ったら、小さなカレンダーもその月にする。
  useEffect(() => {
    setMonth(selected.with({ day: 1 }));
  }, [selected]);
  useEffect(() => {
    onMonthChange?.(month);
  }, [month, onMonthChange]);
  const { from, to } = viewRange("month", month);
  const days = daysBetween(from, to);
  const inRange = (day: Temporal.PlainDate) =>
    Temporal.PlainDate.compare(day, selectedRange.from) >= 0 &&
    Temporal.PlainDate.compare(day, selectedRange.to) < 0;
  return (
    <div className="px-4 pt-1 pb-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-sm">
          {month.year}年{month.month}月
        </span>
        <span className="flex text-muted-foreground">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="前の月"
            onClick={() => setMonth(month.subtract({ months: 1 }))}
          >
            <ChevronLeftIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="次の月"
            onClick={() => setMonth(month.add({ months: 1 }))}
          >
            <ChevronRightIcon className="size-4" />
          </Button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] leading-4 text-muted-foreground">
        {WEEKDAY_LABELS.map((label, index) => (
          <span key={label} className={cn("py-1", weekdayTone(index))}>
            {label}
          </span>
        ))}
        {days.map((day) => {
          const outside = day.month !== month.month;
          const isToday = Temporal.PlainDate.compare(day, today) === 0;
          const highlighted = inRange(day);
          const weekday = weekdayIndex(day);
          const first =
            highlighted &&
            (weekday === 0 ||
              Temporal.PlainDate.compare(day, selectedRange.from) === 0);
          const last =
            highlighted &&
            (weekday === 6 ||
              Temporal.PlainDate.compare(
                day,
                selectedRange.to.subtract({ days: 1 }),
              ) === 0);
          return (
            <button
              key={day.toString()}
              type="button"
              onClick={() => onSelect(day)}
              aria-label={`${day.month}月${day.day}日`}
              aria-current={isToday ? "date" : undefined}
              className={cn(
                "flex h-8 flex-col items-center gap-0.5 pt-px text-xs tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                highlighted && "bg-sidebar-accent",
                first && "rounded-l-md",
                last && "rounded-r-md",
              )}
            >
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-muted",
                  outside ? "text-muted-foreground/50" : "text-foreground",
                  isToday && "font-semibold text-white hover:bg-[unset]",
                )}
                style={isToday ? { background: CALENDAR_BRAND } : undefined}
              >
                {day.day}
              </span>
              {/* 前後の月の日にも点を出す (日付の数字と同じく薄くする)。 */}
              <span className={cn("flex h-1 gap-px", outside && "opacity-50")}>
                {(dots.get(day.toString()) ?? [])
                  .slice(0, 3)
                  .map((dot, index) => (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: 同じ色が並ぶので位置で見分ける
                      key={index}
                      data-calendar-dot=""
                      className={cn(
                        "h-1 rounded-full",
                        dot.long ? "w-2" : "w-1",
                      )}
                      style={{ background: dot.color }}
                    />
                  ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
