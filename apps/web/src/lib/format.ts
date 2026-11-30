import {
  type DateFormats,
  DEFAULT_DATE_FORMATS,
  formatDateParts,
  relativeDayWord,
} from "@orbit/core/date-format";
import type { Address } from "@/lib/api";

export {
  DATE_FORMAT_MAX_LENGTH,
  type DateFormats,
  DEFAULT_DATE_FORMATS,
} from "@orbit/core/date-format";

/** 日時の出し方 (設定で変えられる)。 */
export type DateStyle = DateFormats & {
  /**
   * 一覧の、一昨日より前の日付の出し方。auto は日付だけ、datetime は日付と時刻。
   * 一昨日までは、どちらも「今日 9:05」のように言葉と時刻で出す。
   */
  listDate: "auto" | "datetime";
};

/** 12 時間制を選んでいた端末の設定を移すときの時刻の書式。 */
export const HOUR12_TIME_FORMATS = {
  shortTimeFormat: "tth:mm",
  longTimeFormat: "tth:mm:ss",
} as const;

export const DEFAULT_DATE_STYLE: DateStyle = {
  listDate: "auto",
  ...DEFAULT_DATE_FORMATS,
};
const defaultStyle = DEFAULT_DATE_STYLE;

/** 書式に従って日時 (端末のタイムゾーン) を文字にする。書式が空なら空文字。 */
export function formatDateWith(date: Date, format: string): string {
  return formatDateParts(
    {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      weekday: date.getDay(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
    },
    format,
  );
}

function parse(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 今日から何日離れた日か (昨日は -1、明日は 1)。日付は端末のタイムゾーンの 0 時で区切る。 */
function dayOffset(date: Date, now: Date): number {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 夏時間で 1 日が 23 / 25 時間になる日があるので、丸める。
  return Math.round((day.getTime() - today.getTime()) / DAY_MS);
}

/** 今日・昨日・一昨日なら、その言葉。それより前や先の日と、言葉を使わない設定では null。 */
function pastDayWord(date: Date, now: Date, style: DateStyle): string | null {
  if (!style.relativeDays) return null;
  return relativeDayWord(dayOffset(date, now), "past");
}

/** 今日・明日・明後日なら、その言葉。それより先や前の日と、言葉を使わない設定では null。 */
function futureDayWord(date: Date, now: Date, style: DateStyle): string | null {
  if (!style.relativeDays) return null;
  return relativeDayWord(dayOffset(date, now), "future");
}

/**
 * 一覧用の短い日時。一昨日までは「今日 9:05」「昨日 18:40」「一昨日 7:10」、
 * それより前は今年なら月日、去年以前は短い日付。
 * 設定で「常に日付と時刻」にしていれば、一昨日より前の日付にも時刻を付ける。
 */
export function formatListDate(
  value: string,
  now = new Date(),
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  const time = formatDateWith(date, style.shortTimeFormat);
  const word = pastDayWord(date, now, style);
  if (word) return `${word} ${time}`;
  const day = formatDateWith(
    date,
    date.getFullYear() === now.getFullYear()
      ? style.monthDayFormat
      : style.shortDateFormat,
  );
  if (style.listDate === "datetime") return `${day} ${time}`;
  // 言葉を使わない設定では、今日のメールは時刻だけ。
  return dayOffset(date, now) === 0 ? time : day;
}

/**
 * テーブル表示の日時の列。一昨日までは「今日 9:05」「昨日 18:40」「一昨日 7:10」、
 * それより前は短い日付と時刻 (標準は 2026/11/24 9:35)。
 */
export function formatTableDate(
  value: string,
  now = new Date(),
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  const time = formatDateWith(date, style.shortTimeFormat);
  const word = pastDayWord(date, now, style);
  if (word) return `${word} ${time}`;
  // 言葉を使わない設定では、今日のメールは時刻だけ。
  if (dayOffset(date, now) === 0) return time;
  return `${formatDateWith(date, style.shortDateFormat)} ${time}`;
}

/** 短い日付だけ (登録日など)。 */
export function formatShortDate(
  value: string | Date,
  style: DateStyle = defaultStyle,
): string {
  const date = value instanceof Date ? value : parse(value);
  return date ? formatDateWith(date, style.shortDateFormat) : "";
}

/** 短い時刻だけ (保存した時刻など)。 */
export function formatShortTime(
  value: string | Date,
  style: DateStyle = defaultStyle,
): string {
  const date = value instanceof Date ? value : parse(value);
  return date ? formatDateWith(date, style.shortTimeFormat) : "";
}

/** メールの見出し用の日時 (長い日付 + 短い時刻)。 */
export function formatFullDate(
  value: string,
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  return `${formatDateWith(date, style.longDateFormat)} ${formatDateWith(date, style.shortTimeFormat)}`;
}

/**
 * ホバーで出す正確な日時 (長い日付 + 長い時刻。標準は 2026年11月24日 (火) 9:35:12)。
 * 一覧などの短い日時に添えて、年月日・曜日・秒まで読めるようにする。
 */
export function formatExactDate(
  value: string,
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  return `${formatDateWith(date, style.longDateFormat)} ${formatDateWith(date, style.longTimeFormat)}`;
}

/**
 * 1 通表示の見出しの日時。一昨日までは「今日 9:05」「昨日 18:40」「一昨日 7:10」、
 * それより前は長い日付と短い時刻。広げた詳細 (受信日時など) は常に formatFullDate。
 */
export function formatHeaderDate(
  value: string,
  now = new Date(),
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  const word = pastDayWord(date, now, style);
  if (!word) return formatFullDate(value, style);
  return `${word} ${formatDateWith(date, style.shortTimeFormat)}`;
}

/**
 * 予約送信の日時。明後日までは「今日 20:00」「明日 8:00」「明後日 8:00」、
 * それより先 (と過ぎた日) はメールの見出しと同じ長い日付と短い時刻。
 */
export function formatScheduledDate(
  value: string,
  now = new Date(),
  style: DateStyle = defaultStyle,
): string {
  const date = parse(value);
  if (!date) return "";
  const word = futureDayWord(date, now, style);
  if (!word) return formatFullDate(value, style);
  return `${word} ${formatDateWith(date, style.shortTimeFormat)}`;
}

export function addressLabel(address: Address | undefined): string {
  if (!address) return "(差出人なし)";
  return address.name?.trim() || address.address;
}

export function addressFull(address: Address): string {
  return address.name?.trim()
    ? `${address.name.trim()} <${address.address}>`
    : address.address;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
