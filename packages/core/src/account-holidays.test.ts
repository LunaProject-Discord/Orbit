import { describe, expect, it } from "vitest";
import {
  accountHolidayObservances,
  accountHolidayRegion,
  addAccountHolidayRegions,
  isAccountHolidaysCalendar,
  readHolidayAccountRegions,
} from "./account-holidays.js";
import { readHolidaySettings } from "./holiday-regions.js";
import { calendarNotifies } from "./reminders.js";

const google = (remoteId: string) => ({ source: "google", remoteId });
const microsoft = (name: string) => ({ source: "microsoft", name });

describe("accountHolidayRegion", () => {
  it("Google の祝日のカレンダーの ID から国や地域を読む", () => {
    expect(
      accountHolidayRegion(
        google("ja.japanese#holiday@group.v.calendar.google.com"),
      ),
    ).toBe("jp");
    expect(
      accountHolidayRegion(
        google("en.japanese.official#holiday@group.v.calendar.google.com"),
      ),
    ).toBe("jp");
    expect(
      accountHolidayRegion(
        google("en.usa#holiday@group.v.calendar.google.com"),
      ),
    ).toBe("us");
    expect(
      accountHolidayRegion(google("en.uk#holiday@group.v.calendar.google.com")),
    ).toBe("gb");
    expect(
      accountHolidayRegion(
        google("ko.south_korea#holiday@group.v.calendar.google.com"),
      ),
    ).toBe("kr");
    expect(
      accountHolidayRegion(
        google("zh_tw.taiwan#holiday@group.v.calendar.google.com"),
      ),
    ).toBe("tw");
  });

  it("Google の書き方を Orbit の ID より先に見る (sa は南アフリカ)", () => {
    expect(
      accountHolidayRegion(google("en.sa#holiday@group.v.calendar.google.com")),
    ).toBe("za");
    // Google の書き方に無い 2 文字は Orbit の ID として読む。
    expect(
      accountHolidayRegion(google("en.jp#holiday@group.v.calendar.google.com")),
    ).toBe("jp");
  });

  it("国や地域の分からない Google の祝日は null", () => {
    expect(
      accountHolidayRegion(
        google("en.christian#holiday@group.v.calendar.google.com"),
      ),
    ).toBeNull();
    expect(accountHolidayRegion(google("someone@example.com"))).toBeNull();
    expect(accountHolidayRegion({ source: "google", remoteId: null })).toBe(
      null,
    );
  });

  it("Outlook の祝日のカレンダーの名前から国や地域を読む", () => {
    expect(accountHolidayRegion(microsoft("日本 の休日"))).toBe("jp");
    expect(accountHolidayRegion(microsoft("日本の祝日"))).toBe("jp");
    expect(accountHolidayRegion(microsoft("米国の休日"))).toBe("us");
    expect(accountHolidayRegion(microsoft("アメリカ合衆国 の休日"))).toBe("us");
    expect(accountHolidayRegion(microsoft("United States holidays"))).toBe(
      "us",
    );
    expect(accountHolidayRegion(microsoft("Holidays in Japan"))).toBe("jp");
    expect(accountHolidayRegion(microsoft("UK public holidays"))).toBe("gb");
    expect(accountHolidayRegion(microsoft("The Netherlands holidays"))).toBe(
      "nl",
    );
    expect(accountHolidayRegion(microsoft("South Korea Holidays"))).toBe("kr");
  });

  it("国や地域の分からない Outlook のカレンダーは null", () => {
    expect(accountHolidayRegion(microsoft("Team holidays"))).toBeNull();
    expect(accountHolidayRegion(microsoft("予定表"))).toBeNull();
    expect(accountHolidayRegion(microsoft("Holidays"))).toBeNull();
    expect(accountHolidayRegion({ source: "microsoft", name: null })).toBe(
      null,
    );
  });

  it("アカウントでないカレンダーは null (Orbit の祝日・購読など)", () => {
    expect(
      accountHolidayRegion({ source: "holidays", remoteId: "jp", name: "x" }),
    ).toBeNull();
    expect(
      accountHolidayRegion({
        source: "ics",
        remoteId: "ja.japanese#holiday@group.v.calendar.google.com",
        name: "日本の祝日",
      }),
    ).toBeNull();
    expect(isAccountHolidaysCalendar(microsoft("日本 の休日"))).toBe(true);
    expect(isAccountHolidaysCalendar(microsoft("仕事"))).toBe(false);
  });
});

