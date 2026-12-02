import { describe, expect, it } from "vitest";
import {
  calendarPushTtlSeconds,
  cancelText,
  cleanNotificationText,
  DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
  type EventNoticeSnapshot,
  enabledDefaultMinutes,
  eventNoticeChanges,
  formatEventWhen,
  inviteBatchText,
  inviteText,
  NOTICE_OVERFLOW_TAG,
  noticeOverflowText,
  readCalendarNotificationSettings,
  reminderText,
  rsvpFailedText,
  storedCalendarNotificationSettings,
  toCalendarFcmData,
  toReminderMessage,
  updateText,
} from "./calendar-notifications.js";
import { DEFAULT_DATE_FORMATS } from "./date-format.js";
import { planReminders } from "./reminders.js";

const tokyo = {
  timeZone: "Asia/Tokyo",
  now: Date.parse("2026-11-28T00:00:00Z"), // 東京 11/28 (土) 9:00
};

const meeting = {
  allDay: false as const,
  startAt: "2026-11-28T01:00:00Z",
  endAt: "2026-11-28T02:00:00Z",
};

const snapshot = (
  over: Partial<EventNoticeSnapshot> = {},
): EventNoticeSnapshot =>
  ({
    title: "定例会議",
    location: "会議室 A",
    organizer: "山田 太郎",
    sequence: 0,
    timeZone: "Asia/Tokyo",
    ...meeting,
    ...over,
  }) as EventNoticeSnapshot;

describe("formatEventWhen", () => {
  it("今日は時刻だけ、別の日は日付付き", () => {
    expect(formatEventWhen(meeting, tokyo)).toBe("今日 10:00〜11:00");
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-11-29T01:00:00Z",
          endAt: "2026-11-29T02:00:00Z",
        },
        tokyo,
      ),
    ).toBe("明日 10:00〜11:00");
  });

  it("日をまたぐ予定は終わりにも日付", () => {
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-11-28T13:00:00Z",
          endAt: "2026-11-28T16:00:00Z",
        },
        tokyo,
      ),
    ).toBe("今日 22:00〜明日 1:00");
  });

  it("終日は今日・明日・明後日・日付、複数日は範囲", () => {
    const day = (startDate: string, endDate: string) =>
      formatEventWhen({ allDay: true, startDate, endDate }, tokyo);
    expect(day("2026-11-28", "2026-11-29")).toBe("今日 (終日)");
    expect(day("2026-11-29", "2026-11-30")).toBe("明日 (終日)");
    expect(day("2026-11-30", "2026-12-01")).toBe("明後日 (終日)");
    expect(day("2026-12-01", "2026-12-02")).toBe("12/1 (火) (終日)");
    expect(day("2026-11-30", "2026-12-03")).toBe("明後日〜12/2 (水)");
    expect(day("2026-12-01", "2026-12-04")).toBe("12/1 (火)〜12/3 (木)");
  });

  it("利用者のタイムゾーンで今日を決める", () => {
    expect(
      formatEventWhen(meeting, { ...tokyo, timeZone: "America/New_York" }),
    ).toBe("今日 20:00〜21:00"); // ニューヨークでは 11/27 の夜で、今日
    expect(
      formatEventWhen(meeting, {
        ...tokyo,
        now: Date.parse("2026-11-27T04:00:00Z"),
        timeZone: "America/New_York",
      }),
    ).toBe("明日 20:00〜21:00");
    expect(
      formatEventWhen(meeting, {
        ...tokyo,
        now: Date.parse("2026-11-27T04:00:00Z"),
      }),
    ).toBe("明日 10:00〜11:00");
  });

  it("今日より前の予定は日付で出す", () => {
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-11-27T01:00:00Z",
          endAt: "2026-11-27T02:00:00Z",
        },
        tokyo,
      ),
    ).toBe("11/27 (金) 10:00〜11:00");
  });

  it("開始か終了が今年以外なら、日付は年付きの短い日付", () => {
    const newYearEve = { ...tokyo, now: Date.parse("2026-12-30T00:00:00Z") };
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-12-31T14:00:00Z",
          endAt: "2026-12-31T16:00:00Z",
        },
        newYearEve,
      ),
    ).toBe("明日 23:00〜明後日 1:00");
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-12-31T14:00:00Z",
          endAt: "2027-01-02T16:00:00Z",
        },
        newYearEve,
      ),
    ).toBe("明日 23:00〜2027/01/03 (日) 1:00");
    expect(
      formatEventWhen(
        { allDay: true, startDate: "2027-01-05", endDate: "2027-01-06" },
        tokyo,
      ),
    ).toBe("2027/01/05 (火) (終日)");
  });

  it("書式の設定に従う", () => {
    const formats = {
      ...DEFAULT_DATE_FORMATS,
      monthDayFormat: "M月d日 (ddd)",
      shortTimeFormat: "tth:mm",
    };
    expect(
      formatEventWhen(
        {
          allDay: false,
          startAt: "2026-12-05T01:00:00Z",
          endAt: "2026-12-05T02:00:00Z",
        },
        { ...tokyo, formats },
      ),
    ).toBe("12月5日 (土) 午前10:00〜午前11:00");
  });

  it("言葉を使わない設定では、今日も日付で出す", () => {
    const formats = { ...DEFAULT_DATE_FORMATS, relativeDays: false };
    expect(formatEventWhen(meeting, { ...tokyo, formats })).toBe(
      "11/28 (土) 10:00〜11:00",
    );
    expect(
      formatEventWhen(
        { allDay: true, startDate: "2026-11-28", endDate: "2026-11-29" },
        { ...tokyo, formats },
      ),
    ).toBe("11/28 (土) (終日)");
  });
});

