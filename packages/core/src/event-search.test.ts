import { describe, expect, it } from "vitest";
import {
  eventHighlightTerms,
  eventNotesText,
  matchEventSearch,
  parseEventSearch,
  rruleUntilDate,
  type SearchableEvent,
} from "./event-search.js";

const base: SearchableEvent = {
  calendarId: "work",
  parentId: null,
  summary: "定例ミーティング",
  location: "会議室 A",
  description: "<p>議題: 予算 &amp; 採用</p>",
  allDay: false,
  startAt: "2026-11-10T01:00:00.000Z",
  endAt: "2026-11-10T02:00:00.000Z",
  startDate: null,
  endDate: null,
  rrule: null,
  rdates: [],
  organizer: { email: "boss@example.com", name: "上司" },
  attendees: [{ email: "sato@example.com", name: "佐藤 美咲" }],
};

const context = {
  timeZone: "Asia/Tokyo",
  calendarNames: (id: string) => (id === "work" ? ["仕事"] : ["誕生日"]),
};

function matches(query: string, event: Partial<SearchableEvent> = {}) {
  return matchEventSearch(
    parseEventSearch(query, { grouping: false }),
    { ...base, ...event },
    context,
  );
}

describe("parseEventSearch", () => {
  it("演算子と別名を解釈する", () => {
    expect(
      parseEventSearch(
        'subject:定例 where:"会議室 A" -memo:採用 who:sato in:仕事',
      ).nodes,
    ).toEqual([
      { kind: "text", field: "title", text: "定例", negated: false },
      { kind: "text", field: "location", text: "会議室 A", negated: false },
      { kind: "text", field: "notes", text: "採用", negated: true },
      { kind: "attendee", text: "sato", negated: false },
      { kind: "calendar", name: "仕事", negated: false },
    ]);
  });

  it("状態と日付を解釈し、分からない演算子は語として探す", () => {
    expect(
      parseEventSearch(
        "is:allday -is:recurring has:attendees after:2026/10/31 before:2026-12-01 https://example.com is:unknown",
      ).nodes,
    ).toEqual([
      { kind: "allDay", value: true },
      { kind: "recurring", value: false },
      { kind: "hasAttendees", value: true },
      { kind: "since", date: "2026-11-01" },
      { kind: "before", date: "2026-12-01" },
      {
        kind: "text",
        field: "any",
        text: "https://example.com",
        negated: false,
      },
      { kind: "text", field: "any", text: "is:unknown", negated: false },
    ]);
  });

  it("grouping が false なら OR とかっこは語として扱う", () => {
    expect(parseEventSearch("a OR b", { grouping: false }).nodes).toHaveLength(
      3,
    );
    expect(parseEventSearch("a OR b").nodes).toEqual([
      {
        kind: "or",
        children: [
          { kind: "text", field: "any", text: "a", negated: false },
          { kind: "text", field: "any", text: "b", negated: false },
        ],
      },
    ]);
  });
});

describe("eventHighlightTerms", () => {
  it("場所ごとに、含むことを求めた語だけを返す", () => {
    expect(
      eventHighlightTerms(
        parseEventSearch("定例 title:会議 notes:予算 -location:B with:sato"),
      ),
    ).toEqual({
      title: ["定例", "会議"],
      location: ["定例"],
      notes: ["定例", "予算"],
    });
  });
});

