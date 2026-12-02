import { Temporal } from "temporal-polyfill";
import {
  type DateFormats,
  type DateParts,
  DEFAULT_DATE_FORMATS,
  formatDateParts,
  formatDayWithWeekday,
  relativeDayWord,
} from "./date-format.js";
import type { InviteErrorCode, RsvpStatus } from "./event-invite.js";
import { clampReminderMinutes, type PlannedReminder } from "./reminders.js";

/**
 * 予定の通知 (段取り 9) で端末へ送る内容の型と文言。worker (Web Push・FCM)、API (SSE)、
 * 端末 (予約する通知の文言) が同じものを使う。
 * ブラウザーでも読むので、Node 専用の import を入れない (合言葉は event-notification-actions.ts)。
 * 設計は calendar-dev/notifications-design.md の 2 章、4.3、6.2、7 章、9 章。
 */

// ---------------------------------------------------------------------------
// 送る内容
// ---------------------------------------------------------------------------

export const CALENDAR_NOTIFICATION_KINDS = [
  "event-reminder",
  "event-invite",
  "event-update",
  "event-cancel",
  "event-invites-batch",
] as const;

export type CalendarNotificationKind =
  (typeof CALENDAR_NOTIFICATION_KINDS)[number];

export function isCalendarNotificationKind(
  value: unknown,
): value is CalendarNotificationKind {
  return (
    typeof value === "string" &&
    (CALENDAR_NOTIFICATION_KINDS as readonly string[]).includes(value)
  );
}

/**
 * 端末に出す予定の通知 1 件。メールの PushMessage は変えず、受け取る側は kind の有無で見分ける。
 */
export type CalendarPushMessage = {
  kind: CalendarNotificationKind;
  title: string;
  body: string;
  /** 同じ値の通知は置き換わる (端末の予約と push が両方来ても 1 つにする)。 */
  tag: string;
  /** 押したときに開く予定。まとめた通知では null (カレンダーを開く)。 */
  eventId: string | null;
  recurrenceId?: string | null;
  /** 通知を消してよい時刻 (予定の終了、epoch ms)。 */
  expiresAt?: number;
  /**
   * 鳴らす時刻 (epoch ms。リマインダーだけ)。端末が「同じ通知か」を比べるのに使う
   * (延期で開始だけが動き終了が同じでも、別の通知と分かるように)。古い端末は無視する。
   */
  fireAt?: number;
  calendarId?: string;
  /** 出欠のボタン (招待だけ)。Desktop の SSE には付けない。 */
  rsvp?: { url: string; token: string };
};

/** SSE (API の EventsHub → 開いている画面) で送る予定の通知のイベント。 */
export type CalendarHubEvent = {
  type: "calendar";
  notifications: CalendarPushMessage[];
};

/** Android の通知の分類 (FCM の data.channel と、アプリが作る NotificationChannel の ID)。 */
export const CALENDAR_CHANNEL_REMINDERS = "calendar-reminders";
export const CALENDAR_CHANNEL_INVITES = "calendar-invites";
export type CalendarNotificationChannel =
  | typeof CALENDAR_CHANNEL_REMINDERS
  | typeof CALENDAR_CHANNEL_INVITES;

/** Android の通知の分類の名前と説明 (strings.xml と同じ文言)。 */
export const CALENDAR_CHANNEL_LABELS: Record<
  CalendarNotificationChannel,
  { name: string; description: string }
> = {
  [CALENDAR_CHANNEL_REMINDERS]: {
    name: "予定のリマインダー",
    description: "予定の前に知らせます",
  },
  [CALENDAR_CHANNEL_INVITES]: {
    name: "招待と予定の変更",
    description: "招待が届いたとき、招待された予定が変わったときに知らせます",
  },
};

/** Windows のトーストの Group (予定の通知はすべてこれ)。 */
export const CALENDAR_TOAST_GROUP = "calendar";