describe("リマインダーの文言", () => {
  it("題名と日時・場所", () => {
    expect(
      reminderText(
        meeting,
        { summary: "定例会議", location: "会議室 A" },
        tokyo,
      ),
    ).toEqual({ title: "定例会議", body: "今日 10:00〜11:00 · 会議室 A" });
  });

  it("題名なし、長い題名の切り詰め、制御文字", () => {
    expect(
      reminderText(meeting, { summary: "  ", location: null }, tokyo),
    ).toEqual({ title: "(タイトルなし)", body: "今日 10:00〜11:00" });
    const long = reminderText(
      meeting,
      { summary: `a\u0000b\nc${"x".repeat(200)}`, location: null },
      tokyo,
    );
    expect(long.title.startsWith("a b c")).toBe(true);
    expect([...long.title]).toHaveLength(150);
    expect(long.title.endsWith("…")).toBe(true);
  });

  it("中身を出さない設定", () => {
    expect(
      reminderText(
        meeting,
        { summary: "秘密", location: "どこか" },
        { ...tokyo, detail: "private" },
      ),
    ).toEqual({ title: "予定のリマインダー", body: "今日 10:00 から" });
    expect(
      reminderText(
        { allDay: true, startDate: "2026-11-29", endDate: "2026-11-30" },
        { summary: "秘密", location: null },
        { ...tokyo, detail: "private" },
      ),
    ).toEqual({ title: "予定のリマインダー", body: "明日 (終日)" });
  });

  it("planReminders の結果から通知を作る", () => {
    const [planned] = planReminders({
      calendars: [
        {
          id: "c1",
          notify: true,
          visible: true,
          defaultReminders: [{ method: "display", minutes: 10 }],
          timeZone: "Asia/Tokyo",
        },
      ],
      events: [
        {
          id: "e1",
          calendarId: "c1",
          parentId: null,
          recurrenceId: null,
          status: "confirmed",
          allDay: false,
          startDate: null,
          endDate: null,
          startTimeZone: "Asia/Tokyo",
          rrule: null,
          useDefaultReminders: true,
          reminders: [],
          ...meeting,
        },
      ],
      settings: { timeZone: "Asia/Tokyo", allDay: null },
      from: tokyo.now - 60 * 60_000,
      to: tokyo.now + 24 * 60 * 60_000,
    });
    if (!planned) throw new Error("no reminder");
    const message = toReminderMessage(
      planned,
      { summary: "定例会議", location: null },
      tokyo,
    );
    expect(message).toEqual({
      kind: "event-reminder",
      title: "定例会議",
      body: "今日 10:00〜11:00",
      tag: "cal-rem:e1:-:10",
      eventId: "e1",
      recurrenceId: null,
      expiresAt: Date.parse(meeting.endAt),
      fireAt: Date.parse(meeting.startAt) - 10 * 60_000,
      calendarId: "c1",
    });
    expect(toCalendarFcmData(message)).toEqual({
      kind: "event-reminder",
      title: "定例会議",
      body: "今日 10:00〜11:00",
      tag: "cal-rem:e1:-:10",
      eventId: "e1",
      expiresAt: String(Date.parse(meeting.endAt)),
      // 鳴らす時刻 (延期で開始だけが動いたときに、端末が別の通知と分かるように)。
      fireAt: String(Date.parse(meeting.startAt) - 10 * 60_000),
      calendarId: "c1",
      channel: "calendar-reminders",
    });
  });
});

