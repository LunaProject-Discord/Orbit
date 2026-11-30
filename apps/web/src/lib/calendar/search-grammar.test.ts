// @vitest-environment happy-dom
import {
  eventHighlightTerms,
  parseEventSearch,
} from "@orbit/core/event-search";
import { afterEach, describe, expect, it } from "vitest";
import { calendar } from "@/lib/calendar/offline/test-support";
import { notesExcerpt } from "@/lib/calendar/search-excerpt";
import {
  calendarNameSuggestions,
  calendarSearchGrammar as grammar,
} from "@/lib/calendar/search-grammar";
import {
  addSearchHistory,
  chipLabel,
  completeQuery,
  readSearchHistory,
  SEARCH_GROUPING,
  splitSearchInput,
  writeSearchHistory,
} from "@/lib/search-input";

const split = (text: string) =>
  splitSearchInput(text, SEARCH_GROUPING, grammar);
const chipsOf = (text: string) =>
  split(text).chips.map((chip) => chipLabel(chip, grammar));

describe("予定の検索の書き方 (calendarSearchGrammar)", () => {
  it("予定の演算子と別名はチップになり、Mail の演算子はならない", () => {
    expect(
      chipsOf(
        "title:定例 subject:a summary:b where:駅 memo:x who:sato in:仕事 cal:祝日 ",
      ),
    ).toEqual([
      { label: "タイトル", value: "定例" },
      { label: "タイトル", value: "a" },
      { label: "タイトル", value: "b" },
      { label: "場所", value: "駅" },
      { label: "メモ", value: "x" },
      { label: "参加者", value: "sato" },
      { label: "カレンダー", value: "仕事" },
      { label: "カレンダー", value: "祝日" },
    ]);
    expect(split("from:sato folder:受信トレイ ").chips).toEqual([]);
    // Mail の書き方 (既定) では、逆に予定の演算子はチップにならない。
    expect(splitSearchInput("title:定例 ").chips).toEqual([]);
  });

  it("is: / has: は決まった値だけをチップにし、値は表示名で出す", () => {
    expect(chipsOf("is:allday -is:recurring has:attendees has:場所 ")).toEqual([
      { label: "種類", value: "終日" },
      { label: "種類", value: "繰り返し" },
      { label: "項目", value: "参加者あり" },
      { label: "項目", value: "場所あり" },
    ]);
    expect(split("is:unread has:attachment ").chips).toEqual([]);
  });

  it("日付の演算子: after: と別名の since: はより後、during: は年・年月・日で成り立つ", () => {
    expect(
      chipsOf(
        "after:2026-11-01 since:2026-11-01 before:2026-12-01 until:2026-12-01 during:2026 during:2026-11 during:2026/11/10 ",
      ),
    ).toEqual([
      { label: "より後", value: "2026-11-01" },
      { label: "より後", value: "2026-11-01" },
      { label: "より前", value: "2026-12-01" },
      { label: "より前", value: "2026-12-01" },
      { label: "期間", value: "2026" },
      { label: "期間", value: "2026-11" },
      { label: "期間", value: "2026/11/10" },
    ]);
    // 日付の除外と、期間として読めない値はチップにしない。
    expect(split("-during:2026 during:2026-13 after:2026 ").chips).toEqual([]);
  });

  it("コロンを入れた時点で入力中の条件になる (別名も)", () => {
    expect(split("会議 who:sa").editing).toEqual({
      key: "who",
      negated: false,
      prefix: "who:",
      value: "sa",
    });
    expect(split("会議 from:sa").editing).toBeNull();
  });

  it("completeQuery は値の無い予定の演算子だけを除く", () => {
    expect(completeQuery("会議 title: -with: during:", grammar)).toBe("会議");
    expect(completeQuery("会議 from:", grammar)).toBe("会議 from:");
    expect(completeQuery("会議 title:")).toBe("会議 title:");
  });

  it("候補に出す演算子は、after・before・during の順で、別名は出さない", () => {
    expect(grammar.operators.map((operator) => operator.key)).toEqual([
      "title",
      "location",
      "notes",
      "with",
      "calendar",
      "is",
      "has",
      "after",
      "before",
      "during",
    ]);
  });
});

