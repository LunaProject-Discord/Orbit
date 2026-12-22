import {
  type CalendarPushMessage,
  isCalendarNotificationKind,
  RSVP_BUTTONS,
} from "@orbit/core/calendar-notifications";
import {
  ApiError,
  deletePushSubscription,
  getMessage,
  getPushPublicKey,
  type MailboxSummary,
  type MailNotification,
  type NotificationAction,
  savePushSubscription,
  setPushRegistrationFlags,
} from "@/lib/api";
import { isEventActionUrl } from "@/lib/calendar/notifications/action-url";
import {
  CALENDAR_NOTIFICATIONS_STORAGE_KEY,
  type CalendarNotificationData,
  DESKTOP_REMINDER_COMMANDS,
  type DesktopCalendarNotification,
} from "@/lib/calendar/notifications/bridge";
import { openCalendarEvent, toCalendarEventTarget } from "@/lib/calendar/route";
import {
  dismissDesktopNotifications,
  invokeDesktop,
  isDesktopApp,
  listenDesktop,
  MESSAGE_REQUESTED_EVENT,
  NOTIFICATION_ACTION_EVENT,
  notifyNewMail,
  OPEN_MESSAGE_EVENT,
  setDesktopUnreadCount,
  TAKE_PENDING_OPEN_MESSAGE_COMMAND,
} from "@/lib/desktop/app";
import { isNativeApp } from "@/lib/native/app";
import {
  currentNotificationActions,
  isNotificationAction,
  NOTIFICATION_ACTIONS,
} from "@/lib/notification-actions";
import { setPageUnread } from "@/lib/page-title";
import { type MailPlace, mailPlaceOf } from "@/lib/route";
import { apiUrl, serviceWorkerScriptUrl } from "@/lib/server-url";
import { deviceId } from "@/lib/sync-status";

/**
 * 新着メールの通知。
 * - push: サーバーからの Web Push をサービスワーカーが受けて通知する (画面を閉じていても届く)。
 * - page: Web Push が使えないとき。画面を開いている間だけ、SSE で届いた新着を通知する。
 * 有効にするかどうかは端末 (ブラウザー) ごとに選び、localStorage に覚えておく。
 *
 * デスクトップ版 (Tauri) は page と同じ仕組みで、SSE で届いた新着を OS の通知で出す。
 * ウィンドウを閉じても通知領域に残って動き続けるので、アプリを終了するまで届く。
 * メールソフトとして入れたものなので、切らない限り最初から有効にする。
 */
export type NotificationStatus =
  /** このブラウザーでは通知を出せない。 */
  | "unsupported"
  | "off"
  /** ブラウザーの設定で通知が拒否されている。 */
  | "blocked"
  | "page"
  | "push";

const SETTING_KEY = "mail.notifications";
/** メッセージの ID (UUID) の形。通知や URL から受け取った値を確かめる。 */
export const MESSAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 受信トレイの未読数の合計 (全アカウント分)。 */
export function inboxUnreadCount(
  mailboxes: Pick<MailboxSummary, "specialUse" | "unreadCount">[],
): number {
  return mailboxes.reduce(
    (sum, mailbox) =>
      mailbox.specialUse === "inbox" ? sum + mailbox.unreadCount : sum,
    0,
  );
}

/** VAPID の公開鍵 (base64url) を、購読に渡す形にする。 */
export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const left = new Uint8Array(a);
  return (
    left.length === b.length && left.every((byte, index) => byte === b[index])
  );
}

/** 保存した値から、通知が有効かどうかを決める。未設定のときはデスクトップ版だけ有効。 */
export function enabledFrom(stored: string | null, desktop: boolean): boolean {
  return desktop ? stored !== "off" : stored === "on";
}

function isEnabled(): boolean {
  try {
    return enabledFrom(
      window.localStorage.getItem(SETTING_KEY),
      isDesktopApp(),
    );
  } catch {
    return isDesktopApp();
  }
}

function setEnabled(enabled: boolean) {
  try {
    if (enabled) window.localStorage.setItem(SETTING_KEY, "on");
    else if (isDesktopApp()) window.localStorage.setItem(SETTING_KEY, "off");
    else window.localStorage.removeItem(SETTING_KEY);
  } catch {
    // 保存できなければ、このページを開いている間だけ有効になる。
  }
}

// ---------------------------------------------------------------------------
// 予定の通知の、端末ごとのオン・オフ (段取り 9、設計 3.4)
// ---------------------------------------------------------------------------