describe("招待・変更・取り消しの文言", () => {
  it("招待", () => {
    expect(inviteText(snapshot(), tokyo)).toEqual({
      title: "招待: 定例会議",
      body: "山田 太郎 さんから · 今日 10:00〜11:00",
    });
    expect(inviteText(snapshot({ organizer: null }), tokyo).body).toBe(
      "今日 10:00〜11:00",
    );
    expect(inviteText(snapshot(), { ...tokyo, detail: "private" })).toEqual({
      title: "新しい招待",
      body: "",
    });
  });

  it("まとめ", () => {
    expect(
      inviteBatchText(["山田 太郎", "佐藤 花子", "山田 太郎"], 4, {}),
    ).toEqual({ title: "新しい招待 4 件", body: "山田 太郎、佐藤 花子 ほか" });
    expect(inviteBatchText(["a", "b"], 2, {}).body).toBe("a、b");
  });

  it("変更 (日時・場所・両方)", () => {
    const moved = snapshot({
      startAt: "2026-11-29T04:00:00Z",
      endAt: "2026-11-29T05:00:00Z",
    } as Partial<EventNoticeSnapshot>);
    expect(updateText(snapshot(), moved, tokyo)).toEqual({
      title: "変更: 定例会議",
      body: "日時が 明日 13:00〜14:00 になりました",
    });
    expect(
      updateText(snapshot(), snapshot({ location: "会議室 B" }), tokyo).body,
    ).toBe("場所が 会議室 B になりました");
    expect(
      updateText(snapshot(), { ...moved, location: "会議室 B" }, tokyo).body,
    ).toBe("明日 13:00〜14:00 · 会議室 B になりました");
  });

  it("取り消しと出欠の失敗", () => {
    expect(cancelText(snapshot(), tokyo)).toEqual({
      title: "取り消し: 定例会議",
      body: "今日 10:00〜11:00 の予定は取り消されました",
    });
    expect(rsvpFailedText("定例会議")).toEqual({
      title: "出欠を反映できませんでした",
      body: "定例会議",
    });
  });

  it("文言の日時を差し替えられる (繰り返す予定の次の回)", () => {
    const next = {
      allDay: false as const,
      startAt: "2026-12-05T01:00:00Z",
      endAt: "2026-12-05T02:00:00Z",
    };
    const series = snapshot({ rrule: "FREQ=WEEKLY" });
    expect(inviteText(series, tokyo, next).body).toBe(
      "山田 太郎 さんから · 12/5 (土) 10:00〜11:00",
    );
    expect(cancelText(series, tokyo, next).body).toBe(
      "12/5 (土) 10:00〜11:00 の予定は取り消されました",
    );
    // 変わった項目の判定は snapshot どうしで行い、日時だけ差し替える。
    expect(
      updateText(series, { ...series, location: "会議室 B" }, tokyo, next).body,
    ).toBe("場所が 会議室 B になりました");
  });

  it("タイムゾーンだけが変わっても、日時の変更にしない", () => {
    expect(
      eventNoticeChanges(
        snapshot(),
        snapshot({ timeZone: "America/New_York" }),
      ),
    ).toEqual({ when: false, location: false });
    const day = {
      allDay: true,
      startDate: "2026-11-30",
      endDate: "2026-12-01",
    } as Partial<EventNoticeSnapshot>;
    expect(
      eventNoticeChanges(
        snapshot(day),
        snapshot({ ...day, timeZone: "Europe/London" }),
      ).when,
    ).toBe(false);
  });

  it("日時と場所の変化を見分ける (書き方の違いは同じ時刻)", () => {
    expect(
      eventNoticeChanges(
        snapshot(),
        snapshot({
          startAt: "2026-11-28T10:00:00+09:00",
          title: "別の題名",
        } as Partial<EventNoticeSnapshot>),
      ),
    ).toEqual({ when: false, location: false });
    expect(
      eventNoticeChanges(snapshot(), snapshot({ rrule: "FREQ=DAILY" })).when,
    ).toBe(true);
    expect(
      eventNoticeChanges(
        snapshot(),
        snapshot({
          allDay: true,
          startDate: "2026-11-28",
          endDate: "2026-11-29",
        } as Partial<EventNoticeSnapshot>),
      ).when,
    ).toBe(true);
  });
});

