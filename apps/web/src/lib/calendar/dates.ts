import {
  type DateFormats,
  type DateParts,
  formatDateParts,
  formatDayOnly,
  formatDayWithWeekday,
  relativeDayWord,
} from "@orbit/core/date-format";
import { Temporal } from "temporal-polyfill";
import type { Occurrence } from "@/lib/calendar/api";
import { currentDateStyle } from "@/lib/date-format-settings";

/**
 * カレンダーの日付の計算。日付は Temporal (temporal-polyfill)、表示は設定「日付と時刻」の書式。
 * 週は日曜から始める。
 */

export type CalendarView =
  | "day"
  | "3day"
  | "week"
  | "month"
  | "year"
  | "agenda";

export const CALENDAR_VIEWS: readonly CalendarView[] = [
  "day",
  "3day",
  "week",
  "month",
  "year",
  "agenda",
];

/** 予定一覧で一度に出す日数。 */
export const AGENDA_DAYS = 30;

export function localTimeZone(): string {
  return Temporal.Now.timeZoneId();
}

export function todayIn(timeZone: string): Temporal.PlainDate {
  return Temporal.Now.plainDateISO(timeZone);
}

/** その日を含む週の日曜日。 */
export function startOfWeek(date: Temporal.PlainDate): Temporal.PlainDate {
  return date.subtract({ days: date.dayOfWeek % 7 });
}

/** 表示する日の範囲 [from, to)。月は、その月を含む週をすべて (5 か 6 週)。 */
export function viewRange(
  view: CalendarView,
  date: Temporal.PlainDate,
): { from: Temporal.PlainDate; to: Temporal.PlainDate } {
  switch (view) {
    case "day":
      return { from: date, to: date.add({ days: 1 }) };
    case "3day":
      return { from: date, to: date.add({ days: 3 }) };
    case "week": {
      const from = startOfWeek(date);
      return { from, to: from.add({ days: 7 }) };
    }
    case "month": {
      const first = date.with({ day: 1 });
      const from = startOfWeek(first);
      const last = first.add({ months: 1 });
      const weeks = Math.ceil(from.until(last).days / 7);
      return { from, to: from.add({ days: weeks * 7 }) };
    }
    case "year": {
      const from = date.with({ month: 1, day: 1 });
      return { from, to: from.add({ years: 1 }) };
    }
    case "agenda":
      return { from: date, to: date.add({ days: AGENDA_DAYS }) };
  }
}

/** 前後の期間へ動かす。 */
export function shiftDate(
  view: CalendarView,
  date: Temporal.PlainDate,
  direction: 1 | -1,
): Temporal.PlainDate {
  switch (view) {
    case "day":
      return date.add({ days: direction });
    case "3day":
      return date.add({ days: 3 * direction });
    case "week":
      return date.add({ weeks: direction });
    case "month":
      return date.with({ day: 1 }).add({ months: direction });
    case "year":
      return date.with({ month: 1, day: 1 }).add({ years: direction });
    case "agenda":
      return date.add({ days: AGENDA_DAYS * direction });
  }
}

export function daysBetween(
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
): Temporal.PlainDate[] {
  const days: Temporal.PlainDate[] = [];
  for (let day = from; Temporal.PlainDate.compare(day, to) < 0; ) {
    days.push(day);
    day = day.add({ days: 1 });
  }
  return days;
}

/** 日曜 0 〜 土曜 6。 */
export function weekdayIndex(date: Temporal.PlainDate): number {
  return date.dayOfWeek % 7;
}

export const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

/** 書式に渡す日付の値。 */
function dateParts(date: Temporal.PlainDate): DateParts {
  return {
    year: date.year,
    month: date.month,
    day: date.day,
    weekday: weekdayIndex(date),
  };
}

/** 「2026年11月」。 */
function monthTitle(date: Temporal.PlainDate): string {
  return `${date.year}年${date.month}月`;
}

/**
 * 今日・昨日・明日などの言葉 (一昨日〜明後日)。それ以外の日と、言葉を使わない設定では null。
 */