export function calendarNotificationChannel(
  kind: CalendarNotificationKind,
): CalendarNotificationChannel {
  return kind === "event-reminder"
    ? CALENDAR_CHANNEL_REMINDERS
    : CALENDAR_CHANNEL_INVITES;
}

// ---------------------------------------------------------------------------
// tag (リマインダーの tag は reminders.ts の reminderTag)
// ---------------------------------------------------------------------------

export const inviteTag = (eventId: string) => `cal-inv:${eventId}`;
/** 変更・取り消しの tag。招待の通知を置き換えない別の値 (取り消しは招待の通知も消す)。 */
export const updateTag = (eventId: string) => `cal-upd:${eventId}`;
/** まとめた招待の tag。届くたびに別の通知として出す。 */
export const inviteBatchTag = (calendarId: string, firstEventId: string) =>
  `cal-inv-batch:${calendarId}:${firstEventId}`;
/**
 * 1 分の上限 (MAX_NOTICES_PER_MINUTE) を超えた分をまとめた通知の tag。毎回同じ値にして、
 * まとめの通知が溜まらず置き換わるようにする。
 */
export const NOTICE_OVERFLOW_TAG = "cal-inv-batch:all";

/** 予定の通知の tag か (cal- で始まる)。メールの tag (mail:、mail-batch:) と見分ける。 */
export function isCalendarTag(tag: string): boolean {
  return tag.startsWith("cal-");
}

// ---------------------------------------------------------------------------
// 数値の決まり
// ---------------------------------------------------------------------------

/** 1 回の取り込みの招待のうち、1 件ずつ通知する数の上限。超えたら 1 件にまとめる。 */
export const MAX_SINGLE_INVITE_NOTIFICATIONS = 3;
/** 利用者ごとの、1 分に出す招待・変更の通知の上限。超えたらまとめの 1 件にする。 */
export const MAX_NOTICES_PER_MINUTE = 30;
/** event_notices の行を、予定の終了から残す日数。 */
export const EVENT_NOTICE_RETENTION_DAYS = 7;
/** 招待・変更の push の預かり時間 (秒)。 */
export const CALENDAR_NOTICE_TTL_SECONDS = 24 * 60 * 60;
/** リマインダーの push の預かり時間の下限と上限 (秒)。 */
export const REMINDER_TTL_MIN_SECONDS = 60;
export const REMINDER_TTL_MAX_SECONDS = 24 * 60 * 60;
/** 題名と場所、主催者の名前の長さの上限 (文字)。 */
export const MAX_EVENT_TITLE = 150;
export const MAX_EVENT_LOCATION = 80;
export const MAX_EVENT_PERSON = 80;

/**
 * push の預かり時間 (秒)。リマインダーは予定の終了まで (60 秒〜24 時間)。
 * 電源を入れ直した端末に昨日のリマインダーが出ないようにする。招待・変更は 24 時間。
 */
export function calendarPushTtlSeconds(
  message: Pick<CalendarPushMessage, "kind" | "expiresAt">,
  now: number,
): number {
  if (message.kind !== "event-reminder" || message.expiresAt === undefined) {
    return CALENDAR_NOTICE_TTL_SECONDS;
  }
  const seconds = Math.floor((message.expiresAt - now) / 1000);
  return Math.min(
    Math.max(seconds, REMINDER_TTL_MIN_SECONDS),
    REMINDER_TTL_MAX_SECONDS,
  );
}

/**
 * FCM の data (文字列だけ)。Android の OrbitMessagingService は data.kind が event- で始まれば
 * CalendarNotifications へ回す。項目が無いものは空文字にせず省く (eventId だけは空文字)。
 */
