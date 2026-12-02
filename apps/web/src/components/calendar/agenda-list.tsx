"use client";

import type { DateFormats } from "@orbit/core/date-format";
import { cn } from "cn";
import { MapPinIcon, RepeatIcon } from "lucide-react";
import { useMemo } from "react";
import { Temporal } from "temporal-polyfill";
import {
  allDayTextColor,
  CALENDAR_BRAND,
  weekdayTone,
} from "@/components/calendar/colors";
import {
  type DisplayItem,
  itemTitle,
  type SelectHandler,
} from "@/components/calendar/types";
import { Hint } from "@/components/hint";
import {
  daysBetween,
  dayWord,
  formatMonthDay,
  formatOccurrenceExact,
  formatTime,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";
import { useDateStyle } from "@/lib/date-format-settings";

type Row = { item: DisplayItem; time: string; title: string };

/** 日ごとに分けた予定 (予定の無い日は出さない)。 */
export function agendaDays(
  items: readonly DisplayItem[],
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
  style?: DateFormats,
  /** 予定の無い日も含める (rows は空)。 */
  keepEmpty = false,
): { day: Temporal.PlainDate; rows: Row[] }[] {
  const result: { day: Temporal.PlainDate; rows: Row[] }[] = [];
  for (const day of daysBetween(from, to)) {
    const rows: Row[] = [];
    for (const item of items) {
      const { local } = item;
      if (
        Temporal.PlainDate.compare(local.firstDay, day) > 0 ||
        Temporal.PlainDate.compare(local.lastDay, day) < 0
      ) {
        continue;
      }
      const total = local.firstDay.until(local.lastDay).days + 1;
      const nth = local.firstDay.until(day).days + 1;
      const suffix = total > 1 ? ` (${nth}/${total} 日目)` : "";
      let time: string;
      if (local.allDay) time = "終日";
      else if (total === 1)
        time = `${formatTime(local.start, style)}〜${formatTime(local.end, style)}`;
      else if (nth === 1) time = `${formatTime(local.start, style)}〜`;
      else if (nth === total) time = `〜${formatTime(local.end, style)}`;
      else time = "終日";
      rows.push({ item, time, title: `${itemTitle(item)}${suffix}` });
    }
    rows.sort((a, b) => {
      const allDayA = a.time === "終日" ? 0 : 1;
      const allDayB = b.time === "終日" ? 0 : 1;
      return (
        allDayA - allDayB ||
        Temporal.ZonedDateTime.compare(a.item.local.start, b.item.local.start)
      );
    });
    if (rows.length > 0 || keepEmpty) result.push({ day, rows });
  }
  return result;
}

/** 予定一覧 (日ごと)。 */
export function AgendaList({
  items,
  from,
  to,
  today,
  holidays,
  selectedKey,
  compact = false,
  emptyLabel = "この期間に予定はありません。",
  emptyAtTop = false,
  monthHeaders = true,
  showEmptyDays = false,
  onSelect,
}: {
  items: DisplayItem[];
  from: Temporal.PlainDate;
  to: Temporal.PlainDate;
  today: Temporal.PlainDate;
  holidays: ReadonlySet<string>;
  selectedKey: string | null;
  /** 狭い画面 (日付を上に、行を詰める)。 */
  compact?: boolean;
  emptyLabel?: string;
  /** 予定が無いときの文言を、枠の中央ではなく上に寄せる (月の下の一覧)。 */
  emptyAtTop?: boolean;
  /**
   * 月ごとに区切り、月の変わり目に「2026年12月」の見出しを付ける。いちばん上の月の見出しは
   * 出さない (上の帯の見出しが、いま上にある月を出しているので)。見出しは上に留めず、一覧と
   * 一緒に流れる。日付はその日の予定の間、上に留める。
   */
  monthHeaders?: boolean;
  /**
   * 予定の無い日も日付の見出しを出し、その下に emptyLabel を出す (月の下の 1 日分の一覧。
   * 横に払って日を移ったときも、どの日を見ているか分かるように)。
   */
  showEmptyDays?: boolean;
  onSelect: SelectHandler;
}) {
  const dateStyle = useDateStyle();
  const days = useMemo(
    () => agendaDays(items, from, to, dateStyle, showEmptyDays),
    [items, from, to, dateStyle, showEmptyDays],
  );
  if (days.length === 0) {
    return (
      <p
        className={cn(
          "text-center text-muted-foreground text-sm",
          // Mail の空の一覧と同じく、枠の中央に置く。
          emptyAtTop
            ? "px-6 py-10"
            : "flex flex-1 items-center justify-center p-8",
        )}
      >
        {emptyLabel}
      </p>
    );
  }
  const months: { key: string; label: string; days: typeof days }[] = [];
  for (const entry of days) {
    /** 「2026-12」。上の帯の見出し (calendar-app.tsx) が、いま上にある月を探すのにも使う。 */
    const key = `${entry.day.year}-${String(entry.day.month).padStart(2, "0")}`;
    const last = months.at(-1);
    if (last?.key === key) last.days.push(entry);
    else
      months.push({
        key,
        label: `${entry.day.year}年${entry.day.month}月`,
        days: [entry],
      });
  }
  const renderDay = ({ day, rows }: (typeof days)[number]) => {
    const isToday = Temporal.PlainDate.compare(day, today) === 0;
    const word = dayWord(day, today, dateStyle);
    const weekday = weekdayIndex(day);
    return (
      <div
        key={day.toString()}
        data-calendar-day={day.toString()}
        className={cn(
          "flex border-b",
          compact ? "flex-col gap-1 px-4 pb-3" : "gap-6 py-3",
          compact && !monthHeaders && "pt-3",
        )}
      >
        <div
          className={cn(
            "shrink-0",
            compact ? "flex items-baseline gap-2" : "w-28",
            // 日付は、その日の予定の間は月の見出しの下に留める。
            monthHeaders &&
              (compact
                ? "sticky top-0 z-[5] bg-background pt-3 pb-1"
                : "sticky top-3 self-start"),
          )}
        >
          <p
            className="font-display font-semibold"
            style={isToday ? { color: CALENDAR_BRAND } : undefined}
          >
            {formatMonthDay(day, dateStyle)}
          </p>
          <p
            className={cn(
              "text-sm",
              weekdayTone(weekday, holidays.has(day.toString())),
            )}
          >
            {WEEKDAY_LABELS[weekday]}曜日
            {/* 「今日」などの言葉は、曜日の色 (土日・祝日) に関係なく灰色。 */}
            {word && <span className="text-muted-foreground"> · {word}</span>}
          </p>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {rows.length === 0 && (
            <p className="px-1 py-1.5 text-muted-foreground text-sm">
              {emptyLabel}
            </p>
          )}
          {rows.map(({ item, time, title }) => {
            // 終日 (と、日をまたぐ予定の途中の日) は行全体をカレンダーの色で塗って白い文字、
            // 時刻付きは先頭の色の丸と題名 (地の色は付けない)。
            const allDay = time === "終日";
            const filled = allDay && !item.pending;
            /** 塗った行の中の、補足の文字 (時刻・場所など) の色。 */
            const sub = filled ? "opacity-80" : "text-muted-foreground";
            return (
              <button
                key={item.key}
                type="button"
                data-calendar-item={item.key}
                onClick={(event) => onSelect(item, event.currentTarget)}
                className={cn(
                  "flex items-center gap-3 rounded-md px-1 py-1.5 text-left text-sm",
                  filled
                    ? "my-px hover:brightness-95 dark:hover:brightness-110"
                    : "hover:bg-muted",
                  allDay && item.pending && "my-px border border-dashed",
                  selectedKey === item.key &&
                    (filled ? "ring-2 ring-ring" : "bg-muted"),
                )}
                style={
                  filled
                    ? {
                        background: item.color,
                        color: allDayTextColor(item.color),
                      }
                    : allDay
                      ? { borderColor: item.color }
                      : undefined
                }
              >
                <span
                  className={cn(
                    "size-2.5 shrink-0 rounded-full",
                    allDay && "invisible",
                    item.pending && "border-2 bg-transparent!",
                  )}
                  style={{
                    background: item.color,
                    borderColor: item.color,
                  }}
                />
                <Hint label={formatOccurrenceExact(item.local, dateStyle)}>
                  <span
                    className={cn(
                      "shrink-0 tabular-nums",
                      sub,
                      compact ? "w-24 text-xs" : "w-28",
                    )}
                  >
                    {time}
                  </span>
                </Hint>
                <span className="min-w-0 flex-1 truncate">
                  <span
                    className={cn(
                      item.declined && "opacity-50",
                      allDay && "font-medium",
                    )}
                  >
                    {title}
                  </span>
                  {item.repeating && (
                    <RepeatIcon className={cn("ml-1 inline size-3", sub)} />
                  )}
                  {item.event.location && !compact && (
                    <span className={cn("ml-2", sub)}>
                      <MapPinIcon className="mr-0.5 inline size-3" />
                      {item.event.location}
                    </span>
                  )}
                </span>
                {item.pending && (
                  <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                    未返信
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };
  return (
    <div
      className={cn(
        "flex flex-col",
        !compact && "max-w-3xl px-6",
        !compact && !monthHeaders && "py-4",
        !compact && monthHeaders && "pb-4",
      )}
    >
      {monthHeaders
        ? months.map((month, index) => (
            <section
              key={month.key}
              aria-label={month.label}
              data-agenda-month={month.key}
            >
              {/* 月の変わり目の見出し。いちばん上の月は、上の帯の見出しと同じなので出さない。 */}
              {index > 0 && (
                <h2
                  className={cn(
                    "flex items-center border-b bg-background font-display font-semibold",
                    compact ? "h-10 px-4 text-sm" : "-mx-6 h-11 px-6",
                  )}
                >
                  {month.label}
                </h2>
              )}
              {month.days.map(renderDay)}
            </section>
          ))
        : days.map(renderDay)}
    </div>
  );
}
