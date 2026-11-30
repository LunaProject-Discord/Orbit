import { describe, expect, it } from "vitest";
import {
  type DateStyle,
  DEFAULT_DATE_FORMATS,
  formatDateWith,
  formatExactDate,
  formatFullDate,
  formatHeaderDate,
  formatListDate,
  formatScheduledDate,
  formatTableDate,
} from "./format";

const style = (formats: Partial<DateStyle> = {}): DateStyle => ({
  listDate: "auto",
  ...DEFAULT_DATE_FORMATS,
  ...formats,
});

describe("formatListDate", () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("一昨日までは言葉と時刻", () => {
    expect(formatListDate(at(2026, 10, 30, 9, 5), now)).toBe("今日 9:05");
    expect(formatListDate(at(2026, 10, 29, 18, 40), now)).toBe("昨日 18:40");
    expect(formatListDate(at(2026, 10, 28, 7, 10), now)).toBe("一昨日 7:10");
  });

  it("日付は 0 時で区切る (24 時間以内でも前の日なら昨日)", () => {
    const justAfterMidnight = new Date(2026, 10, 30, 0, 5);
    expect(formatListDate(at(2026, 10, 29, 23, 55), justAfterMidnight)).toBe(
      "昨日 23:55",
    );
    expect(formatListDate(at(2026, 10, 28, 0, 0), now)).toBe("一昨日 0:00");
    expect(formatListDate(at(2026, 10, 27, 23, 59), now)).toBe("11/27");
  });

  it("それより前は今年なら月日、去年以前は短い日付", () => {
    expect(formatListDate(at(2026, 10, 27, 9, 5), now)).toBe("11/27");
    expect(formatListDate(at(2025, 11, 31, 18, 30), now)).toBe("2025/12/31");
  });

  it("年をまたいでも昨日・一昨日", () => {
    const newYear = new Date(2027, 0, 1, 9, 0);
    expect(formatListDate(at(2026, 11, 31, 18, 30), newYear)).toBe(
      "昨日 18:30",
    );
    expect(formatListDate(at(2026, 11, 30, 18, 30), newYear)).toBe(
      "一昨日 18:30",
    );
  });

  it("「日付と時刻」の設定では、一昨日より前にも時刻を付ける", () => {
    const datetime = style({ listDate: "datetime" });
    expect(formatListDate(at(2026, 10, 30, 9, 5), now, datetime)).toBe(
      "今日 9:05",
    );
    expect(formatListDate(at(2026, 10, 29, 18, 40), now, datetime)).toBe(
      "昨日 18:40",
    );
    expect(formatListDate(at(2026, 10, 27, 9, 5), now, datetime)).toBe(
      "11/27 9:05",
    );
    expect(formatListDate(at(2025, 11, 31, 18, 30), now, datetime)).toBe(
      "2025/12/31 18:30",
    );
  });

  it("先の日付 (時計のずれなど) は日付で出す", () => {
    expect(formatListDate(at(2026, 11, 1, 9, 5), now)).toBe("12/1");
  });

  it("12 時間制の設定に従う", () => {
    expect(
      formatListDate(
        at(2026, 10, 29, 21, 44),
        now,
        style({ shortTimeFormat: "tth:mm" }),
      ),
    ).toBe("昨日 午後9:44");
  });

  it("日時として読めない値は空文字", () => {
    expect(formatListDate("x", now)).toBe("");
  });
});

describe("formatTableDate", () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("一昨日までは言葉と時刻、それより前は短い日付と時刻", () => {
    expect(formatTableDate(at(2026, 10, 30, 9, 5), now)).toBe("今日 9:05");
    expect(formatTableDate(at(2026, 10, 29, 18, 40), now)).toBe("昨日 18:40");
    expect(formatTableDate(at(2026, 10, 28, 7, 10), now)).toBe("一昨日 7:10");
    expect(formatTableDate(at(2026, 10, 27, 9, 35), now)).toBe(
      "2026/11/27 9:35",
    );
  });
});

describe("formatHeaderDate", () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("一昨日までは言葉と時刻、それより前は長い日付と短い時刻", () => {
    expect(formatHeaderDate(at(2026, 10, 30, 9, 35), now)).toBe("今日 9:35");
    expect(formatHeaderDate(at(2026, 10, 29, 18, 40), now)).toBe("昨日 18:40");
    expect(formatHeaderDate(at(2026, 10, 28, 7, 10), now)).toBe("一昨日 7:10");
    expect(formatHeaderDate(at(2026, 10, 27, 9, 35), now)).toBe(
      "2026年11月27日 (金) 9:35",
    );
  });

  it("言葉を使わない設定では、常に長い日付と短い時刻", () => {
    expect(
      formatHeaderDate(
        at(2026, 10, 30, 9, 35),
        now,
        style({ relativeDays: false }),
      ),
    ).toBe("2026年11月30日 (月) 9:35");
  });
});

