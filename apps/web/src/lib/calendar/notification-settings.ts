import {
  type CalendarNotificationSettings,
  type CalendarNotificationSettingsBody,
  DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
  type DefaultReminder,
  enabledDefaultMinutes,
} from "@orbit/core/calendar-notifications";
import {
  ALL_DAY_DEFAULT_CHOICES,
  allDayReminderMinutes,
  allDayReminderTime,
  clampReminderMinutes,
  REMINDER_MAX_MINUTES,
  reminderEnabled,
  TIMED_DEFAULT_CHOICES,
} from "@orbit/core/reminders";
import { useSyncExternalStore } from "react";
import {
  type Calendar,
  calendarNotifySupported,
  type DefaultCalendarReminder,
  getCalendarNotificationSettings,
  type Reminder,
  saveCalendarNotificationSettings,
  updateCalendar,
} from "@/lib/calendar/api";
import { formatTime } from "@/lib/calendar/dates";
import { CALENDAR_NOTIFICATIONS_STORAGE_KEY } from "@/lib/calendar/notifications/bridge";
import { setCalendarNotificationsEnabled } from "@/lib/notifications";

/**
 * 予定の通知の画面側の決まり (段取り 9 の D2)。
 * - 終日の予定の通知の値 (minutes) と「何日前の何時何分」の変換と表示
 * - すべての端末で共通の設定 (サーバー) の保持
 * - 端末ごとのオン・オフ (localStorage の calendar.notifications)
 */

// ---------------------------------------------------------------------------
// 終日の予定の通知 (minutes ⇄ 日数 + 時刻)
// ---------------------------------------------------------------------------

/** 終日の予定の通知を足したときの値 (当日 9:00)。 */
export const ALL_DAY_REMINDER_NEW = -540;

/**
 * 終日の予定の通知の値 (開始日の 0:00 の何分前。負は当日) を、範囲 (-1439〜28 日前) に
 * 丸めてから「何日前の何時何分」に直す (変換は @orbit/core/reminders)。
 */
export function allDayReminderParts(minutes: number): AllDayReminderTime {
  return allDayReminderTime(clampReminderMinutes(minutes, true) ?? 0);
}

/** 「何日前の何時何分」から値を作る。範囲の外は丸める。 */
export function allDayReminderValue(time: AllDayReminderTime): number {
  return clampReminderMinutes(allDayReminderMinutes(time), true) ?? 0;
}

export type AllDayReminderTime = ReturnType<typeof allDayReminderTime>;

/** 「当日」「前日」「2 日前」「1 週間前」。 */
export function allDayDaysLabel(days: number): string {
  if (days === 0) return "当日";
  if (days === 1) return "前日";
  if (days % 7 === 0) return `${days / 7} 週間前`;
  return `${days} 日前`;
}

/** 終日の予定の通知の時刻 (「当日 9:00」「前日 17:00」)。 */
export function allDayReminderText(minutes: number): string {
  const { daysBefore, hour, minute } = allDayReminderParts(minutes);
  return `${allDayDaysLabel(daysBefore)} ${formatTime({ hour, minute })}`;
}

/** 複合表記の単位 (大きい順)。 */
const COMPOUND_UNITS: readonly {
  unit: ReminderUnit;
  minutes: number;
  text: string;
}[] = [
  { unit: "week", minutes: 10080, text: "週間" },
  { unit: "day", minutes: 1440, text: "日" },
  { unit: "hour", minutes: 60, text: "時間" },
  { unit: "minute", minutes: 1, text: "分" },
];

/**
 * 時刻のある予定の通知の分を、大きい単位から順に分ける (90 → 1 時間 + 30 分、1500 → 1 日 + 1 時間)。
 * 0 の単位は含めない。0 分は空。
 */
