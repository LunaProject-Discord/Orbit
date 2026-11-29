import { Temporal } from "temporal-polyfill";
import type { LocalOccurrence } from "@/lib/calendar/dates";

/** 予定をドラッグしたときの刻み (分)。 */
export const DRAG_SNAP = 15;
/** 1 日の分。 */
const DAY_MINUTES = 24 * 60;

/** move: 予定ごと動かす。start / end: 上 / 下の端をずらして開始 / 終了を変える。 */
export type DragMode = "move" | "start" | "end";

/** 指 (マウス) の下の場所。minutes は時間の格子の上なら 0〜1440、日だけの所 (月・終日の段) では null。 */
export type DragPoint = { day: Temporal.PlainDate; minutes: number | null };

function snap(minutes: number): number {
  return Math.round(minutes / DRAG_SNAP) * DRAG_SNAP;
}

/** 時刻付きの予定の最後の日 (0 時ちょうどに終わる予定は前の日まで)。 */
function lastDayOf(
  start: Temporal.ZonedDateTime,
  end: Temporal.ZonedDateTime,
): Temporal.PlainDate {
  const atMidnight =
    end.hour === 0 &&
    end.minute === 0 &&
    end.second === 0 &&
    Temporal.ZonedDateTime.compare(end, start) > 0;
  return atMidnight
    ? end.toPlainDate().subtract({ days: 1 })
    : end.toPlainDate();
}

function timed(
  local: LocalOccurrence,
  start: Temporal.PlainDateTime,
  end: Temporal.PlainDateTime,
  timeZone: string,
): LocalOccurrence {
  const zonedStart = start.toZonedDateTime(timeZone);
  const zonedEnd = end.toZonedDateTime(timeZone);
  return {
    ...local,
    start: zonedStart,
    end: zonedEnd,
    firstDay: zonedStart.toPlainDate(),
    lastDay: lastDayOf(zonedStart, zonedEnd),
  };
}

/** その日のその分の日時。 */
function at(point: DragPoint & { minutes: number }): Temporal.PlainDateTime {
  return point.day.toPlainDateTime().add({ minutes: point.minutes });
}

/**
 * ドラッグした先での予定の日時。origin はつかんだ場所、current は今の場所。
 *
 * - 時間の格子の上で時刻付きの予定を動かすと、つかんだ所からずらした分だけ動かし、開始を
 *   15 分刻みにそろえる (長さは変えない)。
 * - 端をずらすと、その端を指の所 (15 分刻み) へ動かす。開始と終了の間は 15 分より短くしない。
 * - 終日の予定や、月・終日の段の上では、日だけを動かす (時刻はそのまま)。
 */
export function draggedLocal(
  local: LocalOccurrence,
  mode: DragMode,
  origin: DragPoint,
  current: DragPoint,
  timeZone: string,
): LocalOccurrence {
  if (mode !== "move") {
    // 端をずらせるのは、時間の格子の上の時刻付きの予定だけ。
    if (local.allDay || current.minutes === null) return local;
    return resized(
      local,
      mode,
      { ...current, minutes: current.minutes },
      timeZone,
    );
  }
  const days = origin.day.until(current.day).days;
  if (local.allDay) {
    const firstDay = local.firstDay.add({ days });
    const lastDay = local.lastDay.add({ days });
    return {
      ...local,
      start: firstDay.toZonedDateTime(timeZone),
      end: lastDay.add({ days: 1 }).toZonedDateTime(timeZone),
      firstDay,
      lastDay,
    };
  }
  if (origin.minutes === null || current.minutes === null) {
    return timed(
      local,
      local.start.toPlainDateTime().add({ days }),
      local.end.toPlainDateTime().add({ days }),
      timeZone,
    );
  }
  const start = local.start.toPlainDateTime();
  const length = start.until(local.end.toPlainDateTime(), {
    largestUnit: "minutes",
  }).minutes;
  const moved = start.add({
    minutes: Math.round(
      days * DAY_MINUTES + (current.minutes - origin.minutes),
    ),
  });
  const dayStart = moved.toPlainDate().toPlainDateTime();
  const newStart = dayStart.add({
    minutes: snap(dayStart.until(moved, { largestUnit: "minutes" }).minutes),
  });
  return timed(local, newStart, newStart.add({ minutes: length }), timeZone);
}

function resized(
  local: LocalOccurrence,
  mode: "start" | "end",
  current: DragPoint & { minutes: number },
  timeZone: string,
): LocalOccurrence {
  const point = at({ ...current, minutes: snap(current.minutes) });
  const start = local.start.toPlainDateTime();
  const end = local.end.toPlainDateTime();
  if (mode === "start") {
    const latest = end.subtract({ minutes: DRAG_SNAP });
    const newStart =
      Temporal.PlainDateTime.compare(point, latest) > 0 ? latest : point;
    return timed(local, newStart, end, timeZone);
  }
  const earliest = start.add({ minutes: DRAG_SNAP });
  const newEnd =
    Temporal.PlainDateTime.compare(point, earliest) < 0 ? earliest : point;
  return timed(local, start, newEnd, timeZone);
}

/** 日時が変わったか。 */
export function sameTime(a: LocalOccurrence, b: LocalOccurrence): boolean {
  return (
    a.allDay === b.allDay &&
    Temporal.ZonedDateTime.compare(a.start, b.start) === 0 &&
    Temporal.ZonedDateTime.compare(a.end, b.end) === 0
  );
}