export function toCalendarFcmData(
  message: CalendarPushMessage,
): Record<string, string> {
  return {
    kind: message.kind,
    title: message.title,
    body: message.body,
    tag: message.tag,
    eventId: message.eventId ?? "",
    ...(message.recurrenceId ? { recurrenceId: message.recurrenceId } : {}),
    ...(message.expiresAt !== undefined
      ? { expiresAt: String(message.expiresAt) }
      : {}),
    ...(message.fireAt !== undefined ? { fireAt: String(message.fireAt) } : {}),
    ...(message.calendarId ? { calendarId: message.calendarId } : {}),
    channel: calendarNotificationChannel(message.kind),
    ...(message.rsvp
      ? { rsvpUrl: message.rsvp.url, rsvpToken: message.rsvp.token }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// 通知からの出欠 (合言葉の計算は Node 専用の event-notification-actions.ts)
// ---------------------------------------------------------------------------

/** 通知からの出欠を受け付ける API のパス (/v1 より後ろ。ログイン無し)。 */
export const NOTIFICATION_EVENT_ACTION_PATH = "/notification-actions/event";

/** 通知に付ける出欠のボタン (Android・Windows は 3 つ。Chrome は先頭と末尾の 2 つ)。 */
export const RSVP_BUTTONS: readonly { id: RsvpStatus; title: string }[] = [
  { id: "accepted", title: "参加" },
  { id: "tentative", title: "未定" },
  { id: "declined", title: "不参加" },
];

/** POST /v1/notification-actions/event の本文。 */
export type EventNotificationActionRequest = {
  eventId: string;
  status: RsvpStatus;
  token: string;
  /** 押した時刻 (ISO 8601)。オフラインで溜めて後から送るとき。 */
  respondedAt?: string;
  /** 同じ要求の再送を 1 回として扱うための鍵。 */
  idempotencyKey?: string;
};

/**
 * POST /v1/notification-actions/event の失敗。404 = 予定が無い (済んだ扱い)、
 * 403 = 合言葉が違う・期限切れ、409 = 下の code。
 */
export type EventNotificationActionError = {
  error: string;
  code?: InviteErrorCode;
};

// ---------------------------------------------------------------------------
// 端末の登録と予約の報告 (API の本文)
// ---------------------------------------------------------------------------

/** devices.app。Android の Calendar アプリ (段取り 10) は calendar で登録する。 */
export const DEVICE_APPS = ["mail", "calendar"] as const;
export type DeviceApp = (typeof DEVICE_APPS)[number];

/** POST /v1/push/subscriptions に足す項目 (省略時 mail = true、calendar = false)。 */
export type PushSubscriptionFlags = { mail?: boolean; calendar?: boolean };

/** POST /v1/push/devices に足す項目 (省略時 app = mail、mail = true、calendar = false)。 */
export type DeviceRegistrationFlags = PushSubscriptionFlags & {
  app?: DeviceApp;
  /** 端末の ID (Web の deviceId())。 */
  installId?: string;
};

/** 端末が予約の範囲を報告する API のパス (/v1 より後ろ)。 */
export const PUSH_DEVICE_REMINDERS_PATH = "/push/devices/reminders";

/** POST /v1/push/devices/reminders の本文。 */
export type ReminderCoverReport = {
  token: string;
  /** ここまでの時刻 (epoch ms) の通知は端末が予約済み。サーバーは今 + 8 日に丸める。 */
  coverUntil: number;
  /** 予約を計算したときの端末の同期位置 (calMeta.cursor = changes.seq、10 進の文字列)。 */
  coverSeq: string;
  /** 正確なアラームで予約できている。false ならサーバーは push も送る。 */
  exact: boolean;
};

// ---------------------------------------------------------------------------
// 利用者ごとの設定 (user_settings.calendar_notifications)
// ---------------------------------------------------------------------------

export type CalendarNotificationDetail = "full" | "private";

/**
 * 既定の通知の 1 行 (利用者ごとの既定)。minutes は時刻のある予定なら開始の何分前、終日の予定なら
 * 開始日の 0:00 の何分前 (負は当日)。enabled が false の行は残すが鳴らさない。
 */
export type DefaultReminder = { minutes: number; enabled: boolean };

export type CalendarNotificationSettings = {
  /** 新しい招待。 */
  invites: boolean;
  /** 招待された予定の変更と取り消し。 */
  changes: boolean;
  /** 自分が主催した予定への返事の到着 (9 では未使用。設計 13 章の 5)。 */
  replies: boolean;
  /**
   * 終日の予定の既定の通知 (行。並びは利用者が足した順)。空は通知しない。
   * カレンダーごとの既定 (calendars.defaultAllDayReminders) が無いカレンダーに使う。
   */
  allDayReminders: DefaultReminder[];
  /**
   * 時刻のある予定の既定の通知 (行)。空は通知しない。
   * カレンダーが自分の既定 (calendars.defaultReminders) を持たないときに使う
   * (Google・Microsoft のように相手側が既定を持つカレンダーには使わない)。
   */
  timedReminders: DefaultReminder[];
  /** 通知に予定の内容を出すか。private はサーバーの push の題名・本文を伏せる。 */
  detail: CalendarNotificationDetail;
};

/** 既定の通知の数の上限 (終日・時刻ありそれぞれ。Google の既定の通知と同じ 5 件)。 */
export const MAX_DEFAULT_NOTIFICATIONS = 5;

export const DEFAULT_CALENDAR_NOTIFICATION_SETTINGS: CalendarNotificationSettings =
  {
    invites: true,
    changes: true,
    replies: false,
    allDayReminders: [{ minutes: -540, enabled: true }],
    timedReminders: [],
    detail: "full",
  };

/**
 * 保存する形 (user_settings.calendar_notifications と GET /v1/settings の値)。今の形の行
 * (allDayReminders・timedReminders) に、古い画面のために有効な行の分 (allDayMinutes・
 * timedMinutes) と、さらに古い形の allDay (終日の既定 1 つ。空なら null) を添える。
 */
export type StoredCalendarNotificationSettings =
  CalendarNotificationSettings & {
    allDayMinutes: number[];
    timedMinutes: number[];
    allDay: { minutes: number } | null;
  };

/** PUT /v1/settings/calendar-notifications の本文と、GET /v1/settings に足す項目。 */
export type CalendarNotificationSettingsBody = {
  calendarNotifications: CalendarNotificationSettings;
  /** 利用者のタイムゾーン (IANA 名)。null は未設定 (最初に開いた端末が保存する)。 */
  timeZone: string | null;
};

/**
 * 既定の通知の分の一覧 (古い形の number[]) を読む。整数だけを範囲に丸め、重なりを除いて
 * 小さい順に並べ、上限の数までにする。配列でなければ null。
 */
export function readDefaultMinutes(
  value: unknown,
  allDay: boolean,
): number[] | null {
  if (!Array.isArray(value)) return null;
  const result = new Set<number>();
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item)) continue;
    const minutes = clampReminderMinutes(item, allDay);
    if (minutes !== null) result.add(minutes);
  }
  return [...result].sort((a, b) => a - b).slice(0, MAX_DEFAULT_NOTIFICATIONS);
}