describe("その他", () => {
  it("設定を読む", () => {
    expect(readCalendarNotificationSettings(null)).toEqual(
      DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
    );
    expect(
      readCalendarNotificationSettings({
        invites: false,
        allDay: null,
        detail: "private",
        changes: "yes",
      }),
    ).toEqual({
      invites: false,
      changes: true,
      replies: false,
      allDayReminders: [],
      timedReminders: [],
      detail: "private",
    });
    // 古い形 (終日の既定が 1 つ) も読む。
    expect(
      readCalendarNotificationSettings({ allDay: { minutes: 900 } })
        .allDayReminders,
    ).toEqual([{ minutes: 900, enabled: true }]);
    // 分の一覧 (行の前の形) があれば allDay より先に使う。重なりを除き、範囲に丸め、小さい順に
    // 並べ、すべて有効な行にする。
    expect(
      readCalendarNotificationSettings({
        allDay: { minutes: 900 },
        allDayMinutes: [900, -540, 900, -5000, 1.5, "x"],
        timedMinutes: [60, -10, 10],
      }),
    ).toMatchObject({
      allDayReminders: [
        { minutes: -1439, enabled: true },
        { minutes: -540, enabled: true },
        { minutes: 900, enabled: true },
      ],
      timedReminders: [
        { minutes: 0, enabled: true },
        { minutes: 10, enabled: true },
        { minutes: 60, enabled: true },
      ],
    });
    expect(
      readCalendarNotificationSettings({ timedMinutes: [1, 2, 3, 4, 5, 6] })
        .timedReminders,
    ).toHaveLength(5);
  });

  it("既定の通知の行を読む (並びを保ち、無効の行も残す)", () => {
    expect(
      readCalendarNotificationSettings({
        allDayReminders: [
          { minutes: 900, enabled: false },
          { minutes: -540, enabled: true },
          { minutes: -5000 },
          { minutes: 1.5, enabled: true },
          "x",
        ],
        timedReminders: [30, { minutes: 10, enabled: false }],
      }),
    ).toMatchObject({
      allDayReminders: [
        { minutes: 900, enabled: false },
        { minutes: -540, enabled: true },
        { minutes: -1439, enabled: true },
      ],
      timedReminders: [
        { minutes: 30, enabled: true },
        { minutes: 10, enabled: false },
      ],
    });
    expect(
      readCalendarNotificationSettings({
        timedReminders: [1, 2, 3, 4, 5, 6].map((minutes) => ({
          minutes,
          enabled: true,
        })),
      }).timedReminders,
    ).toHaveLength(5);
  });

  it("行と分の一覧が両方あれば、有効な行が同じなら行を使い、食い違えば分の一覧を使う", () => {
    const rows = [
      { minutes: 60, enabled: true },
      { minutes: 10, enabled: false },
      { minutes: 5, enabled: true },
    ];
    // 同じ (保存した形): 行のまま (無効の行と並びを残す)。
    expect(
      readCalendarNotificationSettings({
        timedReminders: rows,
        timedMinutes: [5, 60],
      }).timedReminders,
    ).toEqual(rows);
    // 食い違う (古い画面が分の一覧だけを変えた): 分の一覧を有効な行にし、無効の行を後ろに残す。
    expect(
      readCalendarNotificationSettings({
        timedReminders: rows,
        timedMinutes: [15],
      }).timedReminders,
    ).toEqual([
      { minutes: 15, enabled: true },
      { minutes: 10, enabled: false },
    ]);
    // 無効の行と同じ分を古い画面が選んだら、有効な行だけにする。
    expect(
      readCalendarNotificationSettings({
        timedReminders: rows,
        timedMinutes: [10],
      }).timedReminders,
    ).toEqual([{ minutes: 10, enabled: true }]);
  });

  it("有効な行の分は、重なりを除いて小さい順", () => {
    expect(
      enabledDefaultMinutes([
        { minutes: 60, enabled: true },
        { minutes: 10, enabled: false },
        { minutes: 5, enabled: true },
        { minutes: 60, enabled: true },
      ]),
    ).toEqual([5, 60]);
  });

  it("保存する形には、古い画面のための有効な分の一覧と allDay (いちばん早い通知) を添える", () => {
    const stored = storedCalendarNotificationSettings({
      ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
      allDayReminders: [
        { minutes: -540, enabled: true },
        { minutes: 2340, enabled: false },
        { minutes: 900, enabled: true },
      ],
      timedReminders: [{ minutes: 10, enabled: false }],
    });
    expect(stored).toMatchObject({
      allDayMinutes: [-540, 900],
      timedMinutes: [],
      allDay: { minutes: 900 },
    });
    // 保存した形を読み直すと、もとの行に戻る。
    expect(readCalendarNotificationSettings(stored)).toEqual({
      ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
      allDayReminders: [
        { minutes: -540, enabled: true },
        { minutes: 2340, enabled: false },
        { minutes: 900, enabled: true },
      ],
      timedReminders: [{ minutes: 10, enabled: false }],
    });
    expect(
      storedCalendarNotificationSettings({
        ...DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
        allDayReminders: [{ minutes: -540, enabled: false }],
      }).allDay,
    ).toBeNull();
  });

  it("預かり時間はリマインダーは終了まで (60 秒〜24 時間)、ほかは 24 時間", () => {
    const now = 1_000_000;
    expect(
      calendarPushTtlSeconds(
        { kind: "event-reminder", expiresAt: now + 3600_000 },
        now,
      ),
    ).toBe(3600);
    expect(
      calendarPushTtlSeconds({ kind: "event-reminder", expiresAt: now }, now),
    ).toBe(60);
    expect(
      calendarPushTtlSeconds(
        { kind: "event-reminder", expiresAt: now + 3 * 86400_000 },
        now,
      ),
    ).toBe(86400);
    expect(calendarPushTtlSeconds({ kind: "event-invite" }, now)).toBe(86400);
    // 期限が過ぎたリマインダーも下限の 60 秒 (送る側で捨てるが、念のため)。
    expect(
      calendarPushTtlSeconds(
        { kind: "event-reminder", expiresAt: now - 3600_000 },
        now,
      ),
    ).toBe(60);
    // 招待・変更は expiresAt があっても 24 時間。
    expect(
      calendarPushTtlSeconds(
        { kind: "event-cancel", expiresAt: now - 3600_000 },
        now,
      ),
    ).toBe(86400);
  });

  it("上限を超えた分のまとめは「予定の通知」で、tag は毎回同じ (L3)", () => {
    expect(noticeOverflowText(5)).toEqual({
      title: "予定の通知 5 件",
      body: "招待と予定の変更をまとめました",
    });
    expect(NOTICE_OVERFLOW_TAG).toBe("cal-inv-batch:all");
  });

  it("制御文字と改行を空白にする", () => {
    expect(cleanNotificationText("a\u0007\u2028b\r\nc", 10)).toBe("a b c");
    expect(cleanNotificationText(null, 10)).toBe("");
  });

  it("文字の向きを変える文字と幅の無い文字を除く (L10)", () => {
    expect(
      cleanNotificationText(
        "請求書\u202Efdp.exe\u202C \u2066a\u2069\u200Bb\uFEFF\u200E\u061C",
        50,
      ),
    ).toBe("請求書fdp.exe ab");
    expect(inviteText(snapshot({ title: "\u202E会議" }), tokyo).title).toBe(
      "招待: 会議",
    );
    // 除いたあとの長さで切る。
    expect(cleanNotificationText(`${"\u200B".repeat(10)}abc`, 3)).toBe("abc");
  });

  it("出欠のボタンの送り先を FCM の data に載せる", () => {
    expect(
      toCalendarFcmData({
        kind: "event-invite",
        title: "t",
        body: "b",
        tag: "cal-inv:e1",
        eventId: "e1",
        rsvp: { url: "https://x/v1/notification-actions/event", token: "k" },
      }),
    ).toEqual({
      kind: "event-invite",
      title: "t",
      body: "b",
      tag: "cal-inv:e1",
      eventId: "e1",
      channel: "calendar-invites",
      rsvpUrl: "https://x/v1/notification-actions/event",
      rsvpToken: "k",
    });
  });
});