export function timedReminderComponents(
  minutes: number,
): { unit: ReminderUnit; amount: number }[] {
  let rest = Math.max(0, Math.round(minutes));
  const result: { unit: ReminderUnit; amount: number }[] = [];
  for (const item of COMPOUND_UNITS) {
    const amount = Math.floor(rest / item.minutes);
    if (amount > 0) result.push({ unit: item.unit, amount });
    rest -= amount * item.minutes;
  }
  return result;
}

/** 時刻のある予定の通知の時刻 (「予定の時刻」「10 分前」「1 時間前」「1 時間 30 分前」「1 週間前」)。 */
export function reminderTimeText(minutes: number): string {
  if (minutes === 0) return "予定の時刻";
  const text = timedReminderComponents(minutes)
    .map(({ unit, amount }) => {
      const label = COMPOUND_UNITS.find((item) => item.unit === unit)?.text;
      return `${amount} ${label}`;
    })
    .join(" ");
  return `${text}前`;
}

/** 時刻のある予定の通知の単位 (「N 分前」「N 時間前」「N 日前」「N 週前」)。 */
export type ReminderUnit = "minute" | "hour" | "day" | "week";

/** 単位の長さ (分) と表示。 */
export const REMINDER_UNITS: readonly {
  value: ReminderUnit;
  minutes: number;
  label: string;
}[] = [
  { value: "minute", minutes: 1, label: "分" },
  { value: "hour", minutes: 60, label: "時間" },
  { value: "day", minutes: 1440, label: "日" },
  { value: "week", minutes: 10080, label: "週" },
];

const unitMinutes = (unit: ReminderUnit) =>
  REMINDER_UNITS.find((item) => item.value === unit)?.minutes ?? 1;

/**
 * 時刻のある予定の通知の分を「数 + 単位」に分ける。割り切れるいちばん大きい単位を使う
 * (90 → 90 分、120 → 2 時間、10080 → 1 週)。preferred を渡し、それで割り切れるならその単位
 * (入力中の単位を保つ)。0 は「0 分」(予定の開始時)。
 */
export function timedReminderParts(
  minutes: number,
  preferred?: ReminderUnit,
): { amount: number; unit: ReminderUnit } {
  const value = Math.max(0, Math.round(minutes));
  if (preferred && value % unitMinutes(preferred) === 0) {
    return { amount: value / unitMinutes(preferred), unit: preferred };
  }
  if (value === 0) return { amount: 0, unit: preferred ?? "minute" };
  for (const unit of [...REMINDER_UNITS].reverse()) {
    if (value % unit.minutes === 0) {
      return { amount: value / unit.minutes, unit: unit.value };
    }
  }
  return { amount: value, unit: "minute" };
}

/** 単位ごとの数の上限 (28 日前まで。40320 分、672 時間、28 日、4 週)。 */
export function timedReminderMaxAmount(unit: ReminderUnit): number {
  return Math.floor(REMINDER_MAX_MINUTES / unitMinutes(unit));
}

/** 「数 + 単位」から分を作る。範囲 (0〜28 日前) に丸める。 */
export function timedReminderValue(amount: number, unit: ReminderUnit): number {
  return clampReminderMinutes(amount * unitMinutes(unit), false) ?? 0;
}

/** 終日の予定の通知で「N 日前」に入れられる日数 (2〜28。0 は当日、1 は前日)。 */
export const ALL_DAY_MAX_DAYS = 28;

/**
 * 「通知を追加」で足す値。候補 (終日は ALL_DAY_DEFAULT_CHOICES、時刻ありは
 * TIMED_DEFAULT_CHOICES) のうち、まだ使っていない最初の値。すべて使っていれば最初の候補。
 */
export function nextReminderMinutes(
  used: readonly number[],
  allDay: boolean,
): number {
  const choices: readonly number[] = allDay
    ? ALL_DAY_DEFAULT_CHOICES
    : TIMED_DEFAULT_CHOICES;
  return (
    choices.find((minutes) => !used.includes(minutes)) ?? (choices[0] as number)
  );
}

/**
 * 既定の通知の分の一覧を「10 分前、1 時間前」のように並べる (小さい順)。空は「通知しない」。
 * allDay なら終日の予定の時刻 (「当日 9:00、前日 9:00」) で出す。
 */
