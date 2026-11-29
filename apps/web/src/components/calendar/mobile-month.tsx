"use client";

import { cn } from "cn";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";
import { AgendaList } from "@/components/calendar/agenda-list";
import { CALENDAR_BRAND, weekdayTone } from "@/components/calendar/colors";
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
  showsInAllDayRow,
  startOfWeek,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";

/** 1 週の行の高さ (px)。h-12 と同じ。 */
const WEEK_ROW = 48;
/** 広げた表示で、1 つの予定の帯の高さ (px)。 */
const CHIP_ROW = 16;
/** 広げた表示で、日付の数字の部分の高さ (px)。 */
const CELL_HEAD = 30;
/** 広げた表示にしているかを端末に覚えておく key。 */
const EXPANDED_KEY = "calendar.month-expanded";

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(EXPANDED_KEY) === "1";
  } catch {
    return false;
  }
}

function storeExpanded(expanded: boolean) {
  try {
    window.localStorage.setItem(EXPANDED_KEY, expanded ? "1" : "0");
  } catch {
    // 保存できなくても、開いている間は有効。
  }
}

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
 *
 * 間のつまみを押す (または下へずらす) と、一覧を隠して月の格子を画面いっぱいに広げ、日ごとに
 * 予定の題名を出す。もう一度押す (または上へずらす) と元に戻る。
 * 広げた表示で日を押すと、その日を選んで元の表示に戻る (選んだ日の予定を一覧で見られるように)。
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
  movingKey = null,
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
  /** ドラッグで動かしている予定。 */
  movingKey?: string | null;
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
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    setExpanded(readExpanded());
  }, []);
  /** つまみを押し始めた位置と、ずらして切り替えたか。 */
  const handleDrag = useRef<{ y: number; moved: boolean } | null>(null);
  const changeExpanded = (next: boolean) => {
    setExpanded(next);
    storeExpanded(next);
  };
  /** 広げた表示で、日ごとに出す予定 (終日 → 時刻の順)。 */
  const byDay = useMemo(() => {
    const map = new Map<string, DisplayItem[]>();
    for (const item of items) {
      for (
        let day = item.local.firstDay;
        Temporal.PlainDate.compare(day, item.local.lastDay) <= 0;
        day = day.add({ days: 1 })
      ) {
        const key = day.toString();
        const list = map.get(key) ?? [];
        list.push(item);
        map.set(key, list);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const allDay =
          Number(showsInAllDayRow(b.local)) - Number(showsInAllDayRow(a.local));
        return (
          allDay || Temporal.ZonedDateTime.compare(a.local.start, b.local.start)
        );
      });
    }
    return map;
  }, [items]);
  // 広げた表示では、使える高さを週の数で分ける。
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
  const expandedRow =
    areaHeight > 0
      ? Math.max(WEEK_ROW, Math.floor((areaHeight - HANDLE_HEIGHT) / rows))
      : WEEK_ROW;
  const rowHeight = expanded ? expandedRow : WEEK_ROW;
  /** つまみをずらしている間の行の高さ (指に合わせて変える)。ずらしていなければ null。 */
  const [dragRow, setDragRow] = useState<number | null>(null);
  const dragging = dragRow !== null;
  // 行の高さは 1 フレーム遅れて追いかける。月が変わって新しく描いた行も、いったん前の高さで
  // 描いてから新しい高さへ動かすので、週の数が変わるとき・広げる / 戻すときになめらかに変わる。
  const [shownRowHeight, setShownRowHeight] = useState(rowHeight);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShownRowHeight(rowHeight));
    return () => cancelAnimationFrame(frame);
  }, [rowHeight]);
  const currentRow = dragRow ?? shownRowHeight;
  const chipCount = Math.max(
    0,
    Math.floor((Math.max(rowHeight, currentRow) - CELL_HEAD) / CHIP_ROW),
  );
  // 予定の題名を日の中に並べるか。ずらしている間は、帯 1 本分より高くなったら並べる。
  const chips = dragging ? currentRow >= WEEK_ROW + CHIP_ROW : expanded;
  /** 指を離したら、向きに合わせて切り替え、今の高さから行き先の高さへ動かす。 */
  const finishDrag = (dy: number) => {
    const from = dragRow;
    setDragRow(null);
    const next = Math.abs(dy) < HANDLE_SWIPE_PX ? expanded : dy > 0;
    if (from !== null) {
      setShownRowHeight(from);
      const target = next ? expandedRow : WEEK_ROW;
      requestAnimationFrame(() => setShownRowHeight(target));
    }
    if (next !== expanded) changeExpanded(next);
  };

  const week = (sunday: Temporal.PlainDate) => (
    <div
      key={sunday.toString()}
      className={cn(
        "grid grid-cols-7 overflow-hidden text-center",
        !dragging &&
          "transition-[height] duration-200 ease-out motion-reduce:transition-none",
        chips && "border-t [[data-pan-current]>&:first-child]:border-t-0",
      )}
      style={{ height: currentRow }}
    >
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
            onClick={() => {
              onSelectDay(day);
              if (expanded) changeExpanded(false);
            }}
            aria-label={`${day.month}月${day.day}日`}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1 overflow-hidden pt-1",
              chips && "items-stretch gap-0.5",
            )}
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
            {chips ? (
              <DayChips
                items={byDay.get(key) ?? []}
                count={chipCount}
                outside={outside}
                movingKey={movingKey}
              />
            ) : (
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
            )}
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
      {/* 月の格子と予定の一覧を置く場所。広げた表示では、格子がここをいっぱいに使う。 */}
      <div ref={areaRef} className="flex min-h-0 flex-1 flex-col">
        <PeriodSwipe
          axis="y"
          className="shrink-0 px-2"
          resetKey={month.toString()}
          onShift={onShiftMonth}
        >
          {/* 月によって週の数が変わるとき、広げる・戻すときは、高さをなめらかに変える。 */}
          <div
            className={cn(
              !dragging &&
                "transition-[height] duration-200 ease-out motion-reduce:transition-none",
            )}
            style={{
              height: Math.min(
                rows * (dragRow ?? rowHeight),
                areaHeight > 0
                  ? areaHeight - HANDLE_HEIGHT
                  : Number.POSITIVE_INFINITY,
              ),
            }}
          >
            {/* 前の月の週は今の月の上に重ねて置く (行の高さが動いている間も今の月の位置がずれない)。 */}
            <div
              className={cn("relative", PAN_TRANSITION)}
              style={{ transform: "translateY(var(--pan, 0px))" }}
            >
              <div data-pan-prev="" className="absolute inset-x-0 bottom-full">
                {blocks[0].map(week)}
              </div>
              <div data-pan-current="">{blocks[1].map(week)}</div>
              <div>{blocks[2].map(week)}</div>
            </div>
          </div>
        </PeriodSwipe>
        {/* つまみ。押すか、下へずらすと広げ、上へずらすと予定の一覧に戻す。ずらしている間は
            格子の高さが指に合わせて変わる。 */}
        <div
          className="flex shrink-0 touch-none justify-center"
          style={{ height: HANDLE_HEIGHT }}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            handleDrag.current = { y: event.clientY, moved: false };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = handleDrag.current;
            if (!drag) return;
            const dy = event.clientY - drag.y;
            if (!drag.moved && Math.abs(dy) < HANDLE_SWIPE_PX / 2) return;
            drag.moved = true;
            const base = expanded ? expandedRow : WEEK_ROW;
            setDragRow(
              Math.min(expandedRow, Math.max(WEEK_ROW, base + dy / rows)),
            );
          }}
          onPointerUp={(event) => {
            const drag = handleDrag.current;
            if (!drag?.moved) return;
            finishDrag(event.clientY - drag.y);
          }}
          onPointerCancel={() => {
            if (handleDrag.current?.moved) finishDrag(0);
            handleDrag.current = null;
          }}
        >
          <button
            type="button"
            aria-label={expanded ? "予定の一覧を表示" : "カレンダーを広げる"}
            aria-expanded={expanded}
            onClick={() => {
              // ずらして切り替えたあとの click では、もう一度切り替えない。
              const moved = handleDrag.current?.moved;
              handleDrag.current = null;
              if (!moved) changeExpanded(!expanded);
            }}
            className="flex h-full w-24 touch-none items-center justify-center outline-none"
          >
            <span className="h-1 w-10 rounded-full bg-muted-foreground/30" />
          </button>
        </div>
        <div
          aria-hidden={expanded || undefined}
          inert={expanded}
          className={cn(
            "min-h-0 flex-1 overflow-y-auto border-t",
            expanded && !dragging && "invisible",
          )}
        >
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
    </div>
  );
}