describe("matchEventSearch", () => {
  it("語はタイトル・場所・メモのどれかに含まれればよい (全角半角・空白を区別しない)", () => {
    expect(matches("ﾐｰﾃｨﾝｸﾞ")).toBe(true);
    expect(matches("会議室a")).toBe(true);
    expect(matches("予算&採用")).toBe(true);
    expect(matches("定例 欠席")).toBe(false);
    expect(matches("-欠席 定例")).toBe(true);
  });

  it("場所を限定する", () => {
    expect(matches("title:会議室")).toBe(false);
    expect(matches("location:会議室")).toBe(true);
    expect(matches("notes:議題")).toBe(true);
    // タグの中の文字は探さない。
    expect(matches("notes:<p>")).toBe(false);
  });

  it("参加者・主催者とカレンダーで絞り込む", () => {
    expect(matches("with:佐藤美咲")).toBe(true);
    expect(matches("with:boss@")).toBe(true);
    expect(matches("with:tanaka")).toBe(false);
    expect(matches("calendar:仕事")).toBe(true);
    expect(matches("-calendar:仕事")).toBe(false);
    expect(matches("calendar:仕")).toBe(false);
  });

  it("状態で絞り込む", () => {
    expect(matches("is:allday")).toBe(false);
    expect(matches("-is:allday")).toBe(true);
    expect(matches("is:recurring", { rrule: "FREQ=WEEKLY" })).toBe(true);
    expect(matches("is:recurring", { parentId: "master" })).toBe(true);
    expect(matches("is:recurring")).toBe(false);
    expect(matches("has:attendees")).toBe(true);
    expect(matches("has:location", { location: " " })).toBe(false);
  });

  it("日付は利用者のタイムゾーンの 0 時で区切る", () => {
    // 11/10 10:00〜11:00 (日本時間)。
    expect(matches("after:2026-11-09")).toBe(true);
    expect(matches("after:2026-11-10")).toBe(false);
    expect(matches("before:2026-11-11")).toBe(true);
    expect(matches("before:2026-11-10")).toBe(false);
    // 日本時間の 11/10 0:30 に終わる予定は、11/10 以降にかかる。
    expect(
      matches("after:2026-11-09", {
        startAt: "2026-11-09T14:00:00.000Z",
        endAt: "2026-11-09T15:30:00.000Z",
      }),
    ).toBe(true);
  });

  it("終日の予定は日付で比べる (終了の日は含まない)", () => {
    const allDay = {
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-10",
      endDate: "2026-11-12",
    };
    expect(matches("after:2026-11-10", allDay)).toBe(true);
    expect(matches("after:2026-11-11", allDay)).toBe(false);
    expect(matches("before:2026-11-10", allDay)).toBe(false);
    expect(matches("before:2026-11-11", allDay)).toBe(true);
  });

  it("繰り返す予定は、終わり (UNTIL) がその日より前でなければ after: に当てはまる", () => {
    expect(matches("after:2026-12-31", { rrule: "FREQ=WEEKLY" })).toBe(true);
    expect(
      matches("after:2026-12-31", {
        rrule: "FREQ=WEEKLY;UNTIL=20261231T145959Z",
      }),
    ).toBe(false);
    expect(
      matches("after:2026-12-30", {
        rrule: "FREQ=WEEKLY;UNTIL=20261231T145959Z",
      }),
    ).toBe(true);
    expect(matches("after:2026-12-31", { rdates: ["2027-02-01"] })).toBe(true);
  });
});

describe("after: と before:", () => {
  it("どちらもその日を含まない (Discord と同じ)。since: は after: の別名", () => {
    expect(parseEventSearch("after:2026-11-10 since:2026-11-10").nodes).toEqual(
      [
        { kind: "since", date: "2026-11-11" },
        { kind: "since", date: "2026-11-11" },
      ],
    );
    // 11/10 10:00〜11:00 (日本時間) の予定。
    expect(matches("after:2026-11-09")).toBe(true);
    expect(matches("after:2026-11-10")).toBe(false);
    expect(matches("before:2026-11-11")).toBe(true);
    expect(matches("before:2026-11-10")).toBe(false);
    expect(matches("during:2026-11-10")).toBe(true);
  });
});

describe("during:", () => {
  it("日・月・年を期間にする", () => {
    expect(
      parseEventSearch("during:2026/11/10 during:2026-12 during:2026").nodes,
    ).toEqual([
      { kind: "during", from: "2026-11-10", to: "2026-11-11" },
      { kind: "during", from: "2026-12-01", to: "2027-01-01" },
      { kind: "during", from: "2026-01-01", to: "2027-01-01" },
    ]);
    expect(parseEventSearch("during:2026-13").nodes[0]).toMatchObject({
      kind: "text",
    });
  });

  it("期間にかかる予定に当てはまる", () => {
    expect(matches("during:2026-11-10")).toBe(true);
    expect(matches("during:2026-11-09")).toBe(false);
    expect(matches("during:2026-11")).toBe(true);
    expect(matches("during:2026-12")).toBe(false);
    expect(matches("during:2026")).toBe(true);
    // 前の日から続く予定は、その日にもかかる。
    expect(
      matches("during:2026-11-10", {
        startAt: "2026-11-09T13:00:00.000Z",
        endAt: "2026-11-09T16:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("繰り返す予定は、期間の中に回があるものだけ", () => {
    // 毎年 11/10。
    const yearly = { rrule: "FREQ=YEARLY", startTimeZone: "Asia/Tokyo" };
    expect(matches("during:2027-11", yearly)).toBe(true);
    expect(matches("during:2027-12", yearly)).toBe(false);
    // 毎週火曜。除いた回 (EXDATE) の日には無い。
    const weekly = {
      rrule: "FREQ=WEEKLY",
      startTimeZone: "Asia/Tokyo",
      exdates: ["2026-11-17T01:00:00Z"],
    };
    expect(matches("during:2026-11-24", weekly)).toBe(true);
    expect(matches("during:2026-11-17", weekly)).toBe(false);
    expect(matches("during:2026-11-18", weekly)).toBe(false);
  });
});

describe("補助の関数", () => {
  it("rruleUntilDate", () => {
    expect(rruleUntilDate("FREQ=DAILY;UNTIL=20261130")).toBe("2026-11-30");
    expect(rruleUntilDate("FREQ=DAILY;COUNT=3")).toBeNull();
  });

  it("eventNotesText は HTML のタグを除き、文字参照を戻す", () => {
    expect(eventNotesText("<p>A &amp; B</p>").trim()).toBe("A & B");
    expect(eventNotesText("1 < 2")).toBe("1 < 2");
  });
});
