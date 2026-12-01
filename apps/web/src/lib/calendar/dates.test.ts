import {
  type DateFormats,
  DEFAULT_DATE_FORMATS,
} from "@orbit/core/date-format";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import {
  dayWord,
  formatDayLabel,
  formatMinutes,
  formatOccurrenceExact,
  formatOccurrenceWhen,
  formatTime,
  minutesOnDay,
  shiftDate,
  shortMonthTitle,
  showsInAllDayRow,
  toLocal,
  viewRange,
  viewTitle,
  weekTitleParts,
} from "@/lib/calendar/dates";

const d = (value: string) => Temporal.PlainDate.from(value);
const tz = "Asia/Tokyo";
const formats = DEFAULT_DATE_FORMATS;
const occurrence = (fields: Record<string, unknown>) => ({
  eventId: "e",
  masterId: "e",
  recurrenceId: null,
  allDay: false,
  startAt: null,
  endAt: null,
  startDate: null,
  endDate: null,
  ...fields,
});

describe("viewRange", () => {
  it("週は日曜から", () => {
    const { from, to } = viewRange("week", d("2026-11-27"));
    expect([from.toString(), to.toString()]).toEqual([
      "2026-11-22",
      "2026-11-29",
    ]);
  });
  it("月はその月を含む週すべて", () => {
    const nov = viewRange("month", d("2026-11-27"));
    expect([nov.from.toString(), nov.to.toString()]).toEqual([
      "2026-11-01",
      "2026-12-06",
    ]);
    // 2026 年 5 月は金曜始まりで 6 週になる。
    const may = viewRange("month", d("2026-05-10"));
    expect([may.from.toString(), may.to.toString()]).toEqual([
      "2026-04-26",
      "2026-06-07",
    ]);
  });
});

describe("shiftDate", () => {
  it("月は 1 日に移ってから動かす (31 日から 2 月へ行ける)", () => {
    expect(shiftDate("month", d("2027-01-31"), 1).toString()).toBe(
      "2027-02-01",
    );
    expect(shiftDate("3day", d("2026-11-27"), -1).toString()).toBe(
      "2026-11-24",
    );
  });
});

describe("shortMonthTitle", () => {
  it("今年以外のときだけ年を付ける", () => {
    const today = d("2026-11-29");
    expect(shortMonthTitle(d("2026-12-01"), today)).toBe("12月");
    expect(shortMonthTitle(d("2027-01-01"), today)).toBe("2027年1月");
    expect(shortMonthTitle(d("2025-12-31"), today)).toBe("2025年12月");
  });
});

describe("viewTitle", () => {
  const today = d("2026-11-29");

  it("一覧の期間は月日。今年以外の日が入るときは、どちらも年付きの短い日付", () => {
    expect(viewTitle("agenda", d("2026-11-01"), today, formats)).toBe(
      "11/1〜11/30",
    );
    expect(viewTitle("agenda", d("2026-12-15"), today, formats)).toBe(
      "2026/12/15〜2027/01/13",
    );
  });

  it("日の表示は長い日付、月は年月", () => {
    expect(viewTitle("day", d("2026-11-27"), today, formats)).toBe(
      "2026年11月27日 (金)",
    );
    expect(viewTitle("month", d("2026-11-27"), today, formats)).toBe(
      "2026年11月",
    );
  });

  it("週の見出しは、年と週の番号、かかる月に分ける", () => {
    expect(weekTitleParts(d("2026-12-01"))).toEqual({
      week: "2026年第49週",
      months: "11月〜12月",
    });
    expect(weekTitleParts(d("2026-12-09"))).toEqual({
      week: "2026年第50週",
      months: "12月",
    });
    // 年をまたぐ週は、週の番号を数える年 (木曜日のある年) を出す。
    expect(weekTitleParts(d("2026-12-29"))).toEqual({
      week: "2026年第53週",
      months: "12月〜1月",
    });
    expect(weekTitleParts(d("2027-01-05"))).toEqual({
      week: "2027年第1週",
      months: "1月",
    });
  });

  it("週は、月や年をまたぐときに両方の月を出す", () => {
    expect(viewTitle("week", d("2026-11-18"), today, formats)).toBe(
      "2026年11月",
    );
    expect(viewTitle("week", d("2026-11-30"), today, formats)).toBe(
      "2026年11月〜12月",
    );
    expect(viewTitle("week", d("2026-12-29"), today, formats)).toBe(
      "2026年12月〜2027年1月",
    );
  });

  it("書式の設定に従う", () => {
    expect(
      viewTitle("day", d("2026-11-27"), today, {
        ...formats,
        longDateFormat: "yyyy/M/d (ddd)",
      }),
    ).toBe("2026/11/27 (金)");
  });
});

