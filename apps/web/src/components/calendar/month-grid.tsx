"use client";

import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Temporal } from "temporal-polyfill";
import {
  allDayTextColor,
  CALENDAR_BRAND,
  timedBackground,
  weekdayTone,
} from "@/components/calendar/colors";
import {
  PAN_TRANSITION,
  PeriodSwipe,
} from "@/components/calendar/period-swipe";
import {
  type DisplayItem,
  itemTitle,
  type SelectHandler,
} from "@/components/calendar/types";
import {
  formatTime,
  showsInAllDayRow,
  startOfWeek,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";
import { layoutBars, monthCellRows, monthDayRows } from "@/lib/calendar/layout";
import { useDateStyle } from "@/lib/date-format-settings";

/** 枠の高さがまだ分からないときに、1 つの日に並べる行 (帯の段と時刻付きの予定) の数。 */
const FALLBACK_ROWS = 4;
const ROW = 20;
/** 日の枠の上端から、予定の 1 行目までの高さ (px)。 */
const CELL_HEAD = 30;
/** 日の枠の下に残す余白と線 (px)。 */
const CELL_FOOT = 3;

/** start の週から、end の週の手前までの週 (それぞれ 7 日)。 */
function weeksBetween(
  start: Temporal.PlainDate,
  end: Temporal.PlainDate,
): Temporal.PlainDate[][] {
  const weeks: Temporal.PlainDate[][] = [];
  for (let week = start; Temporal.PlainDate.compare(week, end) < 0; ) {
    weeks.push(
      Array.from({ length: 7 }, (_, index) => week.add({ days: index })),
    );
    week = week.add({ weeks: 1 });
  }
  return weeks;
}

/**
 * 月の表示。週ごとの行に、日をまたぐ予定は帯で、時刻付きの予定は点と時刻で出す。
 *
 * スマホの月 (mobile-month.tsx) と同じく、縦にずらして前後の月へ移る (指で払う、マウスの
 * ホイール、タッチパッド。上へ動かすと次の月)。前後の月の週も続けて描いておき、動かしている
 * 途中も途切れずにつながって見えるようにする (同じ週を 2 度描かない)。
 */
export function MonthGrid({
  month,
  items,
  today,
  holidays,
  selectedKey,
  onSelect,
  onSelectDay,
  onShiftMonth,
  movingKey = null,
}: {
  /** 表示している月 (1 日)。 */
  month: Temporal.PlainDate;
  /** 前後の月の分も含めた予定。 */
  items: DisplayItem[];
  today: Temporal.PlainDate;
  holidays: ReadonlySet<string>;
  selectedKey: string | null;
  onSelect: SelectHandler;
  onSelectDay: (day: Temporal.PlainDate) => void;
  /** 前後の月へ移る (1: 次の月、-1: 前の月)。 */
  onShiftMonth: (direction: 1 | -1) => void;
  /** ドラッグで動かしている予定。 */
  movingKey?: string | null;
}) {
  const dateStyle = useDateStyle();
  const monthKey = month.toString();
  // 前の月だけの週 / この月が始まる週から次の月が始まる週の手前まで / 次の月の週。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 月が変わったときだけ作り直す
  const blocks = useMemo(() => {
    const first = month.with({ day: 1 });
    const prevStart = startOfWeek(first.subtract({ months: 1 }));
    const start = startOfWeek(first);
    const nextStart = startOfWeek(first.add({ months: 1 }));
    const afterNext = startOfWeek(
      first.add({ months: 2 }).subtract({ days: 1 }),
    ).add({ weeks: 1 });
    return [
      weeksBetween(prevStart, start),
      weeksBetween(start, nextStart),
      weeksBetween(nextStart, afterNext),
    ] as const;
  }, [monthKey]);
  const weeks = useMemo(() => blocks.flat(), [blocks]);
  // 見せる高さを分ける週の数は、この月の週の数 (最後の週が次の月と重なるときは、その週も含める)。
  const first = month.with({ day: 1 });
  const rows =
    startOfWeek(first).until(
      startOfWeek(first.add({ months: 1 }).subtract({ days: 1 })),
    ).days /
      7 +
    1;
  // 行の高さは 1 フレーム遅れて追いかける。月が変わって新しく描いた行も、いったん前の高さで
  // 描いてから新しい高さへ動かすので、週の数が変わるときになめらかに変わる。
  const [shownRows, setShownRows] = useState(rows);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShownRows(rows));
    return () => cancelAnimationFrame(frame);
  }, [rows]);

  // 日の枠に並べられる行の数は、枠の高さから決める (入るかぎり予定を出し、入りきらない
  // ときだけ最後の行を「ほか n 件」にする)。
  const areaRef = useRef<HTMLDivElement>(null);
  const [areaHeight, setAreaHeight] = useState(0);
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const update = () => setAreaHeight(area.clientHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  const maxRows =
    areaHeight > 0
      ? monthCellRows(areaHeight / rows, CELL_HEAD, CELL_FOOT, ROW + 2)
      : FALLBACK_ROWS;

  const layout = useMemo(
    () =>
      new Map(
        weeks.map((week) => {
          const first = week[0] as Temporal.PlainDate;
          const bars: { item: DisplayItem; from: number; to: number }[] = [];
          const timed = week.map(() => [] as DisplayItem[]);
          for (const item of items) {
            const from = first.until(item.local.firstDay).days;
            const to = first.until(item.local.lastDay).days;
            if (to < 0 || from > 6) continue;
            // 帯にするのは終日と 24 時間以上の予定。日をまたいでも短い時刻付きの予定
            // (23:00〜翌 2:00 など) は、始まる日に時刻付きの予定として出す (週・日の表示と同じ考え方)。
            if (showsInAllDayRow(item.local)) {
              bars.push({ item, from: Math.max(0, from), to: Math.min(6, to) });
            } else {
              timed[from]?.push(item);
            }
          }
          const placed = layoutBars(
            bars.map((bar) => ({
              id: bar.item.key,
              from: bar.from,
              to: bar.to,
            })),
          );
          const byKey = new Map(bars.map((bar) => [bar.item.key, bar.item]));
          const barRows = placed.map((bar) => ({
            ...bar,
            item: byKey.get(bar.id) as DisplayItem,
          }));
          for (const list of timed) {
            list.sort((a, b) =>
              Temporal.ZonedDateTime.compare(a.local.start, b.local.start),
            );
          }
          return [first.toString(), { bars: barRows, timed }] as const;
        }),
      ),
    [weeks, items],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b">
        {WEEKDAY_LABELS.map((label, index) => (
          <span
            key={label}
            className={cn(
              "border-l py-1.5 pl-2 text-xs first:border-l-0",
              weekdayTone(index),
            )}
          >
            {label}
          </span>
        ))}
      </div>
      {/* 枠の高さ (100cqh) を週の数で分けて、行の高さにする。 */}
      <div ref={areaRef} className="flex min-h-0 flex-1 flex-col">
        <PeriodSwipe
          axis="y"
          shiftFirst
          className="flex-1 [container-type:size]"
          resetKey={monthKey}
          onShift={onShiftMonth}
        >
          <div
            className={cn("relative", PAN_TRANSITION)}
            style={
              {
                transform: "translateY(var(--pan, 0px))",
                "--month-rows": shownRows,
              } as CSSProperties
            }
          >
            {/* 前の月の週は今の月の上に重ねて置く (行の高さが動いている間も今の月の位置がずれない)。 */}
            <div data-pan-prev="" className="absolute inset-x-0 bottom-full">
              {blocks[0].map(renderWeek)}
            </div>
            <div data-pan-current="">{blocks[1].map(renderWeek)}</div>
            <div>{blocks[2].map(renderWeek)}</div>
          </div>
        </PeriodSwipe>
      </div>
    </div>
  );

  function renderWeek(week: Temporal.PlainDate[]) {
    const weekKey = week[0]?.toString() ?? "";
    const { bars, timed } = layout.get(weekKey) ?? { bars: [], timed: [] };
    // 日ごとに、出せる帯の段と時刻付きの予定の数。
    const dayRows = week.map((_, dayIndex) =>
      monthDayRows(
        bars
          .filter((bar) => bar.from <= dayIndex && bar.to >= dayIndex)
          .map((bar) => bar.lane),
        (timed[dayIndex] ?? []).length,
        maxRows,
      ),
    );
    // 帯を、出せる日ごとのひと続きに分ける (入りきらない日の上では切る)。
    const segments: {
      item: DisplayItem;
      from: number;
      to: number;
      lane: number;
    }[] = [];
    for (const bar of bars) {
      let start: number | null = null;
      for (let day = bar.from; day <= bar.to + 1; day++) {
        const fits = day <= bar.to && bar.lane < (dayRows[day]?.lanes ?? 0);
        if (fits && start === null) start = day;
        if (!fits && start !== null) {
          segments.push({
            item: bar.item,
            from: start,
            to: day - 1,
            lane: bar.lane,
          });
          start = null;
        }
      }
    }
    return (
      <div
        key={weekKey}
        className="relative grid h-[calc(100cqh/var(--month-rows))] grid-cols-7 overflow-hidden border-b transition-[height] duration-200 ease-out motion-reduce:transition-none"
      >
        {week.map((day, dayIndex) => {
          const outside = day.month !== month.month;
          const isToday = Temporal.PlainDate.compare(day, today) === 0;
          const weekday = weekdayIndex(day);
          const holiday = holidays.has(day.toString());
          const {
            lanes: shownLanes,
            timed: shownTimed,
            hidden,
          } = dayRows[dayIndex] ?? { lanes: 0, timed: 0, hidden: 0 };
          const shown = (timed[dayIndex] ?? []).slice(0, shownTimed);
          return (
            <div
              key={day.toString()}
              data-calendar-day={day.toString()}
              className={cn(
                "min-w-0 overflow-hidden border-l p-1 first:border-l-0",
                (weekday === 0 || weekday === 6 || holiday) && "bg-muted/40",
              )}
            >
              <button
                type="button"
                onClick={() => onSelectDay(day)}
                aria-label={`${day.month}月${day.day}日を表示`}
                className={cn(
                  "ml-1 inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums hover:bg-muted",
                  weekdayTone(weekday, holiday),
                  weekday !== 0 &&
                    weekday !== 6 &&
                    !holiday &&
                    "text-foreground",
                  outside && "text-muted-foreground/50!",
                  isToday && "font-semibold text-white! hover:bg-[unset]",
                )}
                style={isToday ? { background: CALENDAR_BRAND } : undefined}
              >
                {day.day}
              </button>
              <div style={{ height: shownLanes * (ROW + 2) }} />
              <div className="mt-0.5 flex flex-col gap-0.5">
                {shown.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    data-calendar-item={item.key}
                    onClick={(event) => onSelect(item, event.currentTarget)}
                    className={cn(
                      "flex h-5 min-w-0 items-center gap-1.5 rounded px-1 text-left text-xs hover:brightness-95 dark:hover:brightness-125",
                      item.pending && "opacity-70",
                      selectedKey === item.key && "ring-2 ring-ring",
                      movingKey === item.key && "shadow-md",
                    )}
                    // 時刻付きの予定は、テーマに合わせて薄くしたカレンダーの色の地に丸 (終日は色で塗った帯)。
                    style={
                      item.pending
                        ? undefined
                        : { background: timedBackground(item.color) }
                    }
                  >
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        item.pending && "border-2 bg-transparent!",
                      )}
                      style={{
                        background: item.color,
                        borderColor: item.color,
                      }}
                    />
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatTime(item.local.start, dateStyle)}
                    </span>
                    <span
                      className={cn("truncate", item.declined && "opacity-50")}
                    >
                      {itemTitle(item)}
                    </span>
                  </button>
                ))}
                {hidden > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectDay(day)}
                    className="h-5 rounded px-1 text-left text-muted-foreground text-xs hover:bg-muted"
                  >
                    ほか {hidden} 件
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {segments.map((bar) => {
          // 前後の週へ続く側だけ、角を丸めずに端まで伸ばして矢印を付ける。
          const continuesBefore =
            bar.from === 0 &&
            Temporal.PlainDate.compare(
              bar.item.local.firstDay,
              week[0] as Temporal.PlainDate,
            ) < 0;
          const continuesAfter =
            bar.to === 6 &&
            Temporal.PlainDate.compare(
              bar.item.local.lastDay,
              week[6] as Temporal.PlainDate,
            ) > 0;
          const insetLeft = continuesBefore ? 0 : bar.from === 0 ? 4 : 5;
          const insetRight = continuesAfter ? 0 : 4;
          return (
            <button
              key={`${bar.item.key}:${bar.from}`}
              type="button"
              data-calendar-item={bar.item.key}
              onClick={(event) => onSelect(bar.item, event.currentTarget)}
              className={cn(
                "absolute flex items-center gap-0.5 truncate rounded px-1.5 text-left font-medium text-white text-xs",
                bar.item.pending &&
                  "border border-dashed bg-background! text-foreground",
                selectedKey === bar.item.key && "ring-2 ring-ring",
                movingKey === bar.item.key && "z-10 shadow-lg",
                continuesBefore && "rounded-l-none",
                continuesAfter && "rounded-r-none",
              )}
              style={{
                top: 32 + bar.lane * (ROW + 2),
                height: ROW,
                // 左右は日の中の予定の行とそろえる (左端の日以外は、左の線の 1px も足す)。
                // 前後の週へ続く側は、週の端まで伸ばす (つながって見えるように)。
                left: `calc(100% / 7 * ${bar.from} + ${insetLeft}px)`,
                width: `calc(100% / 7 * ${bar.to - bar.from + 1} - ${insetLeft + insetRight}px)`,
                background: bar.item.color,
                borderColor: bar.item.color,
                color: allDayTextColor(bar.item.color),
              }}
            >
              {continuesBefore && (
                <ChevronLeftIcon className="size-3.5 shrink-0" />
              )}
              {!bar.item.local.allDay &&
                Temporal.PlainDate.compare(
                  week[bar.from] as Temporal.PlainDate,
                  bar.item.local.firstDay,
                ) === 0 && (
                  // 終日ではない (24 時間以上の) 予定は、始まりの時刻を添えて終日の予定と見分ける。
                  <span className="mr-0.5 shrink-0 tabular-nums opacity-80">
                    {formatTime(bar.item.local.start, dateStyle)}
                  </span>
                )}
              <span
                className={cn("truncate", bar.item.declined && "opacity-60")}
              >
                {itemTitle(bar.item)}
              </span>
              {continuesAfter && (
                <ChevronRightIcon className="ml-auto size-3.5 shrink-0" />
              )}
            </button>
          );
        })}
      </div>
    );
  }
}