/**
 * 保存した値から、予定の通知が有効かどうかを決める。予定の通知は新着メールの通知と同じ送り先
 * (Web Push・OS の通知の許可) を使うので、メールの通知が有効な端末でだけ有効にできる。
 * 未設定はメールの通知と同じ (設計 13 章の 14、推奨 A)。
 */
export function calendarEnabledFrom(
  stored: string | null,
  mailEnabled: boolean,
): boolean {
  return mailEnabled && stored !== "off";
}

/** この端末で予定の通知を出すか。 */
export function calendarNotificationsEnabled(): boolean {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(CALENDAR_NOTIFICATIONS_STORAGE_KEY);
  } catch {
    // 読めなければ未設定として扱う。
  }
  return calendarEnabledFrom(stored, isEnabled());
}

const calendarSettingListeners = new Set<() => void>();

/** 予定の通知のオン・オフが変わったら呼ぶ。戻り値の関数で解除する。 */
export function onCalendarNotificationsChange(listener: () => void) {
  calendarSettingListeners.add(listener);
  return () => {
    calendarSettingListeners.delete(listener);
  };
}

function emitCalendarSetting() {
  for (const listener of calendarSettingListeners) listener();
}

/**
 * この端末の予定の通知を切り替える (設定画面から呼ぶ)。サーバーの送り先の旗 (calendar) も
 * 登録し直す。メールの通知が無効な端末では、オンにしても届かない (calendarEnabledFrom)。
 */
export async function setCalendarNotificationsEnabled(
  enabled: boolean,
): Promise<NotificationStatus> {
  try {
    window.localStorage.setItem(
      CALENDAR_NOTIFICATIONS_STORAGE_KEY,
      enabled ? "on" : "off",
    );
  } catch {
    // 保存できなければ、このページを開いている間だけ切り替わる。
  }
  const status = isEnabled() ? await syncNotifications() : "off";
  emitCalendarSetting();
  return status;
}

/**
 * 予定の通知をこの端末のほかのアプリが受け持つ (Android で Calendar アプリが入っていて、
 * Mail アプリの reminderCapabilities が none を返した)。送り先の calendar を下ろす。
 */
let calendarHandledElsewhere = false;

export function setCalendarHandledElsewhere(value: boolean): void {
  if (calendarHandledElsewhere === value) return;
  calendarHandledElsewhere = value;
  if (isEnabled()) void syncNotifications();
}

// 送り先を登録するとき (Web Push・Android) に、mail / calendar の旗と端末の ID を付ける。
// 送り先はメールの通知が有効なときだけ登録するので、mail は常に true。
setPushRegistrationFlags(() => ({
  mail: true,
  calendar: calendarNotificationsEnabled() && !calendarHandledElsewhere,
  installId: deviceId(),
}));

// ---------------------------------------------------------------------------
// 通知の状態 (push / page など) を、ほかの仕組み (予定のリマインダーの Agent) へ知らせる
// ---------------------------------------------------------------------------

let lastStatus: NotificationStatus | null = null;
const statusListeners = new Set<(status: NotificationStatus) => void>();

/** 最後に整えた通知の状態。まだ整えていなければ null。 */
export function currentNotificationStatus(): NotificationStatus | null {
  return lastStatus;
}

/** 通知の状態が変わったら呼ぶ。戻り値の関数で解除する。 */
export function onNotificationStatusChange(
  listener: (status: NotificationStatus) => void,
) {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function publishStatus(status: NotificationStatus): NotificationStatus {
  if (status !== lastStatus) {
    lastStatus = status;
    for (const listener of statusListeners) listener(status);
  }
  return status;
}

function supported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

async function registerWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(serviceWorkerScriptUrl());
  } catch {
    return null;
  }
}

async function existingRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration("/")) ?? null;
  } catch {
    return null;
  }
}

/**
 * Web Push の送り先を用意してサーバーへ登録する。使えなければ false
 * (サーバーに鍵が無い、ブラウザーが対応していない、プッシュサービスに届かないなど)。
 */