describe("calendarNotifies (アカウントの祝日)", () => {
  it("国や地域の分かるアカウントの祝日は、オンにしていても通知しない", () => {
    expect(
      calendarNotifies({
        ...google("ja.japanese#holiday@group.v.calendar.google.com"),
        notify: true,
      }),
    ).toBe(false);
    expect(
      calendarNotifies({ ...microsoft("日本 の休日"), notify: true }),
    ).toBe(false);
  });

  it("ほかのカレンダーは今までどおり", () => {
    expect(calendarNotifies({ source: "holidays", notify: true })).toBe(true);
    expect(
      calendarNotifies({
        ...google("en.christian#holiday@group.v.calendar.google.com"),
        notify: true,
      }),
    ).toBe(true);
    expect(calendarNotifies({ ...microsoft("仕事"), notify: null })).toBe(true);
  });
});

describe("addAccountHolidayRegions", () => {
  it("保存していない利用者は、日本を残したまま足す", () => {
    expect(addAccountHolidayRegions(null, ["us"])).toEqual({
      regions: ["jp", "us"],
      language: "ja",
      observances: false,
      fromAccounts: ["us"],
    });
  });

  it("選んでいる国や地域は足さず、取り込み済みにだけする", () => {
    expect(addAccountHolidayRegions(null, ["jp"])).toEqual({
      regions: ["jp"],
      language: "ja",
      observances: false,
      fromAccounts: ["jp"],
    });
  });

  it("取り込み済みの国や地域は足し直さない (利用者が外したもの)", () => {
    const stored = { regions: ["us"], language: "en", fromAccounts: ["jp"] };
    expect(addAccountHolidayRegions(stored, ["jp"])).toBeNull();
    expect(addAccountHolidayRegions(stored, ["jp", "gb", "gb"])).toEqual({
      regions: ["us", "gb"],
      language: "en",
      observances: false,
      fromAccounts: ["jp", "gb"],
    });
  });

  it("すべて外した利用者にも足す", () => {
    expect(
      addAccountHolidayRegions({ regions: [], language: "ja" }, ["kr"]),
    ).toEqual({
      regions: ["kr"],
      language: "ja",
      observances: false,
      fromAccounts: ["kr"],
    });
  });

  it("上限の 10 か所は超えない (足せなかった分も取り込み済みにする)", () => {
    const regions = [
      "jp",
      "us",
      "gb",
      "de",
      "fr",
      "it",
      "es",
      "kr",
      "cn",
      "tw",
    ];
    expect(
      addAccountHolidayRegions({ regions, language: "ja" }, ["au"]),
    ).toEqual({
      regions,
      language: "ja",
      observances: false,
      fromAccounts: ["au"],
    });
  });

  it("アカウントの祝日が行事入りなら、行事も出す (利用者が選んでいなければ)", () => {
    expect(addAccountHolidayRegions(null, ["jp"], true)).toEqual({
      regions: ["jp"],
      language: "ja",
      observances: true,
      fromAccounts: ["jp"],
    });
    // 取り込み済みの国や地域でも、行事の設定はまだなら足す。
    expect(
      addAccountHolidayRegions(
        { regions: ["jp"], language: "ja", fromAccounts: ["jp"] },
        ["jp"],
        true,
      ),
    ).toEqual({
      regions: ["jp"],
      language: "ja",
      observances: true,
      fromAccounts: ["jp"],
    });
    // 利用者がオフにしていれば、そのまま。
    expect(
      addAccountHolidayRegions(
        {
          regions: ["jp"],
          language: "ja",
          observances: false,
          fromAccounts: ["jp"],
        },
        ["jp"],
        true,
      ),
    ).toBeNull();
  });

  it("行事入りの版かどうか", () => {
    expect(
      accountHolidayObservances({
        source: "google",
        remoteId: "ja.japanese#holiday@group.v.calendar.google.com",
      }),
    ).toBe(true);
    expect(
      accountHolidayObservances({
        source: "google",
        remoteId: "ja.japanese.official#holiday@group.v.calendar.google.com",
      }),
    ).toBe(false);
    expect(
      accountHolidayObservances({ source: "microsoft", remoteId: "x" }),
    ).toBe(false);
  });

  it("知らない ID は捨てる", () => {
    expect(addAccountHolidayRegions(null, ["xx"])).toBeNull();
  });

  it("取り込み済みの項目があっても readHolidaySettings は今までどおり読む", () => {
    const stored = { regions: ["us"], language: "en", fromAccounts: ["jp"] };
    expect(readHolidaySettings(stored)).toEqual({
      regions: ["us"],
      language: "en",
      observances: false,
    });
    expect(readHolidayAccountRegions(stored)).toEqual(["jp"]);
    expect(
      readHolidayAccountRegions({ fromAccounts: ["jp", "xx", 1] }),
    ).toEqual(["jp"]);
    expect(readHolidayAccountRegions(null)).toEqual([]);
  });
});