export function defaultMinutesText(
  minutesList: readonly number[],
  allDay: boolean,
): string {
  if (minutesList.length === 0) return "通知しない";
  return [...new Set(minutesList)]
    .sort((a, b) => a - b)
    .map((minutes) =>
      allDay ? allDayReminderText(minutes) : reminderTimeText(minutes),
    )
    .join("、");
}

/** 終日の予定の通知の表示 (「当日 9:00 に通知」)。 */
export function allDayReminderLabel(reminder: Reminder): string {
  const text = allDayReminderText(reminder.minutes);
  return reminder.method === "email" ? `${text}にメール` : `${text}に通知`;
}

/** input type=time の値 (「09:00」) と時刻の変換。 */
export function timeInputValue(time: { hour: number; minute: number }): string {
  return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

export function parseTimeInput(
  value: string,
): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

// ---------------------------------------------------------------------------
// すべての端末で共通の設定 (サーバー)
// ---------------------------------------------------------------------------

export type CalendarNotificationSettingsState =
  /** まだ取得していない、または取得中。 */
  | { status: "loading"; value: null }
  /** 取得できた。 */
  | { status: "ready"; value: CalendarNotificationSettingsBody }
  /** サーバーが予定の通知に対応していない (古いサーバー)。 */
  | { status: "unsupported"; value: null }
  /** 取得できなかった (オフラインなど)。 */
  | { status: "error"; value: null };

const LOADING: CalendarNotificationSettingsState = {
  status: "loading",
  value: null,
};

let state: CalendarNotificationSettingsState = LOADING;
let loading: Promise<void> | null = null;
let saving = 0;
const listeners = new Set<() => void>();

function setState(next: CalendarNotificationSettingsState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 予定の通知の設定。変わると、使っている部品を描き直す。 */
export function useCalendarNotificationSettings(): CalendarNotificationSettingsState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => LOADING,
  );
}

/**
 * 設定が変わったら呼ぶ (予約の仕組み = notifications/index.ts が受けて組み直す)。
 * 戻り値の関数で解除する。
 */
export function onCalendarNotificationSettingsChange(
  listener: () => void,
): () => void {
  return subscribe(listener);
}

/** いまの設定 (部品の外から読むとき)。 */
export function currentCalendarNotificationSettings(): CalendarNotificationSettingsState {
  return state;
}

/**
 * サーバーから取得し直す。同時に呼ばれたら 1 回にまとめる。
 * force でなければ、取得済みのときは何もしない。
 */