/**
 * 既定の通知の行を読む。{ minutes, enabled } の行と、古い形の数 (有効な行とみなす) の
 * どちらも読む。分は範囲に丸め、並びは保ち (同じ分の行も残す。鳴らすのは 1 回)、
 * 上限の数までにする。配列でなければ null。
 */
export function readDefaultReminders(
  value: unknown,
  allDay: boolean,
): DefaultReminder[] | null {
  if (!Array.isArray(value)) return null;
  const result: DefaultReminder[] = [];
  for (const item of value) {
    let minutes: unknown = item;
    let enabled = true;
    if (typeof item === "object" && item !== null) {
      minutes = (item as { minutes?: unknown }).minutes;
      enabled = (item as { enabled?: unknown }).enabled !== false;
    }
    if (typeof minutes !== "number" || !Number.isInteger(minutes)) continue;
    const clamped = clampReminderMinutes(minutes, allDay);
    if (clamped === null) continue;
    result.push({ minutes: clamped, enabled });
  }
  return result.slice(0, MAX_DEFAULT_NOTIFICATIONS);
}

/** 既定の通知の行のうち、有効な行の分 (重なりを除き、小さい順)。計算と古い形に使う。 */
export function enabledDefaultMinutes(
  reminders: readonly DefaultReminder[],
): number[] {
  return [
    ...new Set(
      reminders
        .filter((reminder) => reminder.enabled)
        .map((reminder) => reminder.minutes),
    ),
  ].sort((a, b) => a - b);
}