async function subscribePush(
  registration: ServiceWorkerRegistration | null,
): Promise<boolean> {
  if (!registration || !("PushManager" in window)) return false;
  try {
    const publicKey = await getPushPublicKey();
    if (!publicKey) return false;
    const key = decodeBase64Url(publicKey);
    let subscription = await registration.pushManager.getSubscription();
    // サーバーの鍵が変わっていたら、古い送り先では届かないので作り直す。
    if (
      subscription &&
      !sameBytes(subscription.options.applicationServerKey, key)
    ) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    const { endpoint, keys } = subscription.toJSON();
    if (!endpoint || !keys?.p256dh || !keys.auth) return false;
    await savePushSubscription({
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 保存した設定とブラウザーの許可に合わせて、通知の状態を整える。
 * 画面を開いたときに呼ぶ (ログインし直したあとの送り先の登録もここで行う)。
 */
export async function syncNotifications(): Promise<NotificationStatus> {
  return publishStatus(await syncNotificationsNow());
}

async function syncNotificationsNow(): Promise<NotificationStatus> {
  if (isNativeApp()) {
    const { syncNativePush } = await import("@/lib/native/push");
    return syncNativePush(isEnabled());
  }
  // デスクトップ版は OS の許可を尋ねる必要がない (拒否は OS の設定側で行う)。
  if (isDesktopApp()) return isEnabled() ? "page" : "off";
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (!isEnabled() || Notification.permission !== "granted") return "off";
  const registration = await registerWorker();
  return (await subscribePush(registration)) ? "push" : "page";
}

/** 通知を有効にする。ブラウザーが許可を尋ねるので、ボタンを押した操作の中で呼ぶ。 */
export async function enableNotifications(): Promise<NotificationStatus> {
  const status = publishStatus(await enableNotificationsNow());
  emitCalendarSetting();
  return status;
}

async function enableNotificationsNow(): Promise<NotificationStatus> {
  if (isNativeApp()) {
    const { enableNativePush } = await import("@/lib/native/push");
    const status = await enableNativePush();
    if (status === "push") setEnabled(true);
    return status;
  }
  if (isDesktopApp()) {
    setEnabled(true);
    return "page";
  }
  if (!supported()) return "unsupported";
  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }
  if (permission === "denied") return "blocked";
  if (permission !== "granted") return "off";
  setEnabled(true);
  return syncNotifications();
}

/**
 * このブラウザーへの Web Push を止める。toServer が true なら、サーバーの送り先も消す
 * (セッションが切れたあとは消せないが、次に送ろうとした時点でサーバー側が消す)。
 */
export async function releasePush(toServer: boolean): Promise<void> {
  if (isNativeApp()) {
    const { releaseNativePush } = await import("@/lib/native/push");
    return releaseNativePush(toServer);
  }
  // デスクトップ版はサーバーに送り先を登録していない。
  if (isDesktopApp()) return;
  try {
    const registration = await existingRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;
    if (toServer) {
      await deletePushSubscription(subscription.endpoint).catch(() => {});
    }
    await subscription.unsubscribe();
  } catch {
    // 止められなくても、画面の操作は続けられる。
  }
}

export async function disableNotifications(): Promise<NotificationStatus> {
  const status = publishStatus(await disableNotificationsNow());
  emitCalendarSetting();
  return status;
}

async function disableNotificationsNow(): Promise<NotificationStatus> {
  setEnabled(false);
  await releasePush(true);
  if (isNativeApp()) {
    const { nativePushOffStatus } = await import("@/lib/native/push");
    return nativePushOffStatus();
  }
  if (isDesktopApp()) return "off";
  if (!supported()) return "unsupported";
  return Notification.permission === "denied" ? "blocked" : "off";
}

/**
 * 画面を開いている間の通知 (Web Push が使えないとき)。
 * サービスワーカーがあればそちらから出す (スマートフォンのブラウザーではページから
 * 直接は出せない)。押したときの処理は、どちらの場合も onOpen に届く。
 */
export async function showPageNotification(
  notification: MailNotification,
  onOpen: (messageId: string | null) => void,
): Promise<void> {
  // 件名の下に、本文の冒頭を出す。
  const body = notification.preview
    ? `${notification.body}\n${notification.preview}`
    : notification.body;
  if (isDesktopApp()) {
    if (notification.messageId)
      rememberDesktopNotification(notification.messageId);
    // 押されたときは、アプリ側からのイベントが onNotificationOpen に届く。
    // ボタンと返信欄 (Windows のみ) の操作は onNotificationAction に届く。
    await notifyNewMail({
      title: notification.title,
      body,
      messageId: notification.messageId,
      ...(notification.messageId
        ? { buttons: desktopNotificationButtons(), reply: true }
        : {}),
    });
    return;
  }
  if (!supported() || Notification.permission !== "granted") return;
  const options = {
    body,
    tag: notification.tag,
    icon: "/icons/icon-192.png",
    data: { messageId: notification.messageId },
  };
  try {
    const registration = await existingRegistration();
    if (registration?.active) {
      await registration.showNotification(notification.title, options);
      return;
    }
    const shown = new Notification(notification.title, options);
    shown.onclick = () => {
      window.focus();
      shown.close();
      onOpen(notification.messageId);
    };
  } catch {
    // 通知を出せなくても、一覧には新着が表示される。
  }
}

/** デスクトップ版の通知に付けるボタン。利用者が設定で選んだもの (Web Push の通知と同じ)。 */
export function desktopNotificationButtons(): { id: string; title: string }[] {
  return currentNotificationActions().map((id) => ({
    id,
    title: NOTIFICATION_ACTIONS.find((action) => action.id === id)?.label ?? id,
  }));
}

/** 通知のボタン、または返信欄からの操作。 */
export type NotificationActionRequest =
  | { messageId: string; action: "reply"; text: string }
  | { messageId: string; action: NotificationAction };

/** アプリ側から届いた値を確かめる。形が違えば null。 */
export function parseNotificationAction(
  payload: unknown,
): NotificationActionRequest | null {
  if (!payload || typeof payload !== "object") return null;
  const { messageId, action, text } = payload as Record<string, unknown>;
  if (typeof messageId !== "string" || !MESSAGE_ID.test(messageId)) {
    return null;
  }
  if (action === "reply") {
    return typeof text === "string" && text.trim() !== ""
      ? { messageId, action, text }
      : null;
  }
  return isNotificationAction(action) ? { messageId, action } : null;
}

/**
 * 通知のボタンが押された、または返信欄から送られたときに受け取る (デスクトップ版の Windows)。
 * 戻り値の関数で解除する。
 */
export function onNotificationAction(
  listener: (request: NotificationActionRequest) => void,
): () => void {
  if (!isDesktopApp()) return () => {};
  return listenDesktop<unknown>(NOTIFICATION_ACTION_EVENT, (payload) => {
    const request = parseNotificationAction(payload);
    if (request) listener(request);
  });
}

/**
 * 通知が押されたときに、開くメールを受け取る (サービスワーカーからの知らせ)。
 * place は後ろに出す一覧の場所で、Android のウィジェットからはそこで選んだフォルダ、
 * 通知からはすべての受信トレイ。戻り値の関数で解除する。
 */
export function onNotificationOpen(
  listener: (messageId: string | null, place: MailPlace) => void,
): () => void {
  const check = (messageId: string | null, path?: unknown) =>
    listener(
      messageId && MESSAGE_ID.test(messageId) ? messageId : null,
      mailPlaceOf(path),
    );
  if (isNativeApp()) {
    let cancelled = false;
    let remove: (() => void) | null = null;
    void import("@/lib/native/push").then(({ onNativePushOpen }) => {
      const stop = onNativePushOpen(check);
      if (cancelled) stop();
      else remove = stop;
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }
  if (isDesktopApp()) {
    const removeOpen = listenDesktop<{ messageId?: unknown }>(
      OPEN_MESSAGE_EVENT,
      ({ messageId }) =>
        check(typeof messageId === "string" ? messageId : null),
    );
    // ウィジェットから起動した直後の分も拾うため、イベントは合図として受け、中身は受け取りに行く。
    let active = true;
    const take = async () => {
      const id = await invokeDesktop<unknown>(
        TAKE_PENDING_OPEN_MESSAGE_COMMAND,
      );
      if (active && typeof id === "string") check(id);
    };
    const removeRequest = listenDesktop<unknown>(
      MESSAGE_REQUESTED_EVENT,
      () => void take(),
    );
    void take();
    return () => {
      active = false;
      removeOpen();
      removeRequest();
    };
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return () => {};
  }
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; messageId?: unknown } | null;
    if (data?.type !== "open-message") return;
    const { messageId } = data;
    check(typeof messageId === "string" ? messageId : null);
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () =>
    navigator.serviceWorker.removeEventListener("message", onMessage);
}

/** デスクトップ版で通知を出したメールと、出した時刻 (古い順)。既読にしたら通知を消すために覚えておく。 */
const desktopNotified = new Map<string, number>();
/** 覚えておく通知の上限。超えた分は古いものから忘れる。 */
const MAX_NOTIFIED = 200;
/** 覚えておく期間。Windows の通知センターに通知が残るのは既定で 3 日まで。 */
const NOTIFIED_TTL_MS = 3 * 24 * 60 * 60 * 1000;

function rememberDesktopNotification(messageId: string) {
  desktopNotified.delete(messageId);
  desktopNotified.set(messageId, Date.now());
  for (const id of desktopNotified.keys()) {
    if (desktopNotified.size <= MAX_NOTIFIED) break;
    desktopNotified.delete(id);
  }
}

/** 出ている (出した) 新着メールの通知の、メッセージの ID。 */
export async function notifiedMessageIds(): Promise<string[]> {
  if (isNativeApp()) {
    const { nativeNotifiedMessageIds } = await import("@/lib/native/push");
    return nativeNotifiedMessageIds();
  }
  if (isDesktopApp()) {
    const since = Date.now() - NOTIFIED_TTL_MS;
    for (const [id, at] of desktopNotified) {
      if (at < since) desktopNotified.delete(id);
    }
    return [...desktopNotified.keys()];
  }
  if (!supported()) return [];
  try {
    const registration = await existingRegistration();
    if (!registration) return [];
    const shown = await registration.getNotifications();
    return shown.flatMap((item) => {
      const messageId: unknown = (item.data as { messageId?: unknown } | null)
        ?.messageId;
      return typeof messageId === "string" ? [messageId] : [];
    });
  } catch {
    return [];
  }
}

/**
 * 既読にした (または移動・削除した) メールの通知を消す。
 * 出ていない通知を指定しても何も起きない。
 */
export async function dismissNotifications(
  messageIds: string[],
): Promise<void> {
  if (messageIds.length === 0) return;
  if (isNativeApp()) {
    const { dismissNativeNotifications } = await import("@/lib/native/push");
    return dismissNativeNotifications(messageIds);
  }
  if (isDesktopApp()) {
    const targets = messageIds.filter((id) => desktopNotified.has(id));
    if (targets.length === 0) return;
    for (const id of targets) desktopNotified.delete(id);
    await dismissDesktopNotifications(targets).catch(() => null);
    return;
  }
  if (!supported()) return;
  try {
    const registration = await existingRegistration();
    if (!registration) return;
    const ids = new Set(messageIds);
    for (const item of await registration.getNotifications()) {
      const messageId: unknown = (item.data as { messageId?: unknown } | null)
        ?.messageId;
      if (typeof messageId === "string" && ids.has(messageId)) item.close();
    }
  } catch {
    // 通知を消せなくても、メールの操作には影響しない。
  }
}

/** 一度に確かめる通知の数 (新しいものから)。 */
const MAX_CHECKS = 10;

/**
 * 通知を出したメールが、ほかの端末などで既読になっていないか (消されていないか) を
 * サーバーに確かめ、そうなっていれば通知を消す。変更の知らせが届いたときに呼ぶ。
 */
export async function dismissReadNotifications(): Promise<void> {
  const ids = (await notifiedMessageIds()).slice(-MAX_CHECKS);
  const done = await Promise.all(
    ids.map(async (id) => {
      try {
        return (await getMessage(id)).seen ? id : null;
      } catch (error) {
        return error instanceof ApiError && error.status === 404 ? id : null;
      }
    }),
  );
  await dismissNotifications(done.filter((id): id is string => id !== null));
}

/** SSE の mail イベントの中身を取り出す。形式が違えば空。 */
export function parseMailEvent(data: string): MailNotification[] {
  try {
    const parsed = JSON.parse(data) as { notifications?: unknown };
    if (!Array.isArray(parsed.notifications)) return [];
    return parsed.notifications.filter(
      (item): item is MailNotification =>
        !!item &&
        typeof item === "object" &&
        typeof (item as MailNotification).title === "string" &&
        typeof (item as MailNotification).body === "string" &&
        typeof (item as MailNotification).tag === "string",
    );
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// 予定の通知 (段取り 9): SSE の calendar イベント (招待・変更・取り消し)
// ---------------------------------------------------------------------------

/** SSE の calendar イベントの中身を取り出す。形式が違うものは捨てる。 */
export function parseCalendarEvent(data: string): CalendarPushMessage[] {
  try {
    const parsed = JSON.parse(data) as { notifications?: unknown };
    if (!Array.isArray(parsed.notifications)) return [];
    return parsed.notifications.filter((item): item is CalendarPushMessage => {
      if (!item || typeof item !== "object") return false;
      const message = item as Record<string, unknown>;
      return (
        isCalendarNotificationKind(message.kind) &&
        typeof message.title === "string" &&
        typeof message.body === "string" &&
        typeof message.tag === "string" &&
        (message.eventId === null || typeof message.eventId === "string")
      );
    });
  } catch {
    return [];
  }
}

/** 出欠のボタンの送り先と合言葉。自分の API の受け口でなければ null (ボタンを付けない。M4)。 */
function calendarRsvpAction(
  message: CalendarPushMessage,
  apiBase: string,
): { url: string; token: string } | null {
  const rsvp = message.rsvp;
  if (message.kind !== "event-invite" || !rsvp) return null;
  if (typeof rsvp.token !== "string" || !isEventActionUrl(rsvp.url, apiBase)) {
    return null;
  }
  return { url: rsvp.url, token: rsvp.token };
}

/** Web の通知の data (サービスワーカーの notificationclick が読む形)。 */
export function calendarNotificationData(
  message: CalendarPushMessage,
  apiBase: string = apiUrl(),
): CalendarNotificationData {
  const action = calendarRsvpAction(message, apiBase);
  return {
    kind: message.kind,
    eventId: message.eventId,
    recurrenceId: message.recurrenceId ?? null,
    ...(action ? { action } : {}),
  };
}

/** 出欠のボタン。並べられる数が 3 つ未満なら、参加と不参加の 2 つ。 */
export function rsvpActions(max: number): { action: string; title: string }[] {
  const buttons =
    max >= RSVP_BUTTONS.length
      ? RSVP_BUTTONS
      : RSVP_BUTTONS.filter((button) => button.id !== "tentative");
  return buttons
    .slice(0, Math.max(0, max))
    .map((button) => ({ action: button.id, title: button.title }));
}

/** Desktop の notify_calendar に渡す形。rsvp はボタンを付けるか (Windows だけが使う)。 */
export function toDesktopCalendarNotification(
  message: CalendarPushMessage,
  rsvp: boolean,
): DesktopCalendarNotification {
  return {
    kind: message.kind,
    title: message.title,
    body: message.body,
    tag: message.tag,
    eventId: message.eventId,
    recurrenceId: message.recurrenceId ?? null,
    expiresAt: message.expiresAt ?? null,
    rsvp,
  };
}

/**
 * 予定の通知を出す (Web Push が使えないブラウザーと、Desktop)。
 * canRespond は、通知から出欠を返してよい予定か (Desktop のボタンを付けるか)。
 */
export async function showCalendarNotification(
  message: CalendarPushMessage,
  canRespond: (eventId: string) => boolean | Promise<boolean> = () => false,
): Promise<void> {
  if (isDesktopApp()) {
    const rsvp =
      message.kind === "event-invite" &&
      message.eventId !== null &&
      (await Promise.resolve(canRespond(message.eventId)).catch(() => false));
    await invokeDesktop(DESKTOP_REMINDER_COMMANDS.notify, {
      notification: toDesktopCalendarNotification(message, rsvp),
    });
    return;
  }
  if (!supported() || Notification.permission !== "granted") return;
  const maxActions = (Notification as { maxActions?: unknown }).maxActions;
  const max = typeof maxActions === "number" ? maxActions : 2;
  const data = calendarNotificationData(message);
  const options: NotificationOptions & {
    actions?: { action: string; title: string }[];
  } = {
    body: message.body,
    tag: message.tag,
    icon: "/icons/icon-192.png",
    data,
  };
  try {
    const registration = await existingRegistration();
    if (registration?.active) {
      // ボタンはサービスワーカーの通知だけが持てる (押されたら sw.js が返事を送る)。
      await registration.showNotification(message.title, {
        ...options,
        ...(data.action ? { actions: rsvpActions(max) } : {}),
      });
      return;
    }
    // new Notification は actions を受け付けない (渡すと例外になり、何も出ない)。
    const shown = new Notification(message.title, options);
    shown.onclick = () => {
      window.focus();
      shown.close();
      openCalendarEvent(
        toCalendarEventTarget(message.eventId, message.recurrenceId),
      );
    };
  } catch {
    // 通知を出せなくても、カレンダーには反映される。
  }
}

/**
 * タブの題名とアプリのアイコンに、受信トレイの未読数を出す。
 * 題名の組み立ては lib/page-title.ts (メールの画面のときだけ先頭に数を付ける)。
 */
export function showUnreadCount(count: number) {
  setPageUnread(count);
  if (isDesktopApp()) {
    setDesktopUnreadCount(count);
    return;
  }
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  // ホーム画面やタスクバーに置いたアプリのアイコンにも数を出す (対応している環境のみ)。
  const result = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.();
  result?.catch(() => {});
}