export function dayWord(
  date: Temporal.PlainDate,
  today: Temporal.PlainDate,
  style: DateFormats = currentDateStyle(),
): string | null {
  if (!style.relativeDays) return null;
  return relativeDayWord(today.until(date, { largestUnit: "days" }).days);
}

/**
 * 上の帯に出す見出し。日の表示は長い日付、週などは年月 (月や年をまたぐときは
 * 「2026年11月〜12月」「2026年12月〜2027年1月」)。一覧の期間は月日で、今年以外の日が
 * 入るときはどちらも年付きの短い日付にする。
 */
export function viewTitle(
  view: CalendarView,
  date: Temporal.PlainDate,
  today?: Temporal.PlainDate,
  style: DateFormats = currentDateStyle(),
): string {
  if (view === "day") {
    return formatDateParts(dateParts(date), style.longDateFormat);
  }
  if (view === "year") return `${date.year}年`;
  if (view === "month") return monthTitle(date);
  const range = viewRange(view, date);
  const first = view === "agenda" ? date : range.from;
  const last = range.to.subtract({ days: 1 });
  if (view === "agenda") {
    const withYear =
      !!today && (first.year !== today.year || last.year !== today.year);
    return `${formatDayOnly(dateParts(first), style, withYear)}〜${formatDayOnly(dateParts(last), style, withYear)}`;
  }
  if (first.year !== last.year) {
    return `${monthTitle(first)}〜${monthTitle(last)}`;
  }
  if (first.month !== last.month) {
    return `${monthTitle(first)}〜${last.month}月`;
  }
  return monthTitle(first);
}

/**
 * 週の表示の見出し。week は「2026年第49週」、months はその週にかかる月 (「12月」「11月〜12月」)。
 * 週の番号は ISO 8601 の数え方 (その週の木曜日がある年の、何番目の週か)。日曜始まりの週でも、
 * 真ん中の水曜日は同じ ISO の週に入るので、水曜日で数える。
 */
export function weekTitleParts(date: Temporal.PlainDate): {
  week: string;
  months: string;
} {
  const first = startOfWeek(date);
  const last = first.add({ days: 6 });
  const middle = first.add({ days: 3 });
  return {
    week: `${middle.yearOfWeek ?? middle.year}年第${middle.weekOfYear ?? 1}週`,
    months:
      first.month === last.month
        ? `${first.month}月`
        : `${first.month}月〜${last.month}月`,
  };
}

/** 狭い画面の見出し (「11月」など)。今年以外なら年も付ける (「2027年1月」)。 */
export function shortMonthTitle(
  date: Temporal.PlainDate,
  today: Temporal.PlainDate,
): string {
  return date.year === today.year
    ? `${date.month}月`
    : `${date.year}年${date.month}月`;
}

/** 月日 (「11/30」。設定の「月日」の書式)。 */
export function formatMonthDay(
  date: Temporal.PlainDate,
  style: DateFormats = currentDateStyle(),
): string {
  return formatDateParts(dateParts(date), style.monthDayFormat);
}

/**
 * 曜日を添えた日付 (「12/3 (木)」)。今年以外の日は年付きの短い日付 (「2027/01/05 (火)」)。
 * 一昨日〜明後日は、言葉だけにする (「今日」)。
 */
export function formatDayLabel(
  date: Temporal.PlainDate,
  today: Temporal.PlainDate,
  style: DateFormats = currentDateStyle(),
): string {
  return (
    dayWord(date, today, style) ??
    formatDayWithWeekday(dateParts(date), style, date.year !== today.year)
  );
}

/** 「12/31 まで」などに使う日付。今年以外の日は年付きの短い日付。 */
export function formatPlainDay(
  date: Temporal.PlainDate,
  today: Temporal.PlainDate,
  style: DateFormats = currentDateStyle(),
): string {
  return formatDayOnly(dateParts(date), style, date.year !== today.year);
}

