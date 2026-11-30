"use client";

import {
  eventHighlightTerms,
  parseEventSearch,
} from "@orbit/core/event-search";
import { cn } from "cn";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useMemo } from "react";
import { Temporal } from "temporal-polyfill";
import { calendarColor } from "@/components/calendar/colors";
import type { Calendar, CalendarEvent } from "@/lib/calendar/api";
import { formatDayLabel, formatTime, todayIn } from "@/lib/calendar/dates";
import { notesExcerpt } from "@/lib/calendar/search-excerpt";
import type {
  EventSearchSort,
  EventSearchSortKey,
} from "@/lib/calendar/search-sort";
import { useDateStyle } from "@/lib/date-format-settings";
import { highlightParts } from "@/lib/search";

/**
 * 予定の検索結果。押すとその日を開く。上の見出し (日時・タイトル) を押すと並び順が変わる
 * (Mail のテーブル表示の見出しと同じ見た目と動き)。探した語は Mail の一覧と同じく目立たせ、
 * 語がメモにだけあるときは、メモの抜粋を 2 行目に出す (Mail の本文の抜粋と同じ)。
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
  /** 結果を探した検索の語 (目立たせる語を取り出す)。 */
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
  const terms = useMemo(
    () => eventHighlightTerms(parseEventSearch(query, { grouping: false })),
    [query],
  );
  const dateStyle = useDateStyle();
  const today = todayIn(timeZone);
  if (events.length === 0) {
    // 条件のチップだけの検索もあるので、語を引用しない (Mail の 0 件の文と同じ)。
    return (
      <p className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground text-sm">
        条件に合う予定は見つかりませんでした。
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
          const title = event.summary?.trim();
          const excerpt = notesExcerpt(terms, event);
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
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    {title ? (
                      <Highlighted text={title} terms={terms.title} />
                    ) : (
                      "(タイトルなし)"
                    )}
                    {event.location && (
                      <span className="ml-2 text-muted-foreground">
                        <Highlighted
                          text={event.location}
                          terms={terms.location}
                        />
                      </span>
                    )}
                  </span>
                  {excerpt && (
                    <span className="truncate text-muted-foreground text-xs">
                      <Highlighted text={excerpt} terms={terms.notes} />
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

/** 検索した語に当たる部分を目立たせて表示する (Mail の一覧 message-list.tsx と同じ見た目)。 */
function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return text;
  let offset = 0;
  return highlightParts(text, terms).map((part) => {
    const key = offset;
    offset += part.text.length;
    return part.match ? (
      <mark
        key={key}
        className="rounded-[2px] bg-amber-200 text-inherit dark:bg-amber-500/40"
      >
        {part.text}
      </mark>
    ) : (
      part.text
    );
  });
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