describe("日付と時刻の文字", () => {
  const today = d("2026-11-30");

  it("一昨日〜明後日は言葉", () => {
    expect(dayWord(d("2026-11-28"), today, formats)).toBe("一昨日");
    expect(dayWord(d("2026-11-29"), today, formats)).toBe("昨日");
    expect(dayWord(d("2026-11-30"), today, formats)).toBe("今日");
    expect(dayWord(d("2026-12-01"), today, formats)).toBe("明日");
    expect(dayWord(d("2026-12-02"), today, formats)).toBe("明後日");
    expect(dayWord(d("2026-12-03"), today, formats)).toBeNull();
    expect(dayWord(d("2026-11-27"), today, formats)).toBeNull();
    expect(
      dayWord(d("2026-12-01"), today, { ...formats, relativeDays: false }),
    ).toBeNull();
  });

  it("検索結果などの日付は、言葉か曜日付きの月日。今年以外は短い日付", () => {
    expect(formatDayLabel(d("2026-11-30"), today, formats)).toBe("今日");
    expect(formatDayLabel(d("2026-12-03"), today, formats)).toBe("12/3 (木)");
    expect(formatDayLabel(d("2027-01-05"), today, formats)).toBe(
      "2027/01/05 (火)",
    );
    expect(
      formatDayLabel(d("2026-12-03"), today, {
        ...formats,
        monthDayFormat: "M月d日 (ddd)",
      }),
    ).toBe("12月3日 (木)");
  });

  it("時刻は短い時刻の書式", () => {
    expect(formatTime({ hour: 9, minute: 5 }, formats)).toBe("9:05");
    expect(formatMinutes(13 * 60, formats)).toBe("13:00");
    expect(
      formatMinutes(13 * 60, { ...formats, shortTimeFormat: "tth:mm" }),
    ).toBe("午後1:00");
  });
});