/** 時刻 (「9:30」。設定の「短い時刻」の書式)。 */
export function formatTime(
  value: { hour: number; minute: number; second?: number },
  style: DateFormats = currentDateStyle(),
): string {
  return formatDateParts(
    { hour: value.hour, minute: value.minute, second: value.second ?? 0 },
    style.shortTimeFormat,
  );
}

/** 0 時からの分を時刻にする (時刻の目盛りなど)。 */
export function formatMinutes(
  minutes: number,
  style: DateFormats = currentDateStyle(),
): string {
  return formatTime(
    { hour: Math.floor(minutes / 60) % 24, minute: minutes % 60 },
    style,
  );
}

/** 回を、表示するタイムゾーンでの日時にした形。 */
export type LocalOccurrence = {
  occurrence: Occurrence;
  allDay: boolean;
  /** 終日: その日の 0 時。時刻付き: 開始と終了。 */
  start: Temporal.ZonedDateTime;
  end: Temporal.ZonedDateTime;
  /** 最初の日と最後の日 (終わりの日を含む)。 */
  firstDay: Temporal.PlainDate;
  lastDay: Temporal.PlainDate;
};

export function toLocal(
  occurrence: Occurrence,
  timeZone: string,
): LocalOccurrence | null {
  if (occurrence.allDay) {
    if (!occurrence.startDate) return null;
    const firstDay = Temporal.PlainDate.from(occurrence.startDate);
    const endDate = occurrence.endDate
      ? Temporal.PlainDate.from(occurrence.endDate)
      : firstDay.add({ days: 1 });
    const lastDay =
      Temporal.PlainDate.compare(endDate, firstDay) > 0
        ? endDate.subtract({ days: 1 })
        : firstDay;
    return {
      occurrence,
      allDay: true,
      start: firstDay.toZonedDateTime(timeZone),
      end: lastDay.add({ days: 1 }).toZonedDateTime(timeZone),
      firstDay,
      lastDay,
    };
  }
  if (!occurrence.startAt) return null;
  const start = Temporal.Instant.from(occurrence.startAt).toZonedDateTimeISO(
    timeZone,
  );
  const endRaw = Temporal.Instant.from(
    occurrence.endAt ?? occurrence.startAt,
  ).toZonedDateTimeISO(timeZone);
  const end =
    Temporal.ZonedDateTime.compare(endRaw, start) < 0 ? start : endRaw;
  // 0 時ちょうどに終わる予定は、前の日までとして扱う。
  const endsAtMidnight =
    end.hour === 0 &&
    end.minute === 0 &&
    end.second === 0 &&
    Temporal.ZonedDateTime.compare(end, start) > 0;
  const lastDay = endsAtMidnight
    ? end.toPlainDate().subtract({ days: 1 })
    : end.toPlainDate();
  return {
    occurrence,
    allDay: false,
    start,
    end,
    firstDay: start.toPlainDate(),
    lastDay,
  };
}

/** 時刻付きでも、24 時間以上続く予定は終日の段に出す。 */
export function showsInAllDayRow(local: LocalOccurrence): boolean {
  if (local.allDay) return true;
  return local.start.until(local.end, { largestUnit: "hours" }).hours >= 24;
}

/** その日の何分目から何分目までにかかるか (0〜1440、壁時計の時刻)。かからなければ null。 */
export function minutesOnDay(
  local: LocalOccurrence,
  day: Temporal.PlainDate,
  timeZone: string,
): { start: number; end: number } | null {
  const dayStart = day.toZonedDateTime(timeZone);
  const dayEnd = day.add({ days: 1 }).toZonedDateTime(timeZone);
  const cmp = Temporal.ZonedDateTime.compare;
  if (cmp(local.start, dayEnd) >= 0) return null;
  const zeroLength = cmp(local.start, local.end) === 0;
  if (cmp(local.end, dayStart) < 0) return null;
  if (cmp(local.end, dayStart) === 0 && !zeroLength) return null;
  const start =
    cmp(local.start, dayStart) <= 0
      ? 0
      : local.start.hour * 60 + local.start.minute;
  const end =
    cmp(local.end, dayEnd) >= 0 ? 1440 : local.end.hour * 60 + local.end.minute;
  return { start, end: Math.max(end, start) };
}

