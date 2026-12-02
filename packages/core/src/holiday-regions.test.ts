import { describe, expect, it } from "vitest";
import {
  builtInJapaneseHolidayEvents,
  googleHolidayEvents,
  HOLIDAY_REGIONS,
  holidayCalendarEvents,
  holidayCalendarName,
  holidayGoogleCalendarId,
  holidayIcsUrl,
  holidayRegion,
  isHolidayObservance,
  readHolidaySettings,
} from "./holiday-regions.js";
import { parseICalendar } from "./icalendar.js";

const region = (id: string) => {
  const found = holidayRegion(id);
  if (!found) throw new Error(id);
  return found;
};

/** Google の祝日のカレンダーの応答の形 (2026-11-30 に取得したものから抜き出した)。 */
const feed = (dtstamp: string) =>
  [
    "BEGIN:VCALENDAR",
    "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:日本の祝日",
    "X-WR-TIMEZONE:UTC",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20261123",
    "DTEND;VALUE=DATE:20261124",
    `DTSTAMP:${dtstamp}`,
    "UID:20261123_fdahe4s22krqku08ttvesk8ui0@google.com",
    "CLASS:PUBLIC",
    "CREATED:20240826T130545Z",
    "DESCRIPTION:祝日",
    "LAST-MODIFIED:20240826T130545Z",
    "SEQUENCE:0",
    "STATUS:CONFIRMED",
    "SUMMARY:勤労感謝の日",
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20210101",
    "DTEND;VALUE=DATE:20210102",
    `DTSTAMP:${dtstamp}`,
    "UID:20210101_ke4s0t96o1m43objlc2ihgsp48@google.com",
    "DESCRIPTION:祝日",
    "STATUS:CONFIRMED",
    "SUMMARY:元日",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

const parse = (text: string) =>
  googleHolidayEvents(parseICalendar(text, { defaultTimeZone: "UTC" }));

describe("祝日の国や地域", () => {
  it("ID は重ならず、日本が先頭", () => {
    expect(HOLIDAY_REGIONS[0]?.id).toBe("jp");
    expect(new Set(HOLIDAY_REGIONS.map((item) => item.id)).size).toBe(
      HOLIDAY_REGIONS.length,
    );
    expect(new Set(HOLIDAY_REGIONS.map((item) => item.google)).size).toBe(
      HOLIDAY_REGIONS.length,
    );
  });

  it("言語ごとに、法定の祝日だけの版の ID と URL を作る", () => {
    expect(holidayGoogleCalendarId(region("jp"), "ja")).toBe(
      "ja.japanese.official#holiday@group.v.calendar.google.com",
    );
    expect(holidayIcsUrl(region("jp"), "ja")).toBe(
      "https://calendar.google.com/calendar/ical/ja.japanese.official%23holiday%40group.v.calendar.google.com/public/basic.ics",
    );
    expect(holidayGoogleCalendarId(region("de"), "local")).toBe(
      "de.german.official#holiday@group.v.calendar.google.com",
    );
    // その言語の版が無い国や地域は英語。
    expect(holidayGoogleCalendarId(region("us"), "local")).toBe(
      "en.usa.official#holiday@group.v.calendar.google.com",
    );
    expect(holidayCalendarName(region("us"), "ja")).toBe(
      "アメリカ合衆国の祝日",
    );
    expect(holidayCalendarName(region("us"), "en")).toBe(
      "Holidays in United States",
    );
  });

  it("設定を読む (無ければ日本、知らない ID は捨てる、空は空のまま)", () => {
    expect(readHolidaySettings(null)).toEqual({
      regions: ["jp"],
      language: "ja",
      observances: false,
    });
    expect(
      readHolidaySettings({
        regions: ["us", "xx", "us", "jp"],
        language: "en",
      }),
    ).toEqual({ regions: ["us", "jp"], language: "en", observances: false });
    expect(readHolidaySettings({ regions: [], language: "zz" })).toEqual({
      regions: [],
      language: "ja",
      observances: false,
    });
  });
});

describe("祝日の予定", () => {
  it("2 行目のある予定 (行事) は、説明を決まった文字にする", () => {
    const text = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "DTSTART;VALUE=DATE:20261231",
      "DTEND;VALUE=DATE:20270101",
      "UID:20261231_x@google.com",
      "DESCRIPTION:祭日\\n祭日を非表示にするには、Google カレンダーの [設定] > [日本の祝日] に移動してください",
      "SUMMARY:大晦日",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "DTSTART;VALUE=DATE:20270101",
      "DTEND;VALUE=DATE:20270102",
      "UID:20270101_x@google.com",
      "DESCRIPTION:祝日",
      "SUMMARY:元日",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const calendar = parseICalendar(text, { defaultTimeZone: "UTC" });
    const [eve, newYear] = googleHolidayEvents(calendar, "ja");
    expect(eve?.description).toBe("行事");
    expect(isHolidayObservance(eve ?? {})).toBe(true);
    expect(newYear?.description).toBe("祝日");
    expect(isHolidayObservance(newYear ?? {})).toBe(false);
    expect(googleHolidayEvents(calendar, "en")[0]?.description).toBe(
      "Observance",
    );
  });

  it("行事も出すときは .official の付かない版を取得する", () => {
    expect(holidayGoogleCalendarId(region("jp"), "ja", true)).toBe(
      "ja.japanese#holiday@group.v.calendar.google.com",
    );
  });

  it("Google の応答から終日の予定を作り、取得のたびに変わる値は入れない", () => {
    const first = parse(feed("20261130T011736Z"));
    const second = parse(feed("20261201T000000Z"));
    expect(first).toEqual(second);
    expect(first.map((event) => [event.startDate, event.endDate])).toEqual([
      ["2021-01-01", "2021-01-02"],
      ["2026-11-23", "2026-11-24"],
    ]);
    expect(first[1]).toMatchObject({
      uid: "20261123_fdahe4s22krqku08ttvesk8ui0@google.com",
      summary: "勤労感謝の日",
      description: "祝日",
      allDay: true,
      busy: false,
    });
    // 説明は 1 行目だけ。
    expect(first[0]?.description).toBe("祝日");
  });

  it("日本は、取得した年の範囲の外を持っているデータで補う", () => {
    const fetched = parse(feed("20261130T011736Z"));
    const events = holidayCalendarEvents("jp", "ja", "2026-11-30", fetched);
    const dates = events.map((event) => event.startDate ?? "");
    // 取得した範囲 (2021〜2026) は、取得したものだけ。
    expect(dates.filter((date) => date >= "2021" && date < "2027")).toEqual([
      "2021-01-01",
      "2026-11-23",
    ]);
    // その前と後は、持っているデータ。
    expect(dates).toContain("2000-01-01");
    expect(dates).toContain("2020-11-23");
    expect(dates).toContain("2027-01-01");
    expect(dates.some((date) => date.startsWith("2036-"))).toBe(true);
    expect(dates).toEqual([...dates].sort());
    // ほかの国や地域は、取得したものだけ。
    expect(holidayCalendarEvents("us", "ja", "2026-11-30", fetched)).toEqual(
      fetched,
    );
    expect(holidayCalendarEvents("us", "ja", "2026-11-30", null)).toEqual([]);
  });

  it("取得できていない日本は、持っているデータだけ (以前の固定のデータと同じ UID と中身)", () => {
    const events = builtInJapaneseHolidayEvents("2026-11-30", "ja");
    expect(events).toContainEqual(
      expect.objectContaining({
        uid: "2026-11-23@holidays.orbit.lunaproject.jp",
        summary: "勤労感謝の日",
        startDate: "2026-11-23",
        endDate: "2026-11-24",
        raw: "2026-11-23 勤労感謝の日",
      }),
    );
    const english = builtInJapaneseHolidayEvents("2026-11-30", "en");
    expect(
      english.find((event) => event.startDate === "2026-11-23")?.summary,
    ).toBe("Labor Thanksgiving Day");
    // 英語の名前の無い祝日は無い。
    expect(
      english.filter((event) => /[^\x20-\x7eō]/.test(event.summary ?? "")),
    ).toEqual([]);
  });
});