describe("最近の検索", () => {
  afterEach(() => window.localStorage.clear());

  it("Calendar と Mail は別々に残す", () => {
    writeSearchHistory(addSearchHistory([], "title:定例"), grammar);
    writeSearchHistory(addSearchHistory([], "from:sato"));
    expect(readSearchHistory(grammar)).toEqual(["title:定例"]);
    expect(readSearchHistory()).toEqual(["from:sato"]);
    expect(window.localStorage.getItem("calendar.search-history.v1")).toBe(
      '["title:定例"]',
    );
    expect(window.localStorage.getItem("mail.search-history.v1")).toBe(
      '["from:sato"]',
    );
  });
});

describe("calendarNameSuggestions", () => {
  const groups = [
    {
      key: "a1",
      name: "仕事のアカウント",
      calendars: [
        calendar({ id: "1", name: "カレンダー" }),
        calendar({ id: "2", name: "チーム" }),
      ],
    },
    {
      key: "a2",
      name: "個人",
      calendars: [calendar({ id: "3", name: "カレンダー" })],
    },
    {
      key: "other",
      name: "その他",
      calendars: [calendar({ id: "4", name: "祝日" })],
    },
  ];

  it("同じ名前は 1 つにまとめ、どこのカレンダーかを添える", () => {
    expect(calendarNameSuggestions(groups, "")).toEqual([
      { label: "カレンダー", detail: "2 つのカレンダー" },
      { label: "チーム", detail: "仕事のアカウント" },
      { label: "祝日", detail: "" },
    ]);
  });

  it("入力した語を含むものに絞り、語で始まるものを先に出す", () => {
    expect(
      calendarNameSuggestions(groups, "ム").map((item) => item.label),
    ).toEqual(["チーム"]);
    expect(
      calendarNameSuggestions(
        [
          {
            key: "x",
            name: "x",
            calendars: [
              calendar({ name: "仕事の祝日" }),
              calendar({ name: "祝日" }),
            ],
          },
        ],
        "祝日",
      ).map((item) => item.label),
    ).toEqual(["祝日", "仕事の祝日"]);
  });
});

describe("notesExcerpt", () => {
  const terms = (q: string) =>
    eventHighlightTerms(parseEventSearch(q, { grouping: false }));
  const notes = `${"あ".repeat(40)}予算の確認${"い".repeat(200)}`;

  it("語がメモにだけあるとき、語の前 30 文字から 160 文字を抜き出す (先頭を切ったら …)", () => {
    const excerpt = notesExcerpt(terms("予算"), {
      summary: "定例",
      location: null,
      description: notes,
    });
    expect(excerpt).toBe(`…${"あ".repeat(30)}予算の確認${"い".repeat(125)}`);
  });

  it("タイトルや場所に出ている語、メモに無い語では抜き出さない", () => {
    expect(
      notesExcerpt(terms("予算"), {
        summary: "予算会議",
        location: null,
        description: notes,
      }),
    ).toBeNull();
    expect(
      notesExcerpt(terms("location:予算"), {
        summary: null,
        location: "予算室",
        description: notes,
      }),
    ).toBeNull();
    expect(
      notesExcerpt(terms("title:予算"), {
        summary: null,
        location: null,
        description: notes,
      }),
    ).toBeNull();
  });

  it("notes: の語は、タイトルにあってもメモから抜き出す。HTML はタグを除く", () => {
    expect(
      notesExcerpt(terms("notes:予算"), {
        summary: "予算",
        location: null,
        description: "<p>来期の<b>予算</b></p>",
      }),
    ).toBe("来期の 予算");
  });
});