describe("formatScheduledDate", () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("明後日までは言葉と時刻", () => {
    expect(formatScheduledDate(at(2026, 10, 30, 20, 0), now)).toBe(
      "今日 20:00",
    );
    expect(formatScheduledDate(at(2026, 11, 1, 8, 0), now)).toBe("明日 8:00");
    expect(formatScheduledDate(at(2026, 11, 2, 8, 0), now)).toBe("明後日 8:00");
  });

  it("それより先は長い日付と短い時刻", () => {
    expect(formatScheduledDate(at(2026, 11, 3, 8, 0), now)).toBe(
      "2026年12月3日 (木) 8:00",
    );
  });

  it("過ぎた日は長い日付と短い時刻", () => {
    expect(formatScheduledDate(at(2026, 10, 29, 8, 0), now)).toBe(
      "2026年11月29日 (日) 8:00",
    );
  });

  it("日時として読めない値は空文字", () => {
    expect(formatScheduledDate("x", now)).toBe("");
  });
});

describe("言葉を使わない設定", () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();
  const plain = style({ relativeDays: false });

  it("一覧は今日なら時刻、それ以外は日付", () => {
    expect(formatListDate(at(2026, 10, 30, 9, 5), now, plain)).toBe("9:05");
    expect(formatListDate(at(2026, 10, 29, 18, 40), now, plain)).toBe("11/29");
    expect(
      formatListDate(at(2026, 10, 30, 9, 5), now, {
        ...plain,
        listDate: "datetime",
      }),
    ).toBe("11/30 9:05");
  });

  it("テーブル表示は今日なら時刻、それ以外は短い日付と時刻", () => {
    expect(formatTableDate(at(2026, 10, 30, 9, 5), now, plain)).toBe("9:05");
    expect(formatTableDate(at(2026, 10, 29, 18, 40), now, plain)).toBe(
      "2026/11/29 18:40",
    );
  });

  it("予約送信は長い日付と短い時刻", () => {
    expect(formatScheduledDate(at(2026, 11, 1, 8, 0), now, plain)).toBe(
      "2026年12月1日 (火) 8:00",
    );
  });
});

describe("formatExactDate", () => {
  const at = (...parts: [number, number, number, number, number, number]) =>
    new Date(...parts).toISOString();

  it("年月日・曜日・秒まで出す", () => {
    expect(formatExactDate(at(2026, 10, 24, 9, 5, 7))).toBe(
      "2026年11月24日 (火) 9:05:07",
    );
  });

  it("12 時間制の設定に従う", () => {
    expect(
      formatExactDate(
        at(2026, 10, 24, 21, 44, 30),
        style({ longTimeFormat: "tth:mm:ss" }),
      ),
    ).toBe("2026年11月24日 (火) 午後9:44:30");
  });

  it("日時として読めない値は空文字", () => {
    expect(formatExactDate("x")).toBe("");
  });
});

describe("formatDateWith", () => {
  const date = new Date(2026, 0, 5, 0, 7, 3);

  it("Windows と同じ書き方の書式に従う", () => {
    expect(formatDateWith(date, "yyyy/MM/dd")).toBe("2026/01/05");
    expect(formatDateWith(date, "yy/M/d")).toBe("26/1/5");
    expect(formatDateWith(date, "yyyy年M月d日 dddd")).toBe(
      "2026年1月5日 月曜日",
    );
    expect(formatDateWith(date, "MMM d日(ddd)")).toBe("1月 5日(月)");
    expect(formatDateWith(date, "H:mm:ss")).toBe("0:07:03");
    expect(formatDateWith(date, "tt hh:mm")).toBe("午前 12:07");
    expect(formatDateWith(new Date(2026, 0, 5, 13, 0), "tth:m")).toBe(
      "午後1:0",
    );
  });

  it("囲んだ文字と \\ の後ろはそのまま出す", () => {
    expect(formatDateWith(date, "'Today' H\\h")).toBe("Today 0h");
    expect(formatDateWith(date, '"ddd"')).toBe("ddd");
  });
});

describe("書式の設定を一覧・見出しに使う", () => {
  const now = new Date(2026, 10, 24, 12, 0);
  const at = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();
  const custom = style({
    shortDateFormat: "yyyy-MM-dd",
    monthDayFormat: "M月d日",
    longDateFormat: "yyyy年M月d日 dddd",
    shortTimeFormat: "H:mm",
  });

  it("一覧は今日なら言葉と短い時刻、今年なら月日、それ以外は短い日付", () => {
    expect(formatListDate(at(2026, 10, 24, 9, 5), now, custom)).toBe(
      "今日 9:05",
    );
    expect(formatListDate(at(2026, 2, 1, 9, 5), now, custom)).toBe("3月1日");
    expect(formatListDate(at(2025, 2, 1, 9, 5), now, custom)).toBe(
      "2025-03-01",
    );
    expect(
      formatListDate(at(2026, 10, 20, 9, 5), now, {
        ...custom,
        listDate: "datetime",
      }),
    ).toBe("11月20日 9:05");
  });

  it("見出しは長い日付と短い時刻", () => {
    expect(formatFullDate(at(2026, 10, 24, 9, 5), custom)).toBe(
      "2026年11月24日 火曜日 9:05",
    );
  });
});
