import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetWidgetCalendars, publishWidgetCalendars } from "./widgets";

const shell = vi.hoisted(() => ({
  setWidgetCalendars: vi.fn(async (): Promise<void> => {}),
}));

vi.mock("@/lib/native/app", () => ({
  isNativeApp: () => true,
  loadAppShell: async () => ({ AppShell: shell }),
}));

const calendars = [{ id: "c1", visible: false, color: "#5B5BF0" }];

describe("publishWidgetCalendars", () => {
  beforeEach(() => {
    shell.setWidgetCalendars.mockReset().mockResolvedValue(undefined);
    forgetWidgetCalendars();
  });

  it("同じ内容は 1 度だけ伝え、変わったら伝え直す", async () => {
    await publishWidgetCalendars(calendars);
    await publishWidgetCalendars(calendars.map((item) => ({ ...item })));
    expect(shell.setWidgetCalendars).toHaveBeenCalledTimes(1);
    expect(shell.setWidgetCalendars).toHaveBeenCalledWith({ calendars });
    await publishWidgetCalendars([
      { id: "c1", visible: true, color: "#5B5BF0" },
    ]);
    expect(shell.setWidgetCalendars).toHaveBeenCalledTimes(2);
  });

  it("利用者が替わったあとは、同じ内容でも伝え直す", async () => {
    await publishWidgetCalendars(calendars);
    forgetWidgetCalendars();
    await publishWidgetCalendars(calendars);
    expect(shell.setWidgetCalendars).toHaveBeenCalledTimes(2);
  });

  it("古いアプリ本体 (メソッドが無い) でも失敗しない", async () => {
    shell.setWidgetCalendars.mockRejectedValue(new Error("not implemented"));
    await expect(publishWidgetCalendars(calendars)).resolves.toBeUndefined();
  });
});