const sameMinutes = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * 行 (今の形) と分の一覧 (古い形) から、既定の通知の行を決める。
 * - 行だけ、または行の有効な分が分の一覧と同じ: 行を使う。
 * - 分の一覧だけ: すべて有効な行にする。
 * - 両方あって食い違う: 古い画面が分の一覧を変えたので、分の一覧を有効な行にし、
 *   無効の行のうち分の一覧に無いものを後ろに残す。
 * どちらも無ければ null。
 */
function readDefaultRows(
  rowsValue: unknown,
  minutesValue: unknown,
  allDay: boolean,
): DefaultReminder[] | null {
  const rows = readDefaultReminders(rowsValue, allDay);
  const minutes = readDefaultMinutes(minutesValue, allDay);
  if (minutes === null) return rows;
  if (rows !== null && sameMinutes(enabledDefaultMinutes(rows), minutes)) {
    return rows;
  }
  const kept = (rows ?? []).filter(
    (row) => !row.enabled && !minutes.includes(row.minutes),
  );
  return [
    ...minutes.map((value) => ({ minutes: value, enabled: true })),
    ...kept,
  ].slice(0, MAX_DEFAULT_NOTIFICATIONS);
}

/**
 * 保存してあった設定を読む。形の合わない項目は標準の値にする。
 * 既定の通知は、今の形 (allDayReminders・timedReminders の行) と古い形 (allDayMinutes・
 * timedMinutes の number[]) を readDefaultRows で合わせて読む。終日の既定は、どちらも無ければ
 * さらに古い形 (allDay: { minutes } | null。null はオフ) から読む。
 */
export function readCalendarNotificationSettings(
  saved: unknown,
): CalendarNotificationSettings {
  const record =
    typeof saved === "object" && saved !== null
      ? (saved as Record<string, unknown>)
      : {};
  const defaults = DEFAULT_CALENDAR_NOTIFICATION_SETTINGS;
  const flag = (key: "invites" | "changes" | "replies") =>
    typeof record[key] === "boolean" ? (record[key] as boolean) : defaults[key];
  let allDayReminders = readDefaultRows(
    record.allDayReminders,
    record.allDayMinutes,
    true,
  );
  if (allDayReminders === null) {
    allDayReminders = defaults.allDayReminders.map((row) => ({ ...row }));
    if (record.allDay === null) {
      allDayReminders = [];
    } else if (typeof record.allDay === "object" && record.allDay !== null) {
      const minutes = (record.allDay as { minutes?: unknown }).minutes;
      if (typeof minutes === "number" && Number.isInteger(minutes)) {
        allDayReminders = readDefaultReminders([minutes], true) ?? [];
      }
    }
  }
  return {
    invites: flag("invites"),
    changes: flag("changes"),
    replies: flag("replies"),
    allDayReminders,
    timedReminders:
      readDefaultRows(record.timedReminders, record.timedMinutes, false) ??
      defaults.timedReminders.map((row) => ({ ...row })),
    detail:
      record.detail === "private" || record.detail === "full"
        ? record.detail
        : defaults.detail,
  };
}

/**
 * 保存する形 (user_settings.calendar_notifications)。古い画面 (行を知らない版と、終日の既定を
 * 1 つだけ持つ版) も読めるよう、有効な行の分 (allDayMinutes・timedMinutes) と、古い形の
 * allDay (有効な終日の通知のうちいちばん早く鳴る 1 つ。無ければ null) を添える。
 */
export function storedCalendarNotificationSettings(
  settings: CalendarNotificationSettings,
): StoredCalendarNotificationSettings {
  const allDayMinutes = enabledDefaultMinutes(settings.allDayReminders);
  const timedMinutes = enabledDefaultMinutes(settings.timedReminders);
  const first = allDayMinutes.at(-1);
  return {
    ...settings,
    allDayMinutes,
    timedMinutes,
    allDay: first === undefined ? null : { minutes: first },
  };
}

