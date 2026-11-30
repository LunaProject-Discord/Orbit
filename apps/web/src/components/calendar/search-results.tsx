"use client";

import { cn } from "cn";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Temporal } from "temporal-polyfill";
import { calendarColor } from "@/components/calendar/colors";
import type { Calendar, CalendarEvent } from "@/lib/calendar/api";
import { formatDayLabel, formatTime, todayIn } from "@/lib/calendar/dates";
import type {
  EventSearchSort,
  EventSearchSortKey,
} from "@/lib/calendar/search-sort";
import { useDateStyle } from "@/lib/date-format-settings";

/**
 * 予定の検索結果。押すとその日を開く。上の見出し (日時・タイトル) を押すと並び順が変わる
 * (Mail のテーブル表示の見出しと同じ見た目と動き)。
 */
export function SearchResults({
  query,
  events,
  calendars,
  colorOf,
  timeZone,
  sort,
  onSort,
  onOpen,
}: {
  query: string;
  events: CalendarEvent[];
  calendars: Map<string, { calendar: Calendar; index: number }>;
  /** カレンダーの色 (ほかの表示と同じ決め方)。 */
  colorOf: (calendar: Calendar) => string;
  timeZone: string;
  sort: EventSearchSort;
  onSort: (key: EventSearchSortKey) => void;
  onOpen: (event: CalendarEvent, day: Temporal.PlainDate) => void;
}) {
  const dateStyle = useDateStyle();
  const today = todayIn(timeZone);
  if (events.length === 0) {
    return (
      <p className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground text-sm">
        「{query}」に一致する予定はありません。
      </p>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="sticky top-0 z-10 border-b bg-background">
        <div className="flex h-8 max-w-3xl select-none items-stretch px-2 text-muted-foreground text-xs md:px-6">
          {/* 色の点 (size-2.5) と間隔 (gap-3) の分だけ右へずらし、下の日時の列にそろえる。 */}
          <SortHeader
            label="日時"
            sortKey="date"
            sort={sort}
            onSort={onSort}
            className="w-[12.125rem] shrink-0 pl-[1.875rem]"
          />
          <SortHeader
            label="タイトル"
            sortKey="title"
            sort={sort}
            onSort={onSort}
            className="min-w-0 flex-1 border-border/60 border-l pl-2"
          />
        </div>
      </div>
      <ul className="flex max-w-3xl flex-col px-2 py-2 md:px-6">
        {events.map((event) => {
          const entry = calendars.get(event.calendarId);
          const start =
            event.allDay || !event.startAt
              ? null
              : Temporal.Instant.from(event.startAt).toZonedDateTimeISO(
                  timeZone,
                );
          const day = start
            ? start.toPlainDate()
            : Temporal.PlainDate.from(event.startDate ?? "1970-01-01");
          return (
            <li key={event.id}>
              <button
                type="button"
                onClick={() => onOpen(event, day)}
                className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
              >
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{
                    background: entry
                      ? colorOf(entry.calendar)
                      : calendarColor(undefined, 0),
                  }}
                />
                <span className="w-40 shrink-0 text-muted-foreground tabular-nums">
                  {formatDayLabel(day, today, dateStyle)}
                  {start ? ` ${formatTime(start, dateStyle)}` : ""}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {event.summary?.trim() || "(タイトルなし)"}
                  {event.location && (
                    <span className="ml-2 text-muted-foreground">
                      {event.location}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: EventSearchSortKey;
  sort: EventSearchSort;
  onSort: (key: EventSearchSortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      className={cn(
        "flex h-full items-center gap-1 pr-2 text-left outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        active && "font-medium text-foreground",
        className,
      )}
    >
      <span className="truncate">{label}</span>
      {active && (
        <span className="sr-only">
          {sort.order === "asc" ? "(昇順)" : "(降順)"}
        </span>
      )}
      {active &&
        (sort.order === "asc" ? (
          <ArrowUpIcon
            className="size-3 shrink-0 text-foreground"
            aria-hidden="true"
          />
        ) : (
          <ArrowDownIcon
            className="size-3 shrink-0 text-foreground"
            aria-hidden="true"
          />
        ))}
    </button>
  );
}
