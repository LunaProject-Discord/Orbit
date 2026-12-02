"use client";

import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Temporal } from "temporal-polyfill";
import { AgendaList } from "@/components/calendar/agenda-list";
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
  showsInAllDayRow,
  startOfWeek,
  WEEKDAY_LABELS,
  weekdayIndex,
} from "@/lib/calendar/dates";
import { layoutWeekRows } from "@/lib/calendar/layout";

/** 1 週の行の高さ (px)。h-12 と同じ。 */
const WEEK_ROW = 48;
/** 広げた表示で、1 つの予定の帯の高さ (px)。 */
const CHIP_ROW = 16;
/** 広げた表示で、日付の数字の部分の高さ (px)。 */
const CELL_HEAD = 30;
/** 広げた表示にしているかを端末に覚えておく key。 */
const EXPANDED_KEY = "calendar.month-expanded";
/** 同じ日をこの時間のうちにもう一度押したら、2 度押し (ダブルタップ) とみなす (ms)。 */
const DOUBLE_TAP_MS = 350;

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
 * 広げた表示で日を 1 度押すと、その日を選ぶだけ。同じ日を続けて 2 度押すと、元の表示に戻って
 * その日の予定を一覧で見られる。
 *
 * 下の予定の一覧は、横に払うと前後の日へ移る (左へ払うと次の日)。前後の日の一覧も横に並べて
 * 描いておき、払っている途中も途切れずに見えるようにする。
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
  onShiftDay,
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
  /** 下の一覧を横に払って、前後の日へ移る。 */
  onShiftDay: (day: Temporal.PlainDate) => void;
  onShiftMonth: (direction: 1 | -1) => void;
  /** ドラッグで動かしている予定。 */
  movingKey?: string | null;
}) {
  const dots = useMemo(() => {
    // 終日・日をまたぐ予定は横長の印、時刻付きの予定は丸 (終日を先に)。
    const map = new Map<string, { color: string; long: boolean }[]>();
    for (const item of items) {
      const long =
        showsInAllDayRow(item.local) ||
        Temporal.PlainDate.compare(item.local.firstDay, item.local.lastDay) !==
          0;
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
  /** 直前に押した日と、その時刻 (2 度押しを見分ける)。 */
  const lastTap = useRef<{ key: string; time: number } | null>(null);
  /** 日を押した。1 度目は選ぶだけ、同じ日の 2 度目で予定の一覧を出す。 */
  const tapDay = (day: Temporal.PlainDate) => {
    const key = day.toString();
    const now = performance.now();
    const last = lastTap.current;
    if (last && last.key === key && now - last.time < DOUBLE_TAP_MS) {
      lastTap.current = null;
      if (expanded) changeExpanded(false);
      return;
    }
    lastTap.current = { key, time: now };
    onSelectDay(day);
  };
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
        "relative grid grid-cols-7 overflow-hidden text-center",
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
            onClick={() => tapDay(day)}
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
            {chips ? null : (
              // 前後の月の日にも点を出す (日付の数字と同じく薄くする)。
              <span className={cn("flex gap-0.5", outside && "opacity-50")}>
                {(dots.get(key) ?? []).slice(0, 3).map((dot, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: 同じ色が並ぶので位置で見分ける
                    key={index}
                    data-calendar-dot=""
                    className={cn(
                      "h-1.5 rounded-full",
                      dot.long ? "w-3" : "w-1.5",
                    )}
                    style={{ background: dot.color }}
                  />
                ))}
              </span>
            )}
          </button>
        );
      })}
      {chips && (
        <WeekChips
          sunday={sunday}
          month={month}
          items={items}
          count={chipCount}
          movingKey={movingKey}
          onSelectDay={tapDay}
        />
      )}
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
            "flex min-h-0 flex-1 flex-col border-t",
            expanded && !dragging && "invisible",
          )}
        >
          {/* 横に払うと前後の日へ移る。前後の日の一覧も左右に並べて描いておく。 */}
          <PeriodSwipe
            axis="x"
            className="flex-1"
            resetKey={selected.toString()}
            onShift={(direction) =>
              onShiftDay(selected.add({ days: direction }))
            }
          >
            <div
              className={cn("relative min-h-0 flex-1", PAN_TRANSITION)}
              style={{ transform: "translateX(var(--pan, 0px))" }}
            >
              {([-1, 0, 1] as const).map((offset) => {
                const day = selected.add({ days: offset });
                return (
                  <div
                    key={day.toString()}
                    data-pan-current={offset === 0 ? "" : undefined}
                    data-agenda-day={day.toString()}
                    aria-hidden={offset !== 0 || undefined}
                    inert={offset !== 0}
                    className="absolute inset-y-0 w-full overflow-y-auto"
                    style={{ left: `${offset * 100}%` }}
                  >
                    <AgendaList
                      compact
                      items={items}
                      from={day}
                      to={day.add({ days: 1 })}
                      today={today}
                      holidays={holidays}
                      selectedKey={selectedKey}
                      emptyLabel="予定はありません。"
                      emptyAtTop
                      monthHeaders={false}
                      showEmptyDays
                      onSelect={onSelect}
                    />
                  </div>
                );
              })}
            </div>
          </PeriodSwipe>
        </div>
      </div>
    </div>
  );
}