// ---------------------------------------------------------------------------
// 招待・変更・取り消しの「知らせた内容」(event_notices)
// ---------------------------------------------------------------------------

export type EventNoticeKind = "invite" | "update" | "cancel";

/** event_notices.snapshot。予定の行が消えても題名と日時を出せるようにする。 */
export type EventNoticeSnapshot = {
  title: string | null;
  location: string | null;
  /** 主催者の表示名 (無ければメールアドレス)。 */
  organizer: string | null;
  sequence: number;
  /** 繰り返しの規則。変わったら日時の変更として扱う。 */
  rrule?: string | null;
  /** 浮動時刻と終日の表示に使うタイムゾーン。 */
  timeZone: string | null;
  /** 記録したときの自分の出欠 (needs_action、accepted など)。古い行には無い。 */
  selfStatus?: string | null;
} & (
  | { allDay: false; startAt: string; endAt: string }
  | { allDay: true; startDate: string; endDate: string }
);

/** 前に知らせた内容から、日時と場所が変わったか (設計 2.3)。 */
export function eventNoticeChanges(
  previous: EventNoticeSnapshot,
  next: EventNoticeSnapshot,
): { when: boolean; location: boolean } {
  let when = previous.allDay !== next.allDay;
  if (!when) {
    when =
      previous.allDay && next.allDay
        ? previous.startDate !== next.startDate ||
          previous.endDate !== next.endDate
        : !previous.allDay &&
          !next.allDay &&
          (instantMs(previous.startAt) !== instantMs(next.startAt) ||
            instantMs(previous.endAt) !== instantMs(next.endAt));
  }
  if ((previous.rrule ?? null) !== (next.rrule ?? null)) when = true;
  const location =
    (previous.location ?? "").trim() !== (next.location ?? "").trim();
  return { when, location };
}

function instantMs(value: string): number {
  try {
    return Temporal.Instant.from(value).epochMilliseconds;
  } catch {
    return Number.NaN;
  }
}

// ---------------------------------------------------------------------------
// 文言 (設計 9 章)
// ---------------------------------------------------------------------------

/**
 * 制御文字を空白にし、文字の向きを変える文字と幅の無い文字を除き、空白を詰め、長さを切る
 * (招待は他人が送り込めるため。U+202E などで「招待: 」の後ろの見え方を崩させない)。
 */
