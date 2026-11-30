/**
 * 日付と時刻の書式 (設定「日付と時刻」)。画面 (Web)、端末の通知、サーバーの通知が同じものを使う。
 * ブラウザーでも読むので、Node 専用の import を入れない。
 *
 * 書き方は Windows の「地域」の設定と同じ。
 * yyyy / yy (年)、M / MM / MMM (月)、d / dd (日)、ddd / dddd (曜日)、
 * H / HH (24 時間制)、h / hh (12 時間制)、tt (午前 / 午後)、m / mm (分)、s / ss (秒)。
 * それ以外の文字はそのまま出る。記号の文字を出すときは '…' で囲むか \ を前に付ける。
 */
export type DateFormats = {
  /** 短い日付 (今年以外の日付)。 */
  shortDateFormat: string;
  /** 月日 (今年の日付)。 */
  monthDayFormat: string;
  /** 長い日付 (見出し、ホバーで出す正確な日時)。 */
  longDateFormat: string;
  /** 短い時刻。 */
  shortTimeFormat: string;
  /** 長い時刻 (ホバーで出す正確な日時)。 */
  longTimeFormat: string;
  /** 一昨日〜明後日を「今日」「昨日」「明日」などの言葉で出す。 */
  relativeDays: boolean;
};

export const DEFAULT_DATE_FORMATS: DateFormats = {
  shortDateFormat: "yyyy/MM/dd",
  monthDayFormat: "M/d",
  longDateFormat: "yyyy年M月d日 (ddd)",
  shortTimeFormat: "H:mm",
  longTimeFormat: "H:mm:ss",
  relativeDays: true,
};

/** 書式に使える文字数の上限。 */
export const DATE_FORMAT_MAX_LENGTH = 64;

const FORMAT_KEYS = [
  "shortDateFormat",
  "monthDayFormat",
  "longDateFormat",
  "shortTimeFormat",
  "longTimeFormat",
] as const;

/** 保存してあった値から書式を読む。形の合わない項目は標準の値にする。 */
export function readDateFormats(saved: unknown): DateFormats {
  const record =
    typeof saved === "object" && saved !== null
      ? (saved as Record<string, unknown>)
      : {};
  const result = { ...DEFAULT_DATE_FORMATS };
  for (const key of FORMAT_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      result[key] = value.slice(0, DATE_FORMAT_MAX_LENGTH);
    }
  }
  if (typeof record.relativeDays === "boolean") {
    result.relativeDays = record.relativeDays;
  }
  return result;
}

/** 書式にする日時 (その場所の壁時計の値)。使わない項目は省ける。 */
export type DateParts = {
  year?: number;
  /** 1〜12。 */
  month?: number;
  day?: number;
  /** 日曜 0 〜 土曜 6。 */
  weekday?: number;
  hour?: number;
  minute?: number;
  second?: number;
};

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const TOKEN =
  /'[^']*'?|"[^"]*"?|\\.?|yyyy|yy|y|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt/g;

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** 書式に従って日時を文字にする。書式が空なら空文字。 */
export function formatDateParts(parts: DateParts, format: string): string {
  const year = parts.year ?? 0;
  const month = parts.month ?? 1;
  const day = parts.day ?? 1;
  const weekday = parts.weekday ?? 0;
  const hour = parts.hour ?? 0;
  const minute = parts.minute ?? 0;
  const second = parts.second ?? 0;
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return format.replace(TOKEN, (token) => {
    switch (token) {
      case "yyyy":
        return pad(year, 4);
      case "yy":
        return pad(year % 100);
      case "y":
        return String(year % 100);
      case "MMMM":
      case "MMM":
        return `${month}月`;
      case "MM":
        return pad(month);
      case "M":
        return String(month);
      case "dddd":
        return `${WEEKDAYS[weekday]}曜日`;
      case "ddd":
        return WEEKDAYS[weekday] ?? "";
      case "dd":
        return pad(day);
      case "d":
        return String(day);
      case "HH":
        return pad(hour);
      case "H":
        return String(hour);
      case "hh":
        return pad(hour12);
      case "h":
        return String(hour12);
      case "mm":
        return pad(minute);
      case "m":
        return String(minute);
      case "ss":
        return pad(second);
      case "s":
        return String(second);
      case "tt":
        return hour < 12 ? "午前" : "午後";
    }
    // 囲んだ文字 ('…' / "…") と \ の後ろの 1 文字は、そのまま出す。
    if (token.startsWith("\\")) return token.slice(1);
    const quote = token[0];
    const closed = token.length > 1 && token.endsWith(quote ?? "");
    return token.slice(1, closed ? -1 : undefined);
  });
}

/** 書式に曜日 (ddd / dddd) が入っているか。 */
function hasWeekday(format: string): boolean {
  return (format.match(TOKEN) ?? []).some(
    (token) => token === "ddd" || token === "dddd",
  );
}

/**
 * 曜日を添えた日付 (「12/1 (火)」。年付きは「2027/01/05 (火)」)。
 * 今年の日付は月日、年も要るときは短い日付の書式を使い、書式に曜日が無ければ後ろに足す。
 */
export function formatDayWithWeekday(
  parts: DateParts,
  formats: DateFormats,
  withYear: boolean,
): string {
  const format = withYear ? formats.shortDateFormat : formats.monthDayFormat;
  const text = formatDateParts(parts, format);
  return hasWeekday(format)
    ? text
    : `${text} (${WEEKDAYS[parts.weekday ?? 0]})`;
}

/** 曜日を添えない日付 (「12/1」。年付きは「2027/01/05」)。 */
export function formatDayOnly(
  parts: DateParts,
  formats: DateFormats,
  withYear: boolean,
): string {
  return formatDateParts(
    parts,
    withYear ? formats.shortDateFormat : formats.monthDayFormat,
  );
}

const DAY_WORDS: Record<number, string> = {
  [-2]: "一昨日",
  [-1]: "昨日",
  0: "今日",
  1: "明日",
  2: "明後日",
};

/**
 * 今日から offset 日離れた日の言葉 (昨日は -1、明日は 1)。一昨日〜明後日の外は null。
 * range で、過ぎた日だけ (past)・先の日だけ (future) にも絞れる。
 */
export function relativeDayWord(
  offset: number,
  range: "both" | "past" | "future" = "both",
): string | null {
  if (range === "past" && offset > 0) return null;
  if (range === "future" && offset < 0) return null;
  return DAY_WORDS[offset] ?? null;
}