/** つまみをこれ以上縦にずらしたら、向きに合わせて切り替える (px)。 */
const HANDLE_SWIPE_PX = 16;
/** つまみの行の高さ (px)。 */
const HANDLE_HEIGHT = 20;

/** 広げた表示の、日ごとの予定の題名。入りきらない分は「+n」。 */
function DayChips({
  items,
  count,
  outside,
  movingKey,
}: {
  items: DisplayItem[];
  count: number;
  outside: boolean;
  movingKey: string | null;
}) {
  if (items.length === 0 || count === 0) return null;
  const shown = items.length > count ? items.slice(0, count - 1) : items;
  const rest = items.length - shown.length;
  return (
    <span
      className={cn(
        "flex min-w-0 flex-col gap-px px-px text-left",
        outside && "opacity-50",
      )}
    >
      {shown.map((item) => (
        <span
          key={item.key}
          // 長押しで予定のメニュー、長押しのあと動かすと別の日へ動かせる。
          data-calendar-item={item.key}
          className={cn(
            "truncate rounded-[3px] px-0.5 text-[10px] leading-[15px]",
            movingKey === item.key && "shadow-md ring-1 ring-ring",
            showsInAllDayRow(item.local) ? "text-white" : "text-foreground",
            item.declined && "line-through opacity-60",
          )}
          style={
            showsInAllDayRow(item.local)
              ? { background: item.color }
              : {
                  background: `color-mix(in srgb, ${item.color} 18%, transparent)`,
                }
          }
        >
          {itemTitle(item)}
        </span>
      ))}
      {rest > 0 && (
        <span className="px-0.5 text-[10px] leading-[15px] text-muted-foreground">
          +{rest}
        </span>
      )}
    </span>
  );
}