export function cleanNotificationText(
  text: string | null | undefined,
  max: number,
): string {
  const clean = (text ?? "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を落とす
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    // 双方向の制御 (LRM・RLM・ALM、U+202A〜202E、U+2066〜2069) と、幅の無い文字 (U+200B〜200D、
    // U+2060〜2064、BOM)。
    .replace(
      /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...clean];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : clean;
}

const UNTITLED = "(タイトルなし)";
export type CalendarTextOptions = {
  /** 表示に使うタイムゾーン (利用者のタイムゾーン)。 */
  timeZone: string;
  /** 「今日」を決める時刻 (epoch ms)。 */
  now: number;
  /** 日付と時刻の書式 (利用者の設定「日付と時刻」)。省くと標準の書式。 */
  formats?: DateFormats;
  /** private は題名と本文を伏せる。 */
  detail?: CalendarNotificationDetail;
};

/** 文言に使う日時。PlannedReminder と EventNoticeSnapshot のどちらも渡せる。 */
export type CalendarTextTiming =
  | { allDay: false; startAt: string; endAt: string }
  | { allDay: true; startDate: string; endDate: string };

const plainDateParts = (date: Temporal.PlainDate): DateParts => ({
  year: date.year,
  month: date.month,
  day: date.day,
  weekday: date.dayOfWeek % 7,
});

/**
 * 日時の文言。今日・明日・明後日は言葉 (「今日 10:00〜11:00」「明日 (終日)」)、それ以外は
 * 曜日を添えた月日 (「12/3 (木) 10:00〜11:00」)。開始か終了が今年以外なら、日付はどちらも
 * 年付きの短い日付にする。書式は利用者の設定に従う。
 */
export function formatEventWhen(
  timing: CalendarTextTiming,
  options: CalendarTextOptions,
): string {
  const formats = options.formats ?? DEFAULT_DATE_FORMATS;
  const today = Temporal.Instant.fromEpochMilliseconds(options.now)
    .toZonedDateTimeISO(options.timeZone)
    .toPlainDate();
  const word = (date: Temporal.PlainDate) =>
    formats.relativeDays
      ? relativeDayWord(
          today.until(date, { largestUnit: "days" }).days,
          "future",
        )
      : null;
  const time = (value: Temporal.ZonedDateTime) =>
    formatDateParts(
      { hour: value.hour, minute: value.minute, second: value.second },
      formats.shortTimeFormat,
    );
  if (timing.allDay) {
    const start = Temporal.PlainDate.from(timing.startDate);
    const endExclusive = Temporal.PlainDate.from(timing.endDate);
    const last =
      Temporal.PlainDate.compare(endExclusive, start) > 0
        ? endExclusive.subtract({ days: 1 })
        : start;
    const withYear = start.year !== today.year || last.year !== today.year;
    const day = (date: Temporal.PlainDate) =>
      word(date) ??
      formatDayWithWeekday(plainDateParts(date), formats, withYear);
    if (Temporal.PlainDate.compare(last, start) > 0) {
      return `${day(start)}〜${day(last)}`;
    }
    return `${day(start)} (終日)`;
  }
  const start = Temporal.Instant.from(timing.startAt).toZonedDateTimeISO(
    options.timeZone,
  );
  const end = Temporal.Instant.from(timing.endAt).toZonedDateTimeISO(
    options.timeZone,
  );
  const startDate = start.toPlainDate();
  const endDate = end.toPlainDate();
  const withYear = startDate.year !== today.year || endDate.year !== today.year;
  const day = (date: Temporal.PlainDate) =>
    word(date) ?? formatDayWithWeekday(plainDateParts(date), formats, withYear);
  const startText = `${day(startDate)} ${time(start)}`;
  if (Temporal.ZonedDateTime.compare(end, start) <= 0) return startText;
  const endText = endDate.equals(startDate)
    ? time(end)
    : `${day(endDate)} ${time(end)}`;
  return `${startText}〜${endText}`;
}

/** 開始の文言 (「今日 10:00」「12/3 (木) 10:00」。終日は formatEventWhen と同じ)。 */
function formatEventStart(
  timing: CalendarTextTiming,
  options: CalendarTextOptions,
): string {
  if (timing.allDay) return formatEventWhen(timing, options);
  return formatEventWhen(
    { allDay: false, startAt: timing.startAt, endAt: timing.startAt },
    options,
  );
}

export type NotificationText = { title: string; body: string };

/** リマインダーの文言。題名は予定の題名、本文は日時と場所。 */
export function reminderText(
  planned: CalendarTextTiming,
  event: { summary: string | null; location: string | null },
  options: CalendarTextOptions,
): NotificationText {
  if (options.detail === "private") {
    return {
      title: "予定のリマインダー",
      body: planned.allDay
        ? formatEventWhen(planned, options)
        : `${formatEventStart(planned, options)} から`,
    };
  }
  const location = cleanNotificationText(event.location, MAX_EVENT_LOCATION);
  return {
    title: cleanNotificationText(event.summary, MAX_EVENT_TITLE) || UNTITLED,
    body: `${formatEventWhen(planned, options)}${location ? ` · ${location}` : ""}`,
  };
}

/** リマインダーの通知 (サーバーの push と、端末の予約の両方で使う)。 */
export function toReminderMessage(
  planned: PlannedReminder,
  event: { summary: string | null; location: string | null },
  options: CalendarTextOptions,
): CalendarPushMessage {
  return {
    kind: "event-reminder",
    ...reminderText(planned, event, options),
    tag: planned.tag,
    eventId: planned.eventId,
    recurrenceId: planned.recurrenceId,
    expiresAt: planned.expiresAt,
    fireAt: planned.fireAt,
    calendarId: planned.calendarId,
  };
}

/** 招待の文言。「招待: 定例会議」「山田 太郎 さんから · 明日 10:00〜11:00」。 */
export function inviteText(
  snapshot: EventNoticeSnapshot,
  options: CalendarTextOptions,
  /** 文言に出す日時 (繰り返す予定の次の回)。省くと snapshot の日時。 */
  timing: CalendarTextTiming = snapshot,
): NotificationText {
  if (options.detail === "private") return { title: "新しい招待", body: "" };
  const title =
    cleanNotificationText(snapshot.title, MAX_EVENT_TITLE) || UNTITLED;
  const organizer = cleanNotificationText(snapshot.organizer, MAX_EVENT_PERSON);
  const when = formatEventWhen(timing, options);
  return {
    title: `招待: ${title}`,
    body: organizer ? `${organizer} さんから · ${when}` : when,
  };
}

/** まとめた招待の文言。「新しい招待 4 件」「山田 太郎、佐藤 花子 ほか」。 */
export function inviteBatchText(
  organizers: readonly (string | null)[],
  count: number,
  options: Pick<CalendarTextOptions, "detail">,
): NotificationText {
  const title = `新しい招待 ${count} 件`;
  if (options.detail === "private") return { title, body: "" };
  const names = [
    ...new Set(
      organizers
        .map((name) => cleanNotificationText(name, MAX_EVENT_PERSON))
        .filter(Boolean),
    ),
  ];
  const shown = names.slice(0, 3);
  const more = names.length > shown.length || count > organizers.length;
  return {
    title,
    body: shown.length > 0 ? `${shown.join("、")}${more ? " ほか" : ""}` : "",
  };
}

/** 変更の文言。日時だけ・場所だけ・両方で本文を変える。timing は inviteText と同じ。 */
export function updateText(
  previous: EventNoticeSnapshot,
  next: EventNoticeSnapshot,
  options: CalendarTextOptions,
  timing: CalendarTextTiming = next,
): NotificationText {
  if (options.detail === "private") return { title: "予定の変更", body: "" };
  const title = `変更: ${cleanNotificationText(next.title, MAX_EVENT_TITLE) || UNTITLED}`;
  const changes = eventNoticeChanges(previous, next);
  const when = formatEventWhen(timing, options);
  const location =
    cleanNotificationText(next.location, MAX_EVENT_LOCATION) || "(なし)";
  if (changes.when && changes.location) {
    return { title, body: `${when} · ${location} になりました` };
  }
  if (changes.location)
    return { title, body: `場所が ${location} になりました` };
  return { title, body: `日時が ${when} になりました` };
}

/** 取り消しの文言。timing は inviteText と同じ。 */
export function cancelText(
  snapshot: EventNoticeSnapshot,
  options: CalendarTextOptions,
  timing: CalendarTextTiming = snapshot,
): NotificationText {
  if (options.detail === "private") return { title: "予定の変更", body: "" };
  return {
    title: `取り消し: ${cleanNotificationText(snapshot.title, MAX_EVENT_TITLE) || UNTITLED}`,
    body: `${formatEventWhen(timing, options)} の予定は取り消されました`,
  };
}

/**
 * 1 分の上限を超えた分をまとめた通知の文言。招待だけでなく変更・取り消しも入るので
 * 「新しい招待」とは書かない。
 */
export function noticeOverflowText(count: number): NotificationText {
  return {
    title: `予定の通知 ${count} 件`,
    body: "招待と予定の変更をまとめました",
  };
}

/** 通知からの出欠が失敗したときの文言。 */
export function rsvpFailedText(title: string | null): NotificationText {
  return {
    title: "出欠を反映できませんでした",
    body: cleanNotificationText(title, MAX_EVENT_TITLE) || UNTITLED,
  };
}