/** 日時の文字列の一部。word が true なら「今日」などの言葉 (画面では灰色にする)。 */
export type WhenPart = { text: string; word: boolean };

/**
 * 予定の日時 (予定の詳細、招待、競合の一覧)。
 * 「12/3 (木) 10:00〜11:00」「12/3 (木) 終日」「12/1〜12/3」「12/3 (木) 23:00〜12/4 (金) 1:00」。
 * 一昨日〜明後日の日は、日付の代わりに言葉で出す (「今日 11:00〜13:00」「明日 終日」
 * 「明日 12:00〜12/3 (木) 9:00」)。開始か終了が今年以外なら、日付はどちらも年付きの短い日付にする。
 */
export function formatOccurrenceWhen(
  local: LocalOccurrence,
  today: Temporal.PlainDate = Temporal.Now.plainDateISO(local.start.timeZoneId),
  style: DateFormats = currentDateStyle(),
): string {
  return occurrenceWhenParts(local, today, style)
    .map((part) => part.text)
    .join("");
}

/** formatOccurrenceWhen を、言葉の部分 (word) とそれ以外に分けたもの。 */
export function occurrenceWhenParts(
  local: LocalOccurrence,
  today: Temporal.PlainDate = Temporal.Now.plainDateISO(local.start.timeZoneId),
  style: DateFormats = currentDateStyle(),
): WhenPart[] {
  const first = local.allDay ? local.firstDay : local.start.toPlainDate();
  const last = local.allDay ? local.lastDay : local.end.toPlainDate();
  const withYear = first.year !== today.year || last.year !== today.year;
  const oneDay = Temporal.PlainDate.compare(first, last) === 0;
  const day = (date: Temporal.PlainDate): WhenPart => {
    const word = dayWord(date, today, style);
    return word
      ? { text: word, word: true }
      : {
          text: formatDayWithWeekday(dateParts(date), style, withYear),
          word: false,
        };
  };
  const plain = (text: string): WhenPart => ({ text, word: false });
  if (local.allDay) {
    if (oneDay) return [day(first), plain(" 終日")];
    return [
      plain(
        `${formatDayOnly(dateParts(first), style, withYear)}〜${formatDayOnly(dateParts(last), style, withYear)}`,
      ),
    ];
  }
  const start = formatTime(local.start, style);
  const end = formatTime(local.end, style);
  if (oneDay) return [day(first), plain(` ${start}〜${end}`)];
  return [day(first), plain(` ${start}〜`), day(last), plain(` ${end}`)];
}

/**
 * マウスを乗せたときに出す、予定の正確な日時 (長い日付と短い時刻)。
 * 「2026年11月30日 (月) 10:00〜11:00」「2026年12月1日 (火) 終日」。
 */
export function formatOccurrenceExact(
  local: LocalOccurrence,
  style: DateFormats = currentDateStyle(),
): string {
  const long = (date: Temporal.PlainDate) =>
    formatDateParts(dateParts(date), style.longDateFormat);
  if (local.allDay) {
    if (Temporal.PlainDate.compare(local.firstDay, local.lastDay) === 0) {
      return `${long(local.firstDay)} 終日`;
    }
    return `${long(local.firstDay)}〜${long(local.lastDay)}`;
  }
  const first = local.start.toPlainDate();
  const last = local.end.toPlainDate();
  const start = formatTime(local.start, style);
  const end = formatTime(local.end, style);
  if (Temporal.PlainDate.compare(first, last) === 0) {
    return `${long(first)} ${start}〜${end}`;
  }
  return `${long(first)} ${start}〜${long(last)} ${end}`;
}

/** URL などに使う日付の文字列。 */
export function parsePlainDate(
  value: string | null,
): Temporal.PlainDate | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value);
  } catch {
    return null;
  }
}