describe("formatOccurrenceWhen", () => {
  const today = d("2026-11-30");
  const when = (
    over: Record<string, unknown>,
    style: DateFormats = formats,
    base = today,
  ) => {
    const local = toLocal(occurrence(over), tz);
    if (!local) throw new Error();
    return formatOccurrenceWhen(local, base, style);
  };

  it("時刻付きは、曜日付きの月日と時刻。一昨日〜明後日は言葉で出す", () => {
    expect(
      when({ startAt: "2026-12-03T01:00:00Z", endAt: "2026-12-03T02:00:00Z" }),
    ).toBe("12/3 (木) 10:00〜11:00");
    expect(
      when({ startAt: "2026-12-01T01:00:00Z", endAt: "2026-12-01T02:00:00Z" }),
    ).toBe("明日 10:00〜11:00");
    expect(
      when({ startAt: "2026-11-28T01:00:00Z", endAt: "2026-11-28T02:00:00Z" }),
    ).toBe("一昨日 10:00〜11:00");
  });

  it("終日は 1 日なら「終日」、複数日は範囲", () => {
    expect(
      when({ allDay: true, startDate: "2026-12-01", endDate: "2026-12-02" }),
    ).toBe("明日 終日");
    expect(
      when({ allDay: true, startDate: "2026-12-01", endDate: "2026-12-04" }),
    ).toBe("12/1〜12/3");
  });

  it("日をまたぐ予定は、開始と終了の両方に日付を 1 回ずつ付ける", () => {
    expect(
      when({ startAt: "2026-12-03T13:00:00Z", endAt: "2026-12-03T16:00:00Z" }),
    ).toBe("12/3 (木) 22:00〜12/4 (金) 1:00");
    expect(
      when({ startAt: "2026-11-30T14:00:00Z", endAt: "2026-11-30T16:00:00Z" }),
    ).toBe("今日 23:00〜明日 1:00");
  });

  it("言葉の付く日は日付を省き、言葉の付かない側だけ日付を出す", () => {
    expect(
      when({ startAt: "2026-12-01T03:00:00Z", endAt: "2026-12-03T00:00:00Z" }),
    ).toBe("明日 12:00〜12/3 (木) 9:00");
    expect(
      when(
        { startAt: "2026-12-30T03:00:00Z", endAt: "2027-01-03T00:00:00Z" },
        formats,
        d("2026-12-29"),
      ),
    ).toBe("明日 12:00〜2027/01/03 (日) 9:00");
  });

  it("開始か終了が今年以外なら、どちらも年付きの短い日付", () => {
    expect(
      when({ startAt: "2026-12-31T14:00:00Z", endAt: "2026-12-31T16:00:00Z" }),
    ).toBe("2026/12/31 (木) 23:00〜2027/01/01 (金) 1:00");
    expect(
      when({ allDay: true, startDate: "2026-12-30", endDate: "2027-01-04" }),
    ).toBe("2026/12/30〜2027/01/03");
    expect(
      when({ startAt: "2027-01-05T01:00:00Z", endAt: "2027-01-05T02:00:00Z" }),
    ).toBe("2027/01/05 (火) 10:00〜11:00");
    expect(
      when(
        { startAt: "2026-12-31T14:00:00Z", endAt: "2026-12-31T16:00:00Z" },
        formats,
        d("2026-12-30"),
      ),
    ).toBe("明日 23:00〜明後日 1:00");
  });

  it("言葉を使わない設定では、日付だけ", () => {
    expect(
      when(
        { startAt: "2026-12-01T01:00:00Z", endAt: "2026-12-01T02:00:00Z" },
        { ...formats, relativeDays: false },
      ),
    ).toBe("12/1 (火) 10:00〜11:00");
  });

  it("正確な日時は、長い日付と短い時刻", () => {
    const local = toLocal(
      occurrence({
        startAt: "2026-11-30T01:00:00Z",
        endAt: "2026-11-30T02:00:00Z",
      }),
      tz,
    );
    if (!local) throw new Error();
    expect(formatOccurrenceExact(local, formats)).toBe(
      "2026年11月30日 (月) 10:00〜11:00",
    );
  });
});

describe("toLocal と minutesOnDay", () => {
  it("時刻付きの予定を表示するタイムゾーンの時刻にする", () => {
    const local = toLocal(
      occurrence({
        startAt: "2026-11-27T01:00:00Z",
        endAt: "2026-11-27T02:30:00Z",
      }),
      tz,
    );
    if (!local) throw new Error();
    expect(minutesOnDay(local, d("2026-11-27"), tz)).toEqual({
      start: 600,
      end: 690,
    });
    expect(minutesOnDay(local, d("2026-11-28"), tz)).toBeNull();
  });

  it("日をまたぐ予定は、それぞれの日に分けてかかる。0 時ちょうどに終われば前の日まで", () => {
    const local = toLocal(
      occurrence({
        startAt: "2026-11-27T13:00:00Z", // 22:00
        endAt: "2026-11-27T15:00:00Z", // 翌 0:00
      }),
      tz,
    );
    if (!local) throw new Error();
    expect(local.lastDay.toString()).toBe("2026-11-27");
    expect(minutesOnDay(local, d("2026-11-27"), tz)).toEqual({
      start: 1320,
      end: 1440,
    });
    expect(minutesOnDay(local, d("2026-11-28"), tz)).toBeNull();
    expect(showsInAllDayRow(local)).toBe(false);
  });

  it("終日の予定は終わりの日を含まない", () => {
    const local = toLocal(
      occurrence({
        allDay: true,
        startDate: "2026-11-27",
        endDate: "2026-11-30",
      }),
      tz,
    );
    if (!local) throw new Error();
    expect([local.firstDay.toString(), local.lastDay.toString()]).toEqual([
      "2026-11-27",
      "2026-11-29",
    ]);
    expect(showsInAllDayRow(local)).toBe(true);
  });
});
