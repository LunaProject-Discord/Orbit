import { describe, expect, it } from "vitest";
import {
  defaultCalendarFor,
  withSoleAccountDefaults,
} from "@/lib/calendar/default-calendar";

const calendar = (
  id: string,
  accountId: string | null,
  options: { visible?: boolean; accountDefault?: boolean } = {},
) => ({
  id,
  accountId,
  visible: options.visible ?? true,
  accountDefault: options.accountDefault ?? false,
});

describe("defaultCalendarFor", () => {
  it("先頭のカレンダーのアカウントに既定のカレンダーがあれば、それにする", () => {
    expect(
      defaultCalendarFor([
        calendar("work", "icloud"),
        calendar("home", "icloud", { accountDefault: true }),
        calendar("gmail", "google", { accountDefault: true }),
      ]),
    ).toBe("home");
  });

  it("既定のカレンダーが隠れていれば、表示中の先頭のまま", () => {
    expect(
      defaultCalendarFor([
        calendar("work", "icloud"),
        calendar("home", "icloud", { accountDefault: true, visible: false }),
      ]),
    ).toBe("work");
  });

  it("既定が分からなければ、表示中の先頭。表示中が無ければ先頭", () => {
    expect(
      defaultCalendarFor([
        calendar("hidden", "a", { visible: false }),
        calendar("shown", "a"),
      ]),
    ).toBe("shown");
    expect(
      defaultCalendarFor([calendar("hidden", null, { visible: false })]),
    ).toBe("hidden");
    expect(defaultCalendarFor([])).toBeNull();
  });
});

describe("withSoleAccountDefaults", () => {
  const row = (
    id: string,
    accountId: string | null,
    extra: Record<string, unknown> = {},
  ) =>
    ({
      id,
      accountId,
      accountDefault: false,
      source: "caldav",
      birthdays: false,
      holidays: false,
      holidayRegion: null,
      ...extra,
    }) as Parameters<typeof withSoleAccountDefaults>[0][number] & {
      id: string;
    };

  it("誕生日と祝日を除いて 1 つだけなら、アカウントの既定にする", () => {
    const result = withSoleAccountDefaults([
      row("home", "icloud"),
      row("birthdays", "icloud", { birthdays: true }),
      row("holidays", "icloud", { holidays: true }),
      row("a", "google"),
      row("b", "google"),
      row("local", null, { source: "local" }),
    ]);
    expect(
      result.filter((entry) => entry.accountDefault).map((entry) => entry.id),
    ).toEqual(["home"]);
  });

  it("変えないカレンダーは同じものを返す", () => {
    const keep = row("a", "google", { accountDefault: true });
    const [first] = withSoleAccountDefaults([keep, row("b", "google")]);
    expect(first).toBe(keep);
  });
});
