import { describe, expect, it } from "vitest";
import { calendarColor } from "@/components/calendar/colors";
import type { Calendar } from "@/lib/calendar/api";

const calendar = (fields: Partial<Calendar>) =>
  ({
    id: "c",
    accountId: "a",
    source: "google",
    color: "#123456",
    ...fields,
  }) as Calendar;
const accountColor = (accountId: string) =>
  accountId === "a" ? "#f97316" : "#000000";

describe("calendarColor", () => {
  it("アカウントの既定のカレンダーは、色を選んでいなければアカウントの色", () => {
    expect(
      calendarColor(calendar({ accountDefault: true }), 0, accountColor),
    ).toBe("#f97316");
  });

  it("利用者が色を選んだら、その色を優先する", () => {
    expect(
      calendarColor(
        calendar({ accountDefault: true, colorCustom: true }),
        0,
        accountColor,
      ),
    ).toBe("#123456");
  });

  it("既定でないカレンダーは今までどおり (同期先の色、無ければ並び順の色)", () => {
    expect(calendarColor(calendar({}), 0, accountColor)).toBe("#123456");
    expect(calendarColor(calendar({ color: null }), 1, accountColor)).toBe(
      "#6366f1",
    );
  });
});
