import { describe, expect, it } from "vitest";
import type { Account } from "@/lib/api";
import type { Calendar } from "@/lib/calendar/api";
import {
  groupCalendars,
  groupSortable,
  inSidebarOrder,
  reorderChanges,
} from "@/lib/calendar/groups";

function account(id: string, patch: Partial<Account> = {}): Account {
  return {
    id,
    email: `${id}@example.com`,
    displayName: null,
    sortOrder: null,
    createdAt: `2026-01-0${id.length}T00:00:00Z`,
    calendarEnabled: true,
    calendarError: null,
    ...patch,
  } as Account;
}

function calendar(id: string, accountId: string | null): Calendar {
  return {
    id,
    accountId,
    source: accountId ? "google" : "local",
    name: id,
    sortOrder: null,
  } as Calendar;
}

describe("groupCalendars のカレンダーの同期の失敗", () => {
  it("アカウントの calendarError をまとまりに載せる", () => {
    const groups = groupCalendars(
      [calendar("c1", "a")],
      [account("a", { calendarError: "トークンが無効です" })],
    );
    expect(groups[0]).toMatchObject({ key: "a", error: "トークンが無効です" });
  });

  it("カレンダーがまだ無くても、失敗していればまとまりを出す", () => {
    const groups = groupCalendars(
      [],
      [account("a", { calendarError: "権限がありません" }), account("bb")],
    );
    expect(groups.map((group) => [group.key, group.calendars.length])).toEqual([
      ["a", 0],
    ]);
  });

  it("カレンダーを使っていないアカウントの古い失敗は出さない", () => {
    const groups = groupCalendars(
      [calendar("c1", "a")],
      [account("a", { calendarEnabled: false, calendarError: "古い失敗" })],
    );
    expect(groups[0]?.error).toBe(null);
  });
});

describe("groupCalendars の一覧に無いアカウント", () => {
  it("既定では、仮の名前のまとまりを出さない", () => {
    const groups = groupCalendars(
      [calendar("c1", "a"), calendar("c2", "bb"), calendar("c3", null)],
      [account("a")],
    );
    expect(groups.map((group) => group.key)).toEqual(["a", "local"]);
  });

  it("一覧を取得できなかったときは、仮の名前で出す", () => {
    const groups = groupCalendars([calendar("c1", "a")], [], {
      unknownAccounts: true,
    });
    expect(groups).toMatchObject([{ key: "a", name: "アカウント" }]);
  });
});

describe("アカウントの中のカレンダーの並び替え", () => {
  const ordered = (id: string, accountId: string, sortOrder: number | null) =>
    ({ ...calendar(id, accountId), sortOrder }) as Calendar;

  it("表示順 (sortOrder) の小さい順、無いものは名前の順で後ろに並べる", () => {
    const groups = groupCalendars(
      [
        ordered("b", "a", null),
        ordered("z", "a", 1),
        ordered("a", "a", null),
        ordered("y", "a", 0),
      ],
      [account("a")],
    );
    expect(groups[0]?.calendars.map((entry) => entry.id)).toEqual([
      "y",
      "z",
      "a",
      "b",
    ]);
  });

  it("新しい並びを 0 からの表示順にし、変わらないものは送らない", () => {
    const list = [
      ordered("c1", "a", 0),
      ordered("c2", "a", null),
      ordered("c3", "a", 2),
    ];
    expect(reorderChanges(list, ["c2", "c1", "c3"])).toEqual([
      ["c2", 0],
      ["c1", 1],
    ]);
  });

  it("「その他」(まとめた祝日・誕生日) と 1 つだけのまとまりは並び替えない", () => {
    const groups = groupCalendars(
      [
        calendar("c1", "a"),
        calendar("c2", "a"),
        calendar("c3", "b"),
        { ...calendar("x", null), source: "caldav" } as Calendar,
        { ...calendar("y", null), source: "caldav" } as Calendar,
      ],
      [account("a"), account("bb")],
      { unknownAccounts: true },
    );
    const sortable = Object.fromEntries(
      groups.map((group) => [group.key, groupSortable(group)]),
    );
    expect(sortable).toMatchObject({ a: true, b: false, other: false });
  });

  it("予定の作成の既定に使う順は、サイドバーの順 (アカウント → 中の並び)", () => {
    const list = [
      { ...calendar("local", null), sortOrder: 0 } as Calendar,
      ordered("a2", "a", 1),
      ordered("b1", "b", 0),
      ordered("a1", "a", 0),
      ordered("x", "missing", null),
    ];
    const groups = groupCalendars(list, [
      account("b", { sortOrder: 1 }),
      account("a", { sortOrder: 0 }),
    ]);
    expect(inSidebarOrder(list, groups).map((entry) => entry.id)).toEqual([
      "a1",
      "a2",
      "b1",
      "local",
      // サイドバーに出ていないもの (アカウントの一覧に無い) は元の順で後ろに。
      "x",
    ]);
  });
});
