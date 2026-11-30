import { describe, expect, it } from "vitest";
import {
  calendarNamesOf,
  calendarSearchNames,
  searchLocal,
} from "@/lib/calendar/offline/search";
import { calendar, event } from "@/lib/calendar/offline/test-support";

const ids = (events: { id: string }[]) => events.map((item) => item.id);

const attendee = (email: string, name: string | null = null) => ({
  email,
  name,
  role: "required" as const,
  status: "accepted" as const,
  self: false,
});

describe("searchLocal (端末内の検索、サーバーと同じ書き方)", () => {
  const work = calendar({ id: "work", name: "仕事" });
  const holidays = calendar({
    id: "jp-holidays",
    name: "日本の祝日",
    source: "ics",
    holidays: true,
  });
  const calendarNames = calendarNamesOf([work, holidays]);

  const meeting = event({
    id: "meeting",
    calendarId: "work",
    summary: "定例ミーティング",
    location: "会議室A",
    description: "<p>議題: 予算</p>",
    attendees: [attendee("sato@example.com", "佐藤 美咲")],
  });
  const lunch = event({
    id: "lunch",
    calendarId: "work",
    summary: "ランチ",
    location: null,
    description: "定例のあとで",
    startAt: "2026-04-01T03:00:00.000Z",
    endAt: "2026-04-01T04:00:00.000Z",
  });
  const holiday = event({
    id: "holiday",
    calendarId: "jp-holidays",
    summary: "憲法記念日",
    allDay: true,
    startAt: null,
    endAt: null,
    startDate: "2026-05-03",
    endDate: "2026-05-04",
  });
  const weekly = event({
    id: "weekly",
    calendarId: "work",
    summary: "週次の振り返り",
    rrule: "FREQ=WEEKLY;UNTIL=20260331T000000Z",
  });
  const all = [meeting, lunch, holiday, weekly];
  const find = (q: string) =>
    ids(
      searchLocal(all, q, undefined, { timeZone: "Asia/Tokyo", calendarNames }),
    );

  it("演算子の無い語は、タイトル・場所・メモ (HTML はタグを除く) のどこかから探す", () => {
    expect(find("定例")).toEqual(["meeting", "lunch"]);
    expect(find("予算")).toEqual(["meeting"]);
    expect(find("p")).toEqual([]);
  });

  it("title: / location: / notes: とその別名で、探す場所を限定する", () => {
    expect(find("title:定例")).toEqual(["meeting"]);
    expect(find("subject:定例")).toEqual(["meeting"]);
    expect(find("notes:定例")).toEqual(["lunch"]);
    expect(find("memo:定例")).toEqual(["lunch"]);
    expect(find("location:会議室")).toEqual(["meeting"]);
    expect(find("where:会議室")).toEqual(["meeting"]);
  });

  it('- で除外し、"..." で空白を含む語句を探す', () => {
    expect(find("定例 -title:ランチ")).toEqual(["meeting"]);
    expect(find('"佐藤 美咲"')).toEqual([]);
    expect(find('with:"佐藤 美咲"')).toEqual(["meeting"]);
  });

  it("with: は参加者の名前とアドレスから探す", () => {
    expect(find("with:sato")).toEqual(["meeting"]);
    expect(find("who:佐藤")).toEqual(["meeting"]);
    expect(find("-with:sato title:ランチ")).toEqual(["lunch"]);
  });

  it("calendar: はカレンダーの名前と、まとめた「祝日」「誕生日」で探す", () => {
    expect(find("calendar:仕事")).toEqual(["meeting", "weekly", "lunch"]);
    expect(find("in:祝日")).toEqual(["holiday"]);
    expect(find("cal:日本の祝日")).toEqual(["holiday"]);
    expect(find("calendar:仕")).toEqual([]);
  });

  it("is: / has: で予定の種類を絞り込む", () => {
    expect(find("is:allday")).toEqual(["holiday"]);
    expect(find("is:recurring")).toEqual(["weekly"]);
    expect(find("has:attendees")).toEqual(["meeting"]);
    expect(find("has:location")).toEqual(["meeting"]);
    expect(find("-has:location calendar:仕事")).toEqual(["weekly", "lunch"]);
  });

  it("after: / before: / during: は timeZone の日付で区切る", () => {
    // ランチは 2026-04-01 12:00 (Asia/Tokyo)。after: と別名の since: はその日を含まない。
    expect(find("title:ランチ after:2026-03-31")).toEqual(["lunch"]);
    expect(find("title:ランチ after:2026-04-01")).toEqual([]);
    expect(find("title:ランチ since:2026-03-31")).toEqual(["lunch"]);
    expect(find("title:ランチ since:2026-04-01")).toEqual([]);
    expect(find("title:ランチ until:2026-04-02")).toEqual(["lunch"]);
    expect(find("title:ランチ before:2026-04-01")).toEqual([]);
    expect(find("title:ランチ before:2026-04-02")).toEqual(["lunch"]);
    expect(find("during:2026-05")).toEqual(["holiday"]);
    expect(find("title:ランチ during:2026-04-01")).toEqual(["lunch"]);
    expect(find("title:ランチ during:2026")).toEqual(["lunch"]);
  });

  it("条件の無い検索は何も返さない", () => {
    expect(find("  ")).toEqual([]);
    // 値の無い演算子は、その文字のまま語として探す (検索欄は completeQuery で除いてから送る)。
    expect(find("title:")).toEqual([]);
  });
});

describe("calendarSearchNames", () => {
  it("誕生日・祝日のカレンダーは、まとめた名前でも指定できる", () => {
    expect(calendarSearchNames(calendar({ name: "仕事" }))).toEqual(["仕事"]);
    expect(
      calendarSearchNames(
        calendar({ name: "Contacts", source: "google", birthdays: true }),
      ),
    ).toEqual(["Contacts", "誕生日"]);
    expect(
      calendarSearchNames(calendar({ name: "祝日", source: "holidays" })),
    ).toEqual(["祝日"]);
  });
});