/** つまみをこれ以上縦にずらしたら、向きに合わせて切り替える (px)。 */
const HANDLE_SWIPE_PX = 16;
/** つまみの行の高さ (px)。 */
const HANDLE_HEIGHT = 20;

/** 広げた表示で、予定の題名の帯が始まる高さ (日の上の余白 4px + 日付 28px + 間 2px)。 */
const CHIPS_TOP = 34;

/**
 * 広げた表示の、週の予定の題名。日をまたぐ予定は 1 本の帯にし、同じ予定は週の中で同じ段に
 * そろえる (PC の月の表示と同じ)。前後の週へ続く帯は、その側の角を丸めずに端まで伸ばし、
 * 矢印を付ける。入りきらない日は、最後の段に「+n」。
 */
function WeekChips({
  sunday,
  month,
  items,
  count,
  movingKey,
  onSelectDay,
}: {
  sunday: Temporal.PlainDate;
  month: Temporal.PlainDate;
  items: DisplayItem[];
  count: number;
  movingKey: string | null;
  onSelectDay: (day: Temporal.PlainDate) => void;
}) {
  const bars: { id: string; from: number; to: number }[] = [];
  const singles: { id: string; day: number; item: DisplayItem }[] = [];
  const byId = new Map<string, DisplayItem>();
  for (const item of items) {
    const from = sunday.until(item.local.firstDay).days;
    const to = sunday.until(item.local.lastDay).days;
    if (to < 0 || from > 6) continue;
    byId.set(item.key, item);
    if (from !== to || showsInAllDayRow(item.local)) {
      bars.push({ id: item.key, from: Math.max(0, from), to: Math.min(6, to) });
    } else {
      singles.push({ id: item.key, day: from, item });
    }
  }
  if (count === 0 || byId.size === 0) return null;
  singles.sort((a, b) =>
    Temporal.ZonedDateTime.compare(a.item.local.start, b.item.local.start),
  );
  const placed = layoutWeekRows(bars, singles);
  // 日ごとに、出せる段の数 (入りきらなければ最後の段を「+n」に使う)。
  const limits = Array.from({ length: 7 }, (_, day) => {
    const lanes = placed
      .filter((bar) => bar.from <= day && bar.to >= day)
      .map((bar) => bar.lane);
    const needed = lanes.length === 0 ? 0 : Math.max(...lanes) + 1;
    const limit = needed <= count ? count : count - 1;
    return { limit, hidden: lanes.filter((lane) => lane >= limit).length };
  });
  // 帯を、出せる日ごとのひと続きに分ける。
  const segments: { id: string; from: number; to: number; lane: number }[] = [];
  for (const bar of placed) {
    let start: number | null = null;
    for (let day = bar.from; day <= bar.to + 1; day++) {
      const fits = day <= bar.to && bar.lane < (limits[day]?.limit ?? 0);
      if (fits && start === null) start = day;
      if (!fits && start !== null) {
        segments.push({ id: bar.id, from: start, to: day - 1, lane: bar.lane });
        start = null;
      }
    }
  }
  const outside = (day: Temporal.PlainDate) =>
    day.month !== month.month || day.year !== month.year;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 text-left"
      style={{ top: CHIPS_TOP }}
    >
      {segments.map((segment) => {
        const item = byId.get(segment.id) as DisplayItem;
        // 日をまたぐ予定と終日の予定は塗りつぶし、1 日の時刻付きの予定は薄い色 (PC の月と同じ)。
        const solid =
          showsInAllDayRow(item.local) ||
          Temporal.PlainDate.compare(
            item.local.firstDay,
            item.local.lastDay,
          ) !== 0;
        const first = sunday.add({ days: segment.from });
        const last = sunday.add({ days: segment.to });
        const continuesBefore =
          Temporal.PlainDate.compare(item.local.firstDay, first) < 0;
        const continuesAfter =
          Temporal.PlainDate.compare(item.local.lastDay, last) > 0;
        // 前後の週へ続く側は、その週の端まで伸ばす。
        const left = continuesBefore && segment.from === 0 ? 0 : 1;
        const right = continuesAfter && segment.to === 6 ? 0 : 1;
        const faded = outside(first) && outside(last);
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: 押した日を選ぶのは日のボタンと同じ (キーボードでは日のボタンを使う)
          // biome-ignore lint/a11y/useKeyWithClickEvents: 同上
          <span
            key={`${segment.id}:${segment.from}`}
            // 長押しで予定のメニュー、長押しのあと動かすと別の日へ動かせる。
            data-calendar-item={item.key}
            onClick={(event) => {
              const box =
                event.currentTarget.parentElement?.getBoundingClientRect();
              if (!box) return;
              const index = Math.min(
                6,
                Math.max(
                  0,
                  Math.floor(((event.clientX - box.left) / box.width) * 7),
                ),
              );
              onSelectDay(sunday.add({ days: index }));
            }}
            className={cn(
              "pointer-events-auto absolute flex items-center gap-px overflow-hidden rounded-[3px] px-0.5 text-[10px] leading-[15px]",
              !solid && "text-foreground",
              continuesBefore && segment.from === 0 && "rounded-l-none",
              continuesAfter && segment.to === 6 && "rounded-r-none",
              faded && "opacity-50",
              item.declined && "opacity-60",
              movingKey === item.key && "shadow-md ring-1 ring-ring",
            )}
            style={{
              top: segment.lane * CHIP_ROW,
              height: CHIP_ROW - 1,
              left: `calc(100% / 7 * ${segment.from} + ${left}px)`,
              width: `calc(100% / 7 * ${segment.to - segment.from + 1} - ${left + right}px)`,
              background: solid ? item.color : timedBackground(item.color),
              color: solid ? allDayTextColor(item.color) : undefined,
            }}
          >
            {continuesBefore && segment.from === 0 && (
              <ChevronLeftIcon className="size-2.5 shrink-0" />
            )}
            {!solid && (
              <span
                className="mr-px size-1.5 shrink-0 rounded-full"
                style={{ background: item.color }}
              />
            )}
            <span
              className={cn(
                "min-w-0 truncate",
                item.declined && "line-through",
              )}
            >
              {itemTitle(item)}
            </span>
            {continuesAfter && segment.to === 6 && (
              <ChevronRightIcon className="ml-auto size-2.5 shrink-0" />
            )}
          </span>
        );
      })}
      {limits.map(({ limit, hidden }, day) =>
        hidden > 0 ? (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 曜日の位置
            key={day}
            className={cn(
              "absolute px-0.5 text-[10px] text-muted-foreground leading-[15px]",
              outside(sunday.add({ days: day })) && "opacity-50",
            )}
            style={{
              top: limit * CHIP_ROW,
              left: `calc(100% / 7 * ${day} + 1px)`,
            }}
          >
            +{hidden}
          </span>
        ) : null,
      )}
    </div>
  );
}
