import { describe, expect, it } from "vitest";
import { matchSearch, parseSearchQuery, type SearchDoc } from "./search-local";

const doc = (overrides: Partial<SearchDoc>): SearchDoc => ({
  subject: "",
  from: [{ address: "someone@example.com" }],
  recipients: [{ address: "me@example.com" }],
  snippet: "",
  body: null,
  receivedAt: "2026-11-01T00:00:00Z",
  hasAttachments: false,
  seen: true,
  flagged: false,
  ...overrides,
});

const matches = (target: SearchDoc, q: string) =>
  matchSearch(target, parseSearchQuery(q)) !== null;

describe("matchSearch (端末内の検索)", () => {
  it("全角と半角・大文字と小文字を区別しない (サーバーの検索と同じ)", () => {
    const target = doc({ subject: "ＡＢＣ商事より", body: "ｱﾏｿﾞﾝで購入" });
    expect(matches(target, "abc")).toBe(true);
    expect(matches(target, "アマゾン")).toBe(true);
  });

  it("本文の途中の改行や名前の空白があっても見つかる", () => {
    const target = doc({
      from: [{ name: "佐藤 美咲", address: "misaki@example.jp" }],
      body: "今月分のご請求\r\n書をお送りします。",
    });
    expect(matches(target, "請求書")).toBe(true);
    expect(matches(target, "from:佐藤美咲")).toBe(true);
    expect(matches(target, "to:佐藤美咲")).toBe(false);
  });

  it("抜粋は、当たった箇所の前後を元の文字のまま返す", () => {
    const target = doc({ body: "今月分のご請求\r\n書をお送りします。" });
    expect(matchSearch(target, parseSearchQuery("請求書"))).toEqual({
      excerpt: "今月分のご請求 書をお送りします。",
    });
  });

  it("during: はその日・その月・その年に受け取ったメール (端末の時刻で区切る)", () => {
    // 末尾に Z を付けない時刻は、端末の時刻として読まれる。
    const target = doc({ receivedAt: "2026-11-10T12:00:00" });
    expect(matches(target, "during:2026-11-10")).toBe(true);
    expect(matches(target, "during:2026/11/9")).toBe(false);
    expect(matches(target, "during:2026-11")).toBe(true);
    expect(matches(target, "during:2026.10")).toBe(false);
    expect(matches(target, "during:2026")).toBe(true);
    expect(matches(target, "during:2025")).toBe(false);
    // 月の最後の日の終わりまでを含み、次の月の 0 時からは含まない。
    expect(
      matches(doc({ receivedAt: "2026-11-30T23:59:00" }), "during:2026-11"),
    ).toBe(true);
    expect(
      matches(doc({ receivedAt: "2026-12-01T00:00:00" }), "during:2026-11"),
    ).toBe(false);
  });

  it("after: と別名の since: はその日を含まない (翌日以降)", () => {
    const target = doc({ receivedAt: "2026-11-10T12:00:00" });
    expect(matches(target, "after:2026-11-09")).toBe(true);
    expect(matches(target, "after:2026-11-10")).toBe(false);
    expect(matches(target, "since:2026-11-09")).toBe(true);
    expect(matches(target, "since:2026-11-10")).toBe(false);
    expect(matches(target, "before:2026-11-10")).toBe(false);
    expect(matches(target, "until:2026-11-11")).toBe(true);
    expect(parseSearchQuery("after:2026-11-30").nodes).toEqual([
      { kind: "since", date: "2026-12-01" },
    ]);
  });

  it("期間として読めない during: と、-during: は語として探す", () => {
    expect(parseSearchQuery("during:2026-13").nodes).toEqual([
      { kind: "text", field: "any", text: "during:2026-13", negated: false },
    ]);
    expect(parseSearchQuery("-during:2026").nodes).toEqual([
      { kind: "text", field: "any", text: "during:2026", negated: true },
    ]);
    expect(parseSearchQuery("during:2026-11").nodes).toEqual([
      { kind: "during", from: "2026-11-01", to: "2026-12-01" },
    ]);
  });
});
