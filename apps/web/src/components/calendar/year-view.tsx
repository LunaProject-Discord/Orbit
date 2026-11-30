"use client";

import { cn } from "cn";
import { Temporal } from "temporal-polyfill";
import { CALENDAR_BRAND, weekdayTone } from "@/components/calendar/colors";
import { PAN_TRANSITION } from "@/components/calendar/period-swipe";
import {
  startOfWeek,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";

/** 1 か月の格子。週の数をそろえて (6 週) 月どうしの高さを合わせる。 */
function monthDays(month: Temporal.PlainDate): Temporal.PlainDate[] {
  const from = startOfWeek(month);
  return Array.from({ length: 42 }, (_, index) => from.add({ days: index }));
}

/**
 * 年の表示。12 か月の小さな月の格子を並べ、予定のある日に点を出す (サイドバーの小さな月と
 * 同じ見た目)。日を押すとその日の表示へ、月の名前を押すとその月の表示へ移る。
 * pad が true なら前後の年も描き (横に払う途中に途切れずに見せる)、PeriodSwipe の --pan で動かす。
 */
export function YearView({
  year,
  today,
  holidays,
  busyDays,
  compact = false,
  pad = false,
  onSelectDay,
  onSelectMonth,
}: {
  /** 表示する年 (1 月 1 日)。 */
  year: Temporal.PlainDate;
  today: Temporal.PlainDate;
  holidays: ReadonlySet<string>;
  /** 予定のある日 (YYYY-MM-DD)。 */
  busyDays: ReadonlySet<string>;
  /** 狭い画面 (3 列 × 4 行に並べ、文字と日付の丸を小さくする)。 */
  compact?: boolean;
  pad?: boolean;
  onSelectDay: (day: Temporal.PlainDate) => void;
  onSelectMonth: (month: Temporal.PlainDate) => void;
}) {
  const years = pad
    ? [year.subtract({ years: 1 }), year, year.add({ years: 1 })]
    : [year];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      <div
        className={cn(
          "flex items-stretch",
          // 狭い画面は 12 か月を画面の高さに収める (スクロールさせない)。広い画面は窓の高さいっぱいに
          // 均等に並べ、低い窓では月の高さの下限を守ってスクロールさせる。
          compact ? "h-full min-h-[480px]" : "min-h-full",
          PAN_TRANSITION,
        )}
        style={{
          width: `${years.length * 100}%`,
          transform: `translateX(calc(${pad ? (-100 / 3).toFixed(4) : 0}% + var(--pan, 0px)))`,
        }}
      >
        {years.map((shown) => (
          <div
            key={shown.year}
            data-pan-current={shown.year === year.year ? "" : undefined}
            className={cn(
              "grid min-w-0 flex-1 content-start",
              compact
                ? // 下は「作成」ボタン (高さ 56px + 下 16px) に隠れない分を空ける。
                  "grid-cols-3 grid-rows-4 gap-x-2.5 gap-y-2 px-3 pt-2 pb-[76px]"
                : // 列の数は右側の幅で決める (サイドバーの開閉でも釣り合うように。ふつうは 4 列 × 3 行)。
                  // 行は残りの高さを等分し、低い窓では下限 (曜日と 6 週が読める高さ) を守ってスクロールする。
                  "auto-rows-[minmax(12rem,1fr)] grid-cols-2 gap-x-10 gap-y-3 px-8 py-4 @xl/pane:grid-cols-3 @3xl/pane:grid-cols-4",
            )}
          >
            {Array.from({ length: 12 }, (_, index) => {
              const month = shown.with({ month: index + 1, day: 1 });
              return (
                <YearMonth
                  key={month.toString()}
                  month={month}
                  today={today}
                  holidays={holidays}
                  busyDays={busyDays}
                  compact={compact}
                  onSelectDay={onSelectDay}
                  onSelectMonth={onSelectMonth}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function YearMonth({
  month,
  today,
  holidays,
  busyDays,
  compact,
  onSelectDay,
  onSelectMonth,
}: {
  month: Temporal.PlainDate;
  today: Temporal.PlainDate;
  holidays: ReadonlySet<string>;
  busyDays: ReadonlySet<string>;
  compact: boolean;
  onSelectDay: (day: Temporal.PlainDate) => void;
  onSelectMonth: (month: Temporal.PlainDate) => void;
}) {
  const thisMonth = month.year === today.year && month.month === today.month;
  return (
    <section
      aria-label={`${month.year}年${month.month}月`}
      className="flex min-h-0 flex-col"
    >
      <button
        type="button"
        onClick={() => onSelectMonth(month)}
        className={cn(
          "mb-1 self-start rounded-md px-1 font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          compact ? "text-xs" : "text-sm",
        )}
        style={thisMonth ? { color: CALENDAR_BRAND } : undefined}
      >
        {month.month}月
      </button>
      <div
        className={cn(
          "grid grid-cols-7 text-center text-muted-foreground",
          compact
            ? "min-h-0 flex-1 grid-rows-[auto_repeat(6,minmax(0,1fr))] text-[9px] leading-3"
            : "flex-1 grid-rows-[auto_repeat(6,minmax(1.5rem,1fr))] text-[11px] leading-4 @6xl/pane:text-xs",
        )}
      >
        {WEEKDAY_LABELS.map((label, index) => (
          <span
            key={label}
            className={cn(compact ? "py-0.5" : "py-1", weekdayTone(index))}
          >
            {label}
          </span>
        ))}
        {monthDays(month).map((day) => {
          const key = day.toString();
          const outside = day.month !== month.month;
          if (outside) {
            return <span key={key} className="min-h-0" />;
          }
          const isToday = Temporal.PlainDate.compare(day, today) === 0;
          const weekday = weekdayIndex(day);
          const holiday = holidays.has(key);
          return (
            <button
              key={key}
              type="button"
              data-calendar-day={key}
              onClick={() => onSelectDay(day)}
              aria-label={`${day.month}月${day.day}日`}
              aria-current={isToday ? "date" : undefined}
              className={cn(
                "relative flex items-center justify-center tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                compact
                  ? "min-h-0 text-[10px]"
                  : "min-h-6 text-xs @6xl/pane:text-[13px]",
              )}
            >
              <span
                className={cn(
                  "flex items-center justify-center rounded-full hover:bg-muted",
                  compact ? "size-4" : "size-6 @6xl/pane:size-7",
                  weekday === 0 || weekday === 6 || holiday
                    ? weekdayTone(weekday, holiday)
                    : "text-foreground",
                  isToday && "font-semibold text-white! hover:bg-[unset]",
                )}
                style={isToday ? { background: CALENDAR_BRAND } : undefined}
              >
                {day.day}
              </span>
              {!isToday && busyDays.has(key) && (
                <span
                  className={cn(
                    "absolute bottom-0 rounded-full bg-muted-foreground/50",
                    compact ? "size-0.5" : "size-1",
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
