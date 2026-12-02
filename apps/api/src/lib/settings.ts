import {
  ALL_DAY_MIN_MINUTES,
  holidayRegion,
  MAX_DEFAULT_NOTIFICATIONS,
  MAX_HOLIDAY_REGIONS,
  MAX_NOTIFICATION_ACTIONS,
  NOTIFICATION_ACTIONS,
  REMINDER_MAX_MINUTES,
} from "@orbit/core";
import type { DateFormatSettings, SwipeSettings } from "@orbit/db";
import { z } from "zod";

/** 一覧の行をスワイプしたときに選べる操作。 */
export const SWIPE_ACTIONS = [
  "none",
  "toggle_read",
  "star",
  "archive",
  "delete",
  "junk",
  "move",
] as const;

const swipeAction = z.enum(SWIPE_ACTIONS);

/** 左へスワイプしたときと、右へスワイプしたときの操作。 */
export const swipeSettings = z.object({
  left: swipeAction,
  right: swipeAction,
});

/** 何も保存していない利用者の設定。左で削除、右で既読 / 未読の切り替え。 */
export const DEFAULT_SWIPE: SwipeSettings = {
  left: "delete",
  right: "toggle_read",
};

/**
 * 保存してあった設定を読む。形の合わない値 (後から無くなった操作など) は、
 * その向きだけ標準の値にする。
 */
export function readSwipe(saved: unknown): SwipeSettings {
  const record =
    typeof saved === "object" && saved !== null
      ? (saved as Record<string, unknown>)
      : {};
  const left = swipeAction.safeParse(record.left);
  const right = swipeAction.safeParse(record.right);
  return {
    left: left.success ? left.data : DEFAULT_SWIPE.left,
    right: right.success ? right.data : DEFAULT_SWIPE.right,
  };
}

/**
 * 新着メールの通知に付けるボタン。出す順に並べる (重複は不可)。
 * 空の配列は、ボタンを付けない。
 */
export const notificationActionSettings = z.object({
  actions: z
    .array(z.enum(NOTIFICATION_ACTIONS))
    .max(MAX_NOTIFICATION_ACTIONS)
    .refine((actions) => new Set(actions).size === actions.length),
});

/** 日時の書式に使える文字数の上限。 */
export const DATE_FORMAT_MAX_LENGTH = 64;

const dateFormatString = z
  .string()
  .max(DATE_FORMAT_MAX_LENGTH)
  .refine((value) => value.trim().length > 0);

/** 日付と時刻の形式。書式の中身 (記号の意味) は画面側で解釈する。 */
export const dateFormatSettings = z.object({
  listDate: z.enum(["auto", "datetime"]),
  shortDateFormat: dateFormatString,
  monthDayFormat: dateFormatString,
  longDateFormat: dateFormatString,
  shortTimeFormat: dateFormatString,
  longTimeFormat: dateFormatString,
  /** 一昨日〜明後日を「今日」「昨日」「明日」などの言葉で出す。古い端末は送らないので、既定は有効。 */
  relativeDays: z.boolean().default(true),
});

/** 保存してあった日時の形式を読む。保存していない (または形が合わない) なら null。 */
export function readDateFormat(saved: unknown): DateFormatSettings | null {
  const result = dateFormatSettings.safeParse(saved);
  return result.success ? result.data : null;
}

/** 差出人のアイコンの設定 (どの端末でも共通の部分)。 */
export const senderIconSettings = z.object({
  /** Gravatar で探す。 */
  gravatar: z.boolean(),
});

/** カレンダーを開いたときの表示。last は前回の表示 (前回の表示そのものは端末ごと)。 */
export const calendarStartViewSettings = z.object({
  wide: z.enum(["last", "day", "week", "month", "year", "agenda"]),
  narrow: z.enum(["last", "day", "3day", "month", "year", "agenda"]),
});

/** メールを書くときの既定の形式。 */
export const composeFormatSettings = z.object({
  format: z.enum(["html", "text"]),
});

const allDayMinutes = z
  .number()
  .int()
  .min(ALL_DAY_MIN_MINUTES)
  .max(REMINDER_MAX_MINUTES);

const timedMinutes = z.number().int().min(0).max(REMINDER_MAX_MINUTES);

/**
 * 予定の通知の設定 (段取り 9、設計 6.2)。項目ごとに省略でき、省いた項目は今の値を残す。
 * allDayReminders は終日の予定の既定の通知の行 (minutes は開始日の 0:00 の何分前か。負は当日)、
 * timedReminders は時刻のある予定の既定の通知の行 (開始の何分前か)。enabled が false の行は
 * 残すが鳴らさない。空はオフ。
 * allDayMinutes・timedMinutes は行の前の版の画面が送る形 (有効な分だけ)。行と食い違えば、
 * 古い画面が変えたものとしてこちらを使う (@orbit/core の readCalendarNotificationSettings)。
 * allDay はさらに古い画面が送る形 (終日の既定 1 つ。null はオフ)。allDayMinutes が無いときだけ使う。
 */
export const calendarNotificationSettingsPatch = z
  .object({
    invites: z.boolean(),
    changes: z.boolean(),
    replies: z.boolean(),
    allDayReminders: z
      .array(z.object({ minutes: allDayMinutes, enabled: z.boolean() }))
      .max(MAX_DEFAULT_NOTIFICATIONS),
    timedReminders: z
      .array(z.object({ minutes: timedMinutes, enabled: z.boolean() }))
      .max(MAX_DEFAULT_NOTIFICATIONS),
    allDayMinutes: z.array(allDayMinutes).max(MAX_DEFAULT_NOTIFICATIONS),
    timedMinutes: z.array(timedMinutes).max(MAX_DEFAULT_NOTIFICATIONS),
    allDay: z.object({ minutes: allDayMinutes }).nullable(),
    detail: z.enum(["full", "private"]),
  })
  .partial();

/** IANA のタイムゾーン名か。 */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * PUT /settings/calendar-notifications の本文 (CalendarNotificationSettingsBody)。
 * どちらの項目も省略でき、省いた項目は今の値を残す。timeZone の null は未設定に戻す。
 */
export const calendarNotificationSettingsBody = z.object({
  calendarNotifications: calendarNotificationSettingsPatch.optional(),
  timeZone: z
    .string()
    .min(1)
    .max(100)
    .refine(isTimeZone, { message: "invalid_time_zone" })
    .nullable()
    .optional(),
});

/**
 * 祝日のカレンダーの設定 (PUT /settings/calendar-holidays)。regions は国や地域の ID
 * (@orbit/core の HOLIDAY_REGIONS) を選んだ順に。空なら祝日を出さない。
 */
export const calendarHolidaySettings = z.object({
  regions: z
    .array(z.string().refine((id) => holidayRegion(id) !== undefined))
    .max(MAX_HOLIDAY_REGIONS)
    .refine((ids) => new Set(ids).size === ids.length),
  language: z.enum(["ja", "en", "local"]),
  /** 行事も出すか。古い画面は送らないので、そのときは今の値を残す。 */
  observances: z.boolean().optional(),
});
