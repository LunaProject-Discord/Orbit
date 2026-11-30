// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  changeCalendarStartView,
  DEFAULT_CALENDAR_START_VIEW,
  refreshCalendarStartView,
  resetCalendarStartViewForTest,
} from "@/lib/calendar/start-view-settings";

afterEach(() => {
  localStorage.clear();
  resetCalendarStartViewForTest();
});

const current = () =>
  JSON.parse(localStorage.getItem("calendar.start-view.v1") ?? "null");

describe("カレンダーを開いたときの表示の同期", () => {
  it("サーバーの値を使い、端末に控える", async () => {
    const save = vi.fn();
    await refreshCalendarStartView(
      async () => ({ calendarStartView: { wide: "month", narrow: "agenda" } }),
      save,
    );
    expect(current()).toEqual({ wide: "month", narrow: "agenda" });
    expect(save).not.toHaveBeenCalled();
  });

  it("サーバーに無ければ、以前の端末ごとの設定をサーバーに保存する", async () => {
    localStorage.setItem(
      "mail.preferences.v1",
      JSON.stringify({ calendarStartWide: "year" }),
    );
    const save = vi.fn(async () => {});
    await refreshCalendarStartView(
      async () => ({ calendarStartView: null }),
      save,
    );
    expect(save).toHaveBeenCalledWith({ wide: "year", narrow: "3day" });
    expect(current()).toEqual({ wide: "year", narrow: "3day" });
  });

  it("サーバーにも端末にも無ければ標準のまま、保存しない", async () => {
    const save = vi.fn(async () => {});
    await refreshCalendarStartView(
      async () => ({ calendarStartView: null }),
      save,
    );
    expect(save).not.toHaveBeenCalled();
    expect(current()).toEqual(DEFAULT_CALENDAR_START_VIEW);
  });

  it("保存できなければ元に戻す", async () => {
    const ok = await changeCalendarStartView(
      { wide: "day", narrow: "day" },
      async () => {
        throw new Error("offline");
      },
    );
    expect(ok).toBe(false);
    expect(current()).toEqual(DEFAULT_CALENDAR_START_VIEW);
  });
});
