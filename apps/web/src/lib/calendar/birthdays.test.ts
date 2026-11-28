import { describe, expect, it } from "vitest";
import type { Account } from "@/lib/api";
import type { Calendar } from "@/lib/calendar/api";
import {
  birthdayMembers,
  dedupeBirthdays,
  MERGED_BIRTHDAYS_ID,
  mergeBirthdays,
} from "@/lib/calendar/birthdays";
import { groupCalendars } from "@/lib/calendar/groups";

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
    expect(birthdayMembers(merged).map((c) => c.id)).toEqual([
      "g-birthdays",
      "ms-birthdays",
    ]);
    // 1 つでも表示・通知がオンならオン。
    expect(merged.visible).toBe(true);
    expect(merged.notify).toBe(true);
    expect(merged.readOnly).toBe(true);
  });

  it("誕生日のカレンダーが無ければまとめない", () => {
    expect(mergeBirthdays([work])).toBeNull();
    expect(birthdayMembers(work)).toEqual([work]);
  });

  it("同じ日に同じ名前の誕生日は 1 つにする (ほかの予定はそのまま)", () => {
    const items = [
      { birthday: true, title: "田中 太郎の誕生日", day: "2026-12-01" },
      { birthday: true, title: "田中太郎の誕生日", day: "2026-12-01" },
      { birthday: true, title: "田中太郎の誕生日", day: "2027-12-01" },
      { birthday: false, title: "会議", day: "2026-12-01" },
      { birthday: false, title: "会議", day: "2026-12-01" },
    ];
    expect(dedupeBirthdays(items, (item) => item)).toEqual([
      items[0],
      items[2],
      items[3],
      items[4],
    ]);
  });
});
