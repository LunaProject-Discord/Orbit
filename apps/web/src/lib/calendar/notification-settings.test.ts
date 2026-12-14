import { DEFAULT_CALENDAR_NOTIFICATION_SETTINGS } from "@orbit/core/calendar-notifications";
import { ALL_DAY_DEFAULT_CHOICES } from "@orbit/core/reminders";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Calendar } from "@/lib/calendar/api";
import {
  allDayReminderLabel,
  allDayReminderParts,
  allDayReminderText,
  allDayReminderValue,
  CalendarNotifyUnsupportedError,
  calendarDefaultMinutes,
  changeCalendarNotificationSettings,
  currentCalendarNotificationSettings,
  defaultMinutesText,
  deviceCalendarEnabledFrom,
  newEventDefaultMinutes,
  nextReminderMinutes,
  overlayCalendar,
  parseTimeInput,
  refreshCalendarNotificationSettings,
  reminderTimeText,
  resetCalendarNotificationSettingsForTest,
  saveCalendarNotify,
  settingDefaultMinutes,
  timedReminderMaxAmount,
  timedReminderParts,
  timedReminderValue,
  timeInputValue,
} from "@/lib/calendar/notification-settings";
import { calendar } from "@/lib/calendar/offline/test-support";

const READY = {
  status: "ready" as const,
  value: {
    calendarNotifications: DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
    timeZone: "Asia/Tokyo",
  },
};

afterEach(() => resetCalendarNotificationSettingsForTest());

describe("終日の予定の通知の値", () => {
  it("開始日の 0:00 の何分前かを、何日前と時刻に分ける", () => {
    const parts = (daysBefore: number, hour: number, minute = 0) => ({
      daysBefore,
      hour,
      minute,
    });
    expect(allDayReminderParts(-540)).toEqual(parts(0, 9));
    expect(allDayReminderParts(0)).toEqual(parts(0, 0));
    expect(allDayReminderParts(900)).toEqual(parts(1, 9));
    expect(allDayReminderParts(420)).toEqual(parts(1, 17));
    expect(allDayReminderParts(9540)).toEqual(parts(7, 9));
    // 時刻のある予定の「10 分前」は、終日では前日 23:50。
    expect(allDayReminderParts(10)).toEqual(parts(1, 23, 50));
    // 範囲の外は丸める (下限は当日 23:59)。
    expect(allDayReminderParts(-5000)).toEqual(parts(0, 23, 59));
  });

  it("何日前と時刻から値に戻し、範囲の外は丸める", () => {
    expect(allDayReminderValue({ daysBefore: 0, hour: 9, minute: 0 })).toBe(
      -540,
    );
    expect(allDayReminderValue({ daysBefore: 1, hour: 9, minute: 0 })).toBe(
      900,
    );
    expect(allDayReminderValue({ daysBefore: 40, hour: 0, minute: 0 })).toBe(
      28 * 1440,
    );
    for (const minutes of [-1439, -540, 0, 1, 900, 1440, 40320]) {
      expect(allDayReminderValue(allDayReminderParts(minutes))).toBe(minutes);
    }
  });

  it("「当日 9:00」「前日 9:00」の形で出す", () => {
    expect(allDayReminderText(-540)).toBe("当日 9:00");
    expect(allDayReminderText(900)).toBe("前日 9:00");
    expect(allDayReminderText(420)).toBe("前日 17:00");
    expect(allDayReminderText(2340)).toBe("2 日前 9:00");
    expect(allDayReminderText(9540)).toBe("1 週間前 9:00");
    expect(allDayReminderText(-1439)).toBe("当日 23:59");
    expect(allDayReminderLabel({ method: "display", minutes: -540 })).toBe(
      "当日 9:00に通知",
    );
    expect(allDayReminderLabel({ method: "email", minutes: 900 })).toBe(
      "前日 9:00にメール",
    );
    expect(ALL_DAY_DEFAULT_CHOICES.map(allDayReminderText)).toEqual([
      "当日 9:00",
      "前日 17:00",
      "前日 9:00",
      "2 日前 9:00",
      "1 週間前 9:00",
    ]);
  });

  it("既定の通知を「10 分前、1 時間前」のように並べる", () => {
    expect(reminderTimeText(0)).toBe("予定の時刻");
    expect(reminderTimeText(90)).toBe("1 時間 30 分前");
    expect(reminderTimeText(120)).toBe("2 時間前");
    expect(defaultMinutesText([60, 10, 60], false)).toBe("10 分前、1 時間前");
    expect(defaultMinutesText([900, -540], true)).toBe("当日 9:00、前日 9:00");
    expect(defaultMinutesText([], true)).toBe("通知しない");
  });

  it("時刻のある予定の通知を「数 + 単位」に分け、戻す", () => {
    expect(timedReminderParts(0)).toEqual({ amount: 0, unit: "minute" });
    expect(timedReminderParts(90)).toEqual({ amount: 90, unit: "minute" });
    expect(timedReminderParts(120)).toEqual({ amount: 2, unit: "hour" });
    expect(timedReminderParts(2880)).toEqual({ amount: 2, unit: "day" });
    expect(timedReminderParts(10080)).toEqual({ amount: 1, unit: "week" });
    // 入力中の単位で割り切れれば、その単位のまま (60 分を 1 時間に直さない)。
    expect(timedReminderParts(60, "minute")).toEqual({
      amount: 60,
      unit: "minute",
    });
    expect(timedReminderParts(90, "hour")).toEqual({
      amount: 90,
      unit: "minute",
    });
    expect(timedReminderValue(3, "hour")).toBe(180);
    // 上限は 28 日前。
    expect(timedReminderValue(5, "week")).toBe(28 * 1440);
    expect(timedReminderMaxAmount("minute")).toBe(40320);
    expect(timedReminderMaxAmount("hour")).toBe(672);
    expect(timedReminderMaxAmount("day")).toBe(28);
    expect(timedReminderMaxAmount("week")).toBe(4);
  });

  it("通知を足すときは、まだ使っていない候補から選ぶ", () => {
    expect(nextReminderMinutes([], false)).toBe(10);
    expect(nextReminderMinutes([10], false)).toBe(0);
    expect(nextReminderMinutes([], true)).toBe(-540);
    expect(nextReminderMinutes([-540], true)).toBe(420);
  });

  it("時刻の入力欄の値を読み書きする", () => {
    expect(timeInputValue({ hour: 9, minute: 0 })).toBe("09:00");
    expect(timeInputValue({ hour: 23, minute: 59 })).toBe("23:59");
    expect(parseTimeInput("09:05")).toEqual({ hour: 9, minute: 5 });
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("")).toBeNull();
  });
});