export function refreshCalendarNotificationSettings(
  options: {
    force?: boolean;
    load?: () => Promise<CalendarNotificationSettingsBody | null>;
  } = {},
): Promise<void> {
  // 取得済み (古いサーバーと分かった場合を含む) なら、force でない限り取り直さない。
  if (
    !options.force &&
    (state.status === "ready" || state.status === "unsupported")
  ) {
    return Promise.resolve();
  }
  if (loading) return loading;
  const load = options.load ?? (() => getCalendarNotificationSettings());
  loading = load()
    .then((value) => {
      if (saving > 0) return;
      setState(
        value
          ? { status: "ready", value }
          : { status: "unsupported", value: null },
      );
    })
    .catch(() => {
      if (state.status !== "ready") setState({ status: "error", value: null });
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * 設定の一部を変える。画面にはすぐ反映し、保存できなければ元に戻す。保存できたかを返す。
 */
export async function changeCalendarNotificationSettings(
  patch: Partial<CalendarNotificationSettings> & { timeZone?: string | null },
  save: (
    body: CalendarNotificationSettingsBody,
  ) => Promise<void> = saveCalendarNotificationSettings,
): Promise<boolean> {
  if (state.status !== "ready") return false;
  const previous = state;
  const { timeZone, ...rest } = patch;
  const next: CalendarNotificationSettingsBody = {
    calendarNotifications: { ...previous.value.calendarNotifications, ...rest },
    timeZone: timeZone === undefined ? previous.value.timeZone : timeZone,
  };
  setState({ status: "ready", value: next });
  saving += 1;
  try {
    await save(next);
    return true;
  } catch {
    // 途中でほかの変更が入っていなければ元に戻す。
    if (state.status === "ready" && state.value === next) setState(previous);
    return false;
  } finally {
    saving -= 1;
  }
}

/**
 * 利用者ごとの既定の通知の行 (終日なら allDayReminders、時刻ありなら timedReminders)。
 * 取得前・古いサーバーでは標準の値。
 */
export function settingDefaultReminders(
  settings: CalendarNotificationSettingsState,
  allDay: boolean,
): DefaultReminder[] {
  const value =
    settings.status === "ready"
      ? settings.value.calendarNotifications
      : DEFAULT_CALENDAR_NOTIFICATION_SETTINGS;
  return allDay ? value.allDayReminders : value.timedReminders;
}

/** 利用者ごとの既定の通知のうち、有効な行の分 (小さい順)。 */
export function settingDefaultMinutes(
  settings: CalendarNotificationSettingsState,
  allDay: boolean,
): number[] {
  return enabledDefaultMinutes(settingDefaultReminders(settings, allDay));
}

/**
 * 既定の通知を使う予定の分 (表示用。計算は @orbit/core の defaultReminderMinutes と同じ)。
 * カレンダーの既定 (終日は defaultAllDayReminders、時刻ありは defaultReminders) があればそれ、
 * null なら利用者ごとの既定。どちらも有効な行だけ。
 */
export function calendarDefaultMinutes(
  calendar:
    | Pick<Calendar, "defaultReminders" | "defaultAllDayReminders">
    | undefined,
  allDay: boolean,
  settings: CalendarNotificationSettingsState,
): number[] {
  const own = allDay
    ? (calendar?.defaultAllDayReminders ?? null)
    : (calendar?.defaultReminders ?? null);
  if (own) {
    return [
      ...new Set(
        own
          .filter(
            (reminder) =>
              reminder.method === "display" && reminderEnabled(reminder),
          )
          .map((reminder) => reminder.minutes),
      ),
    ].sort((a, b) => a - b);
  }
  return settingDefaultMinutes(settings, allDay);
}

/** テスト用。 */
export function resetCalendarNotificationSettingsForTest(
  next: CalendarNotificationSettingsState = LOADING,
) {
  state = next;
  loading = null;
  saving = 0;
}

// ---------------------------------------------------------------------------
// カレンダーごとの通知
// ---------------------------------------------------------------------------

/** サーバーがカレンダーごとの通知に対応していないとき (応答に notify が無い)。 */
export class CalendarNotifyUnsupportedError extends Error {
  constructor() {
    super("calendar notify unsupported");
  }
}

/**
 * カレンダーの通知 (notify) か既定の通知 (defaultReminders) を保存し、保存後の
 * カレンダーを返す。古いサーバーは知らない項目を捨てるので、応答で確かめる。
 */
export async function saveCalendarNotify(
  calendar: Pick<Calendar, "id">,
  changes: {
    notify?: boolean;
    defaultReminders?: DefaultCalendarReminder[] | null;
    defaultAllDayReminders?: DefaultCalendarReminder[] | null;
  },
  update: typeof updateCalendar = updateCalendar,
): Promise<Calendar> {
  const saved = await update(calendar.id, changes);
  if (!calendarNotifySupported(saved)) {
    throw new CalendarNotifyUnsupportedError();
  }
  if (changes.notify !== undefined && saved.notify !== changes.notify) {
    throw new CalendarNotifyUnsupportedError();
  }
  // カレンダーごとの終日の既定を知らないサーバーは、応答に項目が無い。
  if (
    changes.defaultAllDayReminders !== undefined &&
    !("defaultAllDayReminders" in saved)
  ) {
    throw new CalendarNotifyUnsupportedError();
  }
  return saved;
}

/**
 * 保存したばかりの値を、同期で控えが追い付くまで画面に出すための重ね合わせ。
 * 控えの updatedAt が保存の応答と同じか新しくなったら、控えの値を使う。
 */
export function overlayCalendar(
  calendar: Calendar,
  saved: Calendar | undefined,
  pending: Partial<Calendar> | undefined,
): Calendar {
  const base =
    saved && saved.updatedAt > calendar.updatedAt
      ? { ...calendar, ...saved }
      : calendar;
  return pending ? { ...base, ...pending } : base;
}

// ---------------------------------------------------------------------------
// 端末ごとのオン・オフ (localStorage)
// ---------------------------------------------------------------------------

/** 保存した値から決める。未設定はメールの通知と同じ (設計 3.4、13 章の 14 推奨 A)。 */
export function deviceCalendarEnabledFrom(
  stored: string | null,
  mailEnabled: boolean,
): boolean {
  if (stored === "on") return true;
  if (stored === "off") return false;
  return mailEnabled;
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(CALENDAR_NOTIFICATIONS_STORAGE_KEY);
  } catch {
    return null;
  }
}

const deviceListeners = new Set<() => void>();

function subscribeDevice(listener: () => void) {
  deviceListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CALENDAR_NOTIFICATIONS_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    deviceListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** この端末に保存した値 ("on" / "off" / 未設定 null)。変わると描き直す。 */
export function useStoredDeviceCalendarNotifications(): string | null {
  return useSyncExternalStore(subscribeDevice, readStored, () => null);
}

/**
 * この端末の予定の通知を切り替える。保存と、送り先の登録 (calendar の旗) の組み直しは
 * lib/notifications.ts の setCalendarNotificationsEnabled が行い、予約 (ReminderAgent) は
 * onCalendarNotificationsChange で組み直される。ここでは画面の描き直しだけを足す。
 */
export function setDeviceCalendarNotifications(enabled: boolean) {
  void setCalendarNotificationsEnabled(enabled).finally(() => {
    for (const listener of deviceListeners) listener();
  });
  for (const listener of deviceListeners) listener();
}

/**
 * 新しい予定の「既定の通知を使う」で、既定の通知を予定ごとの通知として書き込むときの分。書き込まないときは null。
 * - Google・Outlook (時刻のある予定): カレンダーの既定はそれぞれのサービスの値なので、設定の
 *   「時刻のある予定の既定の通知」に行が 1 つでもあれば、それを書き込む (サービス側の通知も同じ時刻になる)。
 * - CalDAV (iCloud など): 予定に VALARM が無いと iPhone などほかの端末では鳴らないので、Orbit が使う既定
 *   (カレンダーの既定、無ければ設定の既定。終日も) を VALARM として書き込む (2026-12-02 あおいさん依頼)。
 */
export function newEventDefaultMinutes(
  calendar:
    | Pick<Calendar, "source" | "defaultReminders" | "defaultAllDayReminders">
    | undefined,
  allDay: boolean,
  settings: CalendarNotificationSettingsState,
): number[] | null {
  if (settings.status !== "ready") return null;
  if (calendar?.source === "caldav") {
    const minutes = calendarDefaultMinutes(calendar, allDay, settings);
    return minutes.length > 0 ? minutes : null;
  }
  if (allDay) return null;
  if (calendar?.source !== "google" && calendar?.source !== "microsoft") {
    return null;
  }
  const rows = settingDefaultReminders(settings, false);
  if (rows.length === 0) return null;
  return settingDefaultMinutes(settings, false);
}

/**
 * Outlook (Microsoft) の予定に通知が複数あるときの添え書き。Outlook は予定ごとに通知を 1 つしか
 * 持てないので、いちばん早いものを登録し、2 回目以降はサーバーが Outlook の再通知で送る。
 */
export const OUTLOOK_SNOOZE_NOTE =
  "Outlook にはいちばん早い通知を登録し、2 回目以降は Outlook の再通知で知らせます。";
