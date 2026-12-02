import { describe, expect, it } from "vitest";
import type { Account } from "@/lib/api";
import type { Calendar } from "@/lib/calendar/api";
import { groupCalendars } from "@/lib/calendar/groups";
import {
  dedupeMerged,
  isHiddenAccountHolidays,
  MERGED_BIRTHDAYS_ID,
  MERGED_HOLIDAYS_ID,
  mergeCalendars,
  mergedMembers,
} from "@/lib/calendar/merged-calendars";

function calendar(id: string, patch: Partial<Calendar> = {}): Calendar {
  return {
    id,
    accountId: "a1",
    source: "google",
    name: id,
    sortOrder: null,
    visible: true,
    readOnly: false,
    notify: true,
    ...patch,
  } as Calendar;
}

const account = {
  id: "a1",
  email: "a1@example.com",
  displayName: null,
  sortOrder: null,
  createdAt: "2026-01-01T00:00:00Z",
  calendarEnabled: true,
  calendarError: null,
} as Account;

describe("国や地域の分かるアカウントの祝日は出さない", () => {
  it("holidayRegion の付いたアカウントの祝日は、まとめた「祝日」にも入れない", () => {
    const google = calendar("g-holidays", {
      name: "日本の祝日",
      holidays: true,
      holidayRegion: "jp",
    });
    const christian = calendar("g-christian", {
      name: "キリスト教の祝日",
      holidays: true,
      holidayRegion: null,
    });
    const orbit = calendar("orbit-holidays", {
      accountId: null,
      source: "holidays",
      name: "日本の祝日",
    });
    expect(isHiddenAccountHolidays(google)).toBe(true);
    expect(isHiddenAccountHolidays(christian)).toBe(false);
    expect(isHiddenAccountHolidays(orbit)).toBe(false);
    const [merged] = mergeCalendars([google, christian, orbit]);
    expect(mergedMembers(merged as Calendar).map((c) => c.id)).toEqual([
      "orbit-holidays",
      "g-christian",
    ]);
    // アカウントの祝日しか無ければ、「祝日」も作らない。
    expect(mergeCalendars([google])).toEqual([]);
    expect(groupCalendars([google], [account])).toEqual([]);
  });
});

describe("祝日のカレンダーをまとめる", () => {
  it("Orbit の祝日を先にし、Google・Outlook の祝日と 1 つの「祝日」にする", () => {
    const google = calendar("g-holidays", {
      name: "日本の祝日",
      holidays: true,
    });
    const outlook = calendar("ms-holidays", {
      accountId: "a2",
      source: "microsoft",
      name: "日本 の休日",
      holidays: true,
      visible: false,
    });
    const orbit = calendar("orbit-holidays", {
      accountId: null,
      source: "holidays",
      name: "日本の祝日",
    });
    const groups = groupCalendars([google, outlook, orbit], [account]);
    expect(groups.map((group) => group.key)).toEqual(["other"]);
    const [merged] = groups[0]?.calendars ?? [];
    expect([merged?.id, merged?.name, merged?.source]).toEqual([
      MERGED_HOLIDAYS_ID,
      "祝日",
      "holidays",
    ]);
    expect(mergedMembers(merged as Calendar).map((c) => c.id)).toEqual([
      "orbit-holidays",
      "g-holidays",
      "ms-holidays",
    ]);
  });
});

describe("誕生日のカレンダーをまとめる", () => {
  const google = calendar("g-birthdays", {
    name: "誕生日",
    birthdays: true,
    readOnly: true,
    notify: false,
  });
  const outlook = calendar("ms-birthdays", {
    accountId: "a2",
    source: "microsoft",
    name: "Birthdays",
    birthdays: true,
    readOnly: true,
    visible: false,
    notify: true,
  });
  const work = calendar("work");

  it("アカウントのまとまりから外し、「その他」の「誕生日」1 つにする", () => {
    const groups = groupCalendars([google, work, outlook], [account]);
    expect(groups.map((group) => group.key)).toEqual(["a1", "other"]);
    expect(groups[0]?.calendars.map((c) => c.id)).toEqual(["work"]);
    const other = groups.at(-1)?.calendars ?? [];
    expect(other.map((c) => [c.id, c.name])).toEqual([
      [MERGED_BIRTHDAYS_ID, "誕生日"],
    ]);
    const merged = other[0] as Calendar;
    expect(mergedMembers(merged).map((c) => c.id)).toEqual([
      "g-birthdays",
      "ms-birthdays",
    ]);
    // 1 つでも表示・通知がオンならオン。
    expect(merged.visible).toBe(true);
    expect(merged.notify).toBe(true);
    expect(merged.readOnly).toBe(true);
  });

  it("誕生日のカレンダーが無ければまとめない", () => {
    expect(mergeCalendars([work])).toEqual([]);
    expect(mergedMembers(work)).toEqual([work]);
  });

  it("同じ日に同じ名前の誕生日は 1 つにする (ほかの予定はそのまま)", () => {
    const items = [
      { kind: "birthdays", title: "田中 太郎の誕生日", day: "2026-12-01" },
      { kind: "birthdays", title: "田中太郎の誕生日", day: "2026-12-01" },
      { kind: "birthdays", title: "田中太郎の誕生日", day: "2027-12-01" },
      { kind: "holidays", title: "田中太郎の誕生日", day: "2026-12-01" },
      { kind: null, title: "会議", day: "2026-12-01" },
      { kind: null, title: "会議", day: "2026-12-01" },
    ] as const;
    expect(dedupeMerged(items, (item) => item)).toEqual([
      items[0],
      items[2],
      items[3],
      items[4],
      items[5],
    ]);
  });
});