describe("すべての端末で共通の設定", () => {
  it("古いサーバー (項目が無い) は unsupported にし、取り直さない", async () => {
    const load = vi.fn().mockResolvedValue(null);
    await refreshCalendarNotificationSettings({ load });
    expect(currentCalendarNotificationSettings().status).toBe("unsupported");
    await refreshCalendarNotificationSettings({ load });
    expect(load).toHaveBeenCalledTimes(1);
    // 古いサーバーでは、終日の既定は標準の値 (当日 9:00) として扱う。
    expect(
      settingDefaultMinutes(currentCalendarNotificationSettings(), true),
    ).toEqual([-540]);
  });

  it("取得できないときは error", async () => {
    await refreshCalendarNotificationSettings({
      load: () => Promise.reject(new Error("offline")),
    });
    expect(currentCalendarNotificationSettings().status).toBe("error");
  });

  it("変更はすぐ反映し、保存できたら残す (全体を送る)", async () => {
    resetCalendarNotificationSettingsForTest(READY);
    const save = vi.fn().mockResolvedValue(undefined);
    const rows = [
      { minutes: 900, enabled: true },
      { minutes: -540, enabled: false },
    ];
    const saved = await changeCalendarNotificationSettings(
      { allDayReminders: rows },
      save,
    );
    expect(saved).toBe(true);
    expect(save).toHaveBeenCalledWith({
      calendarNotifications: {
        ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
        allDayReminders: rows,
      },
      timeZone: "Asia/Tokyo",
    });
    expect(
      currentCalendarNotificationSettings().value?.calendarNotifications
        .allDayReminders,
    ).toEqual(rows);
  });

  it("既定の通知は、カレンダーの既定があればそれ、無ければ利用者ごとの既定", () => {
    const settings = {
      status: "ready" as const,
      value: {
        calendarNotifications: {
          ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
          allDayReminders: [
            { minutes: 900, enabled: true },
            { minutes: 2340, enabled: false },
          ],
          timedReminders: [
            { minutes: 30, enabled: true },
            { minutes: 10, enabled: true },
            { minutes: 5, enabled: false },
          ],
        },
        timeZone: "Asia/Tokyo",
      },
    };
    expect(
      calendarDefaultMinutes(
        { defaultReminders: null, defaultAllDayReminders: null },
        false,
        settings,
      ),
    ).toEqual([10, 30]);
    expect(
      calendarDefaultMinutes(
        { defaultReminders: [], defaultAllDayReminders: null },
        false,
        settings,
      ),
    ).toEqual([]);
    expect(
      calendarDefaultMinutes({ defaultReminders: [] }, true, settings),
    ).toEqual([900]);
    expect(
      calendarDefaultMinutes(
        {
          defaultReminders: [],
          defaultAllDayReminders: [{ method: "display", minutes: -540 }],
        },
        true,
        settings,
      ),
    ).toEqual([-540]);
    // カレンダーの既定の無効の行は数えない。
    expect(
      calendarDefaultMinutes(
        {
          defaultReminders: [
            { method: "display", minutes: 60, enabled: false },
            { method: "display", minutes: 15 },
          ],
        },
        false,
        settings,
      ),
    ).toEqual([15]);
  });

  it("保存できなければ元に戻す", async () => {
    resetCalendarNotificationSettingsForTest(READY);
    const saved = await changeCalendarNotificationSettings(
      { invites: false, timeZone: "UTC" },
      () => Promise.reject(new Error("offline")),
    );
    expect(saved).toBe(false);
    expect(currentCalendarNotificationSettings()).toBe(READY);
  });

  it("取得前は変えられない", async () => {
    const save = vi.fn();
    expect(
      await changeCalendarNotificationSettings({ invites: false }, save),
    ).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("端末ごとのオン・オフ", () => {
  it("未設定は新着メールの通知と同じ", () => {
    expect(deviceCalendarEnabledFrom(null, true)).toBe(true);
    expect(deviceCalendarEnabledFrom(null, false)).toBe(false);
    expect(deviceCalendarEnabledFrom("off", true)).toBe(false);
    expect(deviceCalendarEnabledFrom("on", false)).toBe(true);
  });
});

describe("カレンダーごとの通知", () => {
  const base = calendar({ notify: true, notifyDefault: true });

  it("保存した値を返す", async () => {
    const update = vi.fn(async (_id: string, changes: Partial<Calendar>) => ({
      ...base,
      ...changes,
    }));
    const saved = await saveCalendarNotify(base, { notify: false }, update);
    expect(saved.notify).toBe(false);
    expect(update).toHaveBeenCalledWith(base.id, { notify: false });
  });

  it("古いサーバー (応答に notify が無い、または値が変わらない) は失敗にする", async () => {
    const { notify: _notify, ...old } = base;
    await expect(
      saveCalendarNotify(base, { notify: false }, async () => old),
    ).rejects.toBeInstanceOf(CalendarNotifyUnsupportedError);
    await expect(
      saveCalendarNotify(base, { notify: false }, async () => base),
    ).rejects.toBeInstanceOf(CalendarNotifyUnsupportedError);
  });

  it("カレンダーごとの終日の既定を知らないサーバー (応答に項目が無い) は失敗にする", async () => {
    const { defaultAllDayReminders: _all, ...old } = {
      ...base,
      defaultAllDayReminders: null,
    };
    const changes = {
      defaultAllDayReminders: [{ method: "display" as const, minutes: 900 }],
    };
    await expect(
      saveCalendarNotify(base, changes, async () => old),
    ).rejects.toBeInstanceOf(CalendarNotifyUnsupportedError);
    const saved = await saveCalendarNotify(base, changes, async () => ({
      ...base,
      ...changes,
    }));
    expect(saved.defaultAllDayReminders).toEqual(
      changes.defaultAllDayReminders,
    );
  });

  it("控えが追い付くまで保存した値を重ねる", () => {
    const saved = { ...base, notify: false, updatedAt: "2026-11-27T10:00:01Z" };
    const listed = { ...base, updatedAt: "2026-11-27T10:00:00Z" };
    expect(overlayCalendar(listed, saved, undefined).notify).toBe(false);
    // 控えが同じか新しくなったら控えの値。
    expect(
      overlayCalendar(
        { ...base, notify: true, updatedAt: "2026-11-27T10:00:02Z" },
        saved,
        undefined,
      ).notify,
    ).toBe(true);
    // 保存中の値は一番上。
    expect(overlayCalendar(listed, undefined, { notify: false }).notify).toBe(
      false,
    );
  });
});

describe("新しい予定に書き込む既定の通知", () => {
  const withTimed = {
    ...READY,
    value: {
      ...READY.value,
      calendarNotifications: {
        ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
        timedReminders: [{ minutes: 10, enabled: true }],
      },
    },
  };

  it("CalDAV (iCloud など) は、終日も時刻ありも Orbit の既定を VALARM として書き込む", () => {
    const icloud = calendar({
      source: "caldav",
      defaultReminders: null,
      defaultAllDayReminders: null,
    });
    expect(newEventDefaultMinutes(icloud, false, withTimed)).toEqual([10]);
    expect(newEventDefaultMinutes(icloud, true, withTimed)).toEqual([-540]);
    // カレンダーの既定があればそちら。
    expect(
      newEventDefaultMinutes(
        {
          ...icloud,
          defaultReminders: [{ method: "display", minutes: 30 }],
        },
        false,
        withTimed,
      ),
    ).toEqual([30]);
    // 既定が無ければ書き込まない。
    expect(newEventDefaultMinutes(icloud, false, READY)).toBeNull();
  });

  it("Google・Outlook は時刻のある予定だけ、Orbit 内のカレンダーは書き込まない", () => {
    expect(
      newEventDefaultMinutes(calendar({ source: "google" }), false, withTimed),
    ).toEqual([10]);
    expect(
      newEventDefaultMinutes(calendar({ source: "google" }), true, withTimed),
    ).toBeNull();
    expect(
      newEventDefaultMinutes(calendar({ source: "local" }), false, withTimed),
    ).toBeNull();
  });
});

describe("reminderTimeText の複合表記", () => {
  it("割り切れない値は大きい単位から並べる", () => {
    expect(reminderTimeText(60)).toBe("1 時間前");
    expect(reminderTimeText(90)).toBe("1 時間 30 分前");
    expect(reminderTimeText(1500)).toBe("1 日 1 時間前");
    expect(reminderTimeText(10080)).toBe("1 週間前");
  });
});
