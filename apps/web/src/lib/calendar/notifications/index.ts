import {
  type CalendarNotificationSettings,
  DEFAULT_CALENDAR_NOTIFICATION_SETTINGS,
  enabledDefaultMinutes,
  rsvpFailedText,
} from "@orbit/core/calendar-notifications";
import type { RsvpStatus } from "@orbit/core/event-invite";
import { REMINDER_COVER_REPORT_MIN_INTERVAL_MS } from "@orbit/core/reminders";
import { reportReminderCover } from "@/lib/api";
import { localTimeZone } from "@/lib/calendar/dates";
import {
  changeCalendarNotificationSettings,
  currentCalendarNotificationSettings,
  onCalendarNotificationSettingsChange,
  refreshCalendarNotificationSettings,
} from "@/lib/calendar/notification-settings";
import {
  ReminderAgent,
  type ReminderAgentSettings,
  type ReminderCoverResult,
  type ReminderSource,
} from "@/lib/calendar/notifications/agent";
import type {
  CalendarActionPayload,
  ReminderBridge,
} from "@/lib/calendar/notifications/bridge";
import {
  getCalendarClient,
  OfflineCalendarClient,
  openCalendarOffline,
} from "@/lib/calendar/offline";
import {
  openCalendarDate,
  openCalendarEvent,
  openNewCalendarEvent,
  toCalendarEventTarget,
} from "@/lib/calendar/route";
import { canRespondTo } from "@/lib/calendar/rsvp";
import { currentDateStyle } from "@/lib/date-format-settings";
import { isDesktopApp } from "@/lib/desktop/app";
import { subscribeEvents } from "@/lib/events";
import { isNativeApp } from "@/lib/native/app";
import type { NativeCalendarMessage } from "@/lib/native/reminders";
import {
  calendarNotificationsEnabled,
  currentNotificationStatus,
  onCalendarNotificationsChange,
  onNotificationStatusChange,
  parseCalendarEvent,
  setCalendarHandledElsewhere,
  showCalendarNotification,
  syncNotifications,
} from "@/lib/notifications";
import { deviceId } from "@/lib/sync-status";

/**
 * 予定の通知の、端末側の仕組みの入口 (段取り 9、設計 3 章)。ログイン後の画面の土台
 * (auth-provider) から startCalendarNotifications を呼ぶ。メールの画面を開いていても動く。
 *
 * - リマインダー: 端末の橋を選び、ReminderAgent で予約する。
 *   Desktop は `@/lib/desktop/reminders`、Android は `@/lib/native/reminders`、
 *   Web は `./web-bridge` (Web Push が使えないとき = 状態が page のときだけ)。どれも動的 import。
 *   Desktop はメインウィンドウだけが予約する。
 * - 招待・変更・取り消し: SSE の calendar イベントを、Desktop と page の Web が通知で出す
 *   (Web Push・FCM が届く端末では、サービスワーカーと Android が出す)。
 * - 通知を押したとき: サービスワーカーの open-event、Desktop の desktop://open-event で予定を開く。
 *   Desktop の出欠のボタン (desktop://calendar-action) は、端末の控えから返事をする。
 * - ログアウト・利用者の切り替え・401 で clearCalendarReminders を呼び、予約を消す。
 * - 設定 (終日の既定・内容を出すか) は lib/calendar/notification-settings.ts の置き場を読み、
 *   設定画面で変わったらすぐに組み直す。古いサーバー (設定の項目が無い) では予約しない。
 */

/** アプリ専用の URL (予定の通知やウィジェット) で開いてほしい所へ移る。 */
function openCalendarMessage(message: NativeCalendarMessage): void {
  if (message.type === "open-event") {
    openCalendarEvent(
      toCalendarEventTarget(message.eventId, message.recurrenceId),
    );
  } else if (message.type === "new-event") {
    openNewCalendarEvent();
  } else if (message.type === "open-date") {
    openCalendarDate(message);
  } else {
    openCalendarEvent(null);
  }
}

type BridgeKind = "desktop" | "native" | "web";

/** 予約した利用者 (次に別の利用者が開いたとき、前の利用者の予約を必ず消すため)。 */
const OWNER_KEY = "calendar.reminders.owner";
/** Android の FCM の送り先 (lib/native/push.ts が保存する値)。予約の範囲の報告に使う。 */
const NATIVE_TOKEN_KEY = "mail.push-device-token";
/** 新しい招待の通知の前に、その予定を控えに入れるために待つ上限 (Desktop の出欠のボタン)。 */
export const INVITE_PULL_WAIT_MS = 2_500;
/** つながり直したときに送り先を登録し直す間隔の下限。 */
const RESYNC_MIN_INTERVAL_MS = 60_000;

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // 覚えられなくても、ログアウトのときには消す。
  }
}

function platformBridgeKind(): BridgeKind {
  if (isDesktopApp()) return "desktop";
  if (isNativeApp()) return "native";
  return "web";
}

async function existingRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    return (await navigator.serviceWorker.getRegistration("/")) ?? null;
  } catch {
    return null;
  }
}

/** 橋を作る (それぞれのファイルを、使う端末でだけ読み込む)。 */
async function createBridge(kind: BridgeKind): Promise<ReminderBridge> {
  if (kind === "desktop") {
    const { createDesktopReminderBridge } = await import(
      "@/lib/desktop/reminders"
    );
    return createDesktopReminderBridge();
  }
  if (kind === "native") {
    const { createNativeReminderBridge } = await import(
      "@/lib/native/reminders"
    );
    return createNativeReminderBridge();
  }
  const { createWebReminderBridge } = await import(
    "@/lib/calendar/notifications/web-bridge"
  );
  return createWebReminderBridge(await existingRegistration());
}

/** Desktop のメインウィンドウか (メールの通知と同じく、メインウィンドウだけが出す)。 */
async function isMainDesktopWindow(): Promise<boolean> {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().label === "main";
  } catch {
    return true;
  }
}

/** Agent が読む控え。OfflineCalendarClient を開いて返す。 */
async function openSource(userId: string): Promise<ReminderSource | null> {
  await openCalendarOffline(userId);
  const client = getCalendarClient();
  return client instanceof OfflineCalendarClient ? client : null;
}

/**
 * Android の予約の範囲をサーバーへ報告する。1 分に 1 回まで (続けて来たら最後の値を後で送る)。
 * 送り先のトークンがまだ無ければ (起動直後に FCM の登録が終わっていない)、1 分後にもう一度見る。
 */
export function createCoverReporter(
  readToken: () => string | null = () => readStorage(NATIVE_TOKEN_KEY),
) {
  let lastAt = 0;
  let pending: ReminderCoverResult | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = () => {
    timer = null;
    const report = pending;
    if (!report) return;
    const token = readToken();
    if (!token) {
      timer = setTimeout(send, REMINDER_COVER_REPORT_MIN_INTERVAL_MS);
      return;
    }
    pending = null;
    lastAt = Date.now();
    void reportReminderCover({
      token,
      coverUntil: report.coverUntil,
      coverSeq: report.coverSeq,
      exact: report.exact,
    }).catch(() => {
      // 届かなければサーバーは push も送る (tag で 1 つになる)。
    });
  };
  return {
    report(result: ReminderCoverResult) {
      pending = result;
      if (timer) return;
      const wait = Math.max(
        0,
        lastAt + REMINDER_COVER_REPORT_MIN_INTERVAL_MS - Date.now(),
      );
      timer = setTimeout(send, wait);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

export class CalendarNotificationRuntime {
  private stopped = false;
  private source: ReminderSource | null = null;
  private agent: ReminderAgent | null = null;
  private agentKind: BridgeKind | null = null;
  private bridge: ReminderBridge | null = null;
  private stopSse: (() => void) | null = null;
  private readonly cleanups: (() => void)[] = [];
  private savedTimeZone = false;
  /** 予約しない (kind = null) と決めたあと、OS に残った予約を消したか。 */
  private idleCleared = false;
  private lastResyncAt = 0;
  private reconciling: Promise<void> | null = null;
  private reconcileAgain = false;
  private readonly cover = createCoverReporter();

  constructor(readonly userId: string) {}

  async start(): Promise<void> {
    const owner = readStorage(OWNER_KEY);
    if (owner && owner !== this.userId) {
      // 前の利用者の予約を消す。消せなければ印を残し、次に開いたときにもう一度消す。
      if (await clearPlatformBridge({ closeShown: true })) {
        writeStorage(OWNER_KEY, null);
      }
    }
    if (this.stopped) return;
    if (isDesktopApp() && !(await isMainDesktopWindow())) return;
    // 通知の状態がまだ決まっていない (メールの画面を通らずに /calendar を開いた)。
    // 状態を決め、送り先の calendar の旗も立て直す。
    if (currentNotificationStatus() === null) {
      void syncNotifications().catch(() => {});
    }
    this.listenOpen();
    this.source = await openSource(this.userId);
    if (this.stopped || !this.source) return;
    this.cleanups.push(
      onNotificationStatusChange(() => this.reconcile()),
      onCalendarNotificationsChange(() => this.reconcile()),
      // 設定画面で終日の既定・内容を出すかを変えたら、すぐに組み直す。
      onCalendarNotificationSettingsChange(() => {
        this.reconcile();
        this.agent?.refresh();
      }),
    );
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // ほかの端末で変えた設定を読み直す。旅行などでタイムゾーンが変わっていれば、ここで組み直す。
      this.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    this.cleanups.push(() =>
      document.removeEventListener("visibilitychange", onVisible),
    );
    const onOnline = () => this.resyncRegistration();
    window.addEventListener("online", onOnline);
    this.cleanups.push(() => window.removeEventListener("online", onOnline));
    await this.loadSettings();
    this.reconcile();
  }

  /** 設定を読み直して組み直す。 */
  refresh(): void {
    void this.loadSettings().then(() => this.agent?.refresh());
  }

  /**
   * つながり直したら、送り先の登録 (calendar の旗) をやり直す。端末の予定の通知を
   * オフラインで切り替えたとき、サーバーの旗が古いまま残らないように。
   */
  private resyncRegistration(): void {
    if (this.stopped || platformBridgeKind() === "desktop") return;
    const now = Date.now();
    if (now - this.lastResyncAt < RESYNC_MIN_INTERVAL_MS) return;
    this.lastResyncAt = now;
    void syncNotifications().catch(() => {});
  }

  private settings(): CalendarNotificationSettings {
    const state = currentCalendarNotificationSettings();
    return state.status === "ready"
      ? state.value.calendarNotifications
      : DEFAULT_CALENDAR_NOTIFICATION_SETTINGS;
  }

  private agentSettings(): ReminderAgentSettings {
    const settings = this.settings();
    return {
      timeZone: localTimeZone(),
      // 無効にした行は鳴らさない。
      allDayMinutes: enabledDefaultMinutes(settings.allDayReminders),
      timedMinutes: enabledDefaultMinutes(settings.timedReminders),
      detail: settings.detail,
      formats: currentDateStyle(),
    };
  }

  private async loadSettings(): Promise<void> {
    await refreshCalendarNotificationSettings({ force: true }).catch(() => {});
    const state = currentCalendarNotificationSettings();
    // タイムゾーンが未設定なら、最初に開いた端末が自分のタイムゾーンを保存する (設計 6.2)。
    if (
      state.status === "ready" &&
      state.value.timeZone === null &&
      !this.savedTimeZone
    ) {
      this.savedTimeZone = true;
      await changeCalendarNotificationSettings({
        timeZone: localTimeZone(),
      }).catch(() => false);
    }
  }

  /** 端末の設定と通知の状態に合わせて、Agent と SSE を動かす・止める。 */
  reconcile(): void {
    if (this.reconciling) {
      this.reconcileAgain = true;
      return;
    }
    this.reconciling = (async () => {
      do {
        this.reconcileAgain = false;
        await this.reconcileOnce();
      } while (this.reconcileAgain && !this.stopped);
    })()
      .catch(() => {})
      .finally(() => {
        this.reconciling = null;
      });
  }

  /** いまの reconcile が終わるのを待つ (テスト用)。 */
  async settled(): Promise<void> {
    while (this.reconciling) await this.reconciling;
  }

  private wantedKind(): BridgeKind | null {
    if (!calendarNotificationsEnabled()) return null;
    // 古いサーバー (予定の通知の設定が無い) では予約しない。設定画面に切る欄が出ないため。
    if (currentCalendarNotificationSettings().status === "unsupported") {
      return null;
    }
    const kind = platformBridgeKind();
    // Web Push が届くブラウザーでは予約しない (サーバーの push に任せる)。
    if (kind === "web" && currentNotificationStatus() !== "page") return null;
    return kind;
  }

  private async reconcileOnce(): Promise<void> {
    if (this.stopped || !this.source) return;
    const kind = this.wantedKind();
    const changed = kind !== this.agentKind;
    if (changed) await this.stopAgent(true);
    if (kind === null) {
      // 通知を切った端末・予約しない端末に、OS の予約が残らないようにする
      // (起動直後にも 1 度。前に消せなかった予約が残っているかもしれない)。
      if (
        (changed || !this.idleCleared) &&
        platformBridgeKind() !== "web" &&
        !this.stopped
      ) {
        this.idleCleared = await clearPlatformBridge();
      }
    } else if (changed && !this.stopped) {
      this.idleCleared = false;
      const bridge = await createBridge(kind);
      if (this.stopped) return;
      const agent = new ReminderAgent({
        source: this.source,
        bridge,
        settings: () => this.agentSettings(),
        onScheduled:
          kind === "native" ? (result) => this.cover.report(result) : undefined,
      });
      this.bridge = bridge;
      this.agent = agent;
      this.agentKind = kind;
      writeStorage(OWNER_KEY, this.userId);
      const started = await agent.start();
      if (kind === "native") {
        // Calendar アプリが入っている端末では none (予定の通知は Calendar アプリが受け持つ)。
        setCalendarHandledElsewhere(!started);
      }
    }
    this.syncSse();
  }

  /** 招待・変更の SSE を受けるか (Desktop と、page の Web)。 */
  private syncSse(): void {
    const kind = platformBridgeKind();
    const wanted =
      !this.stopped &&
      calendarNotificationsEnabled() &&
      (kind === "desktop" ||
        (kind === "web" && currentNotificationStatus() === "page"));
    if (wanted && !this.stopSse) {
      this.stopSse = subscribeEvents(
        (event) => {
          if (event.event !== "calendar") return;
          for (const message of parseCalendarEvent(event.data)) {
            void showCalendarNotification(message, (eventId) =>
              this.canRespondAfterPull(eventId),
            );
          }
        },
        { deviceId: deviceId() },
      );
    } else if (!wanted && this.stopSse) {
      this.stopSse();
      this.stopSse = null;
    }
  }

  private findEvent(eventId: string) {
    return this.source
      ?.reminderSnapshot()
      ?.events.find((item) => item.id === eventId);
  }

  /** 通知から出欠を返してよい予定か (Desktop のボタン)。 */
  private canRespond(eventId: string): boolean {
    const snapshot = this.source?.reminderSnapshot();
    const event = snapshot?.events.find((item) => item.id === eventId);
    if (!event || event.status === "cancelled") return false;
    const calendar = snapshot?.calendars.find(
      (item) => item.id === event.calendarId,
    );
    return !!calendar && !calendar.readOnly && canRespondTo(event, calendar);
  }

  /**
   * 新しい招待は、取り込みの change (→ pull) と calendar がほぼ同時に届くので、控えにまだ
   * 予定が無いことが多い。無ければ pull を待ってから (上限 INVITE_PULL_WAIT_MS) 判定する。
   */
  private async canRespondAfterPull(eventId: string): Promise<boolean> {
    const source = this.source;
    if (!this.findEvent(eventId) && source?.pull) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        source.pull().catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, INVITE_PULL_WAIT_MS);
        }),
      ]);
      if (timer) clearTimeout(timer);
    }
    return this.canRespond(eventId);
  }

  /** 通知を押したとき・出欠のボタンを押したときの知らせを受ける。 */
  private listenOpen(): void {
    if (isDesktopApp()) {
      // 通知から起動した直後の分も拾うため、desktop://open-event は合図として受け、
      // 中身は take_pending_open_event で受け取る (lib/desktop/reminders.ts)。
      let cancelledDesktop = false;
      const removers: (() => void)[] = [];
      void Promise.all([
        import("@/lib/desktop/reminders"),
        import("@/lib/native/reminders"),
      ]).then(
        ([
          {
            listenDesktopOpenEvent,
            listenDesktopCalendarAction,
            listenDesktopCalendarUrl,
          },
          { parseNativeCalendarUrl },
        ]) => {
          const stops = [
            listenDesktopOpenEvent((target) =>
              openCalendarEvent(
                toCalendarEventTarget(target.eventId, target.recurrenceId),
              ),
            ),
            listenDesktopCalendarAction((payload) =>
              this.respondFromNotification(payload),
            ),
            listenDesktopCalendarUrl((url) => {
              const message = parseNativeCalendarUrl(url);
              if (message) openCalendarMessage(message);
            }),
          ];
          if (cancelledDesktop) for (const stop of stops) stop();
          else removers.push(...stops);
        },
      );
      this.cleanups.push(() => {
        cancelledDesktop = true;
        for (const remove of removers.splice(0)) remove();
      });
      return;
    }
    if (isNativeApp()) {
      // Android: 通知を押すと jp.lunaproject.orbit.mail://calendar/events/<id>?o=<回> で開く
      // (起動中は appUrlOpen、通知から起動したときは Java 側が 1 度だけ渡す URL)。
      let cancelled = false;
      let remove: (() => void) | null = null;
      void import("@/lib/native/reminders").then(
        ({ listenNativeCalendarOpen }) => {
          const stop = listenNativeCalendarOpen(openCalendarMessage);
          if (cancelled) stop();
          else remove = stop;
        },
      );
      this.cleanups.push(() => {
        cancelled = true;
        remove?.();
      });
      return;
    }
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        eventId?: unknown;
        recurrenceId?: unknown;
      } | null;
      if (data?.type === "open-event") {
        openCalendarEvent(
          toCalendarEventTarget(data.eventId, data.recurrenceId),
        );
      } else if (data?.type === "open-calendar") {
        openCalendarEvent(null);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    this.cleanups.push(() =>
      navigator.serviceWorker.removeEventListener("message", onMessage),
    );
  }

  private respondFromNotification(payload: CalendarActionPayload | null) {
    const target = toCalendarEventTarget(payload?.eventId, null);
    const status: unknown = payload?.status;
    if (
      !target ||
      (status !== "accepted" && status !== "tentative" && status !== "declined")
    ) {
      return;
    }
    const client = getCalendarClient();
    const event = this.findEvent(target.eventId);
    try {
      if (!client || !event) throw new Error("not found");
      // オフラインなら送信待ちに積まれ、届くようになったら送られる。
      client.respond(target.eventId, status as RsvpStatus);
    } catch {
      const text = rsvpFailedText(event?.summary ?? null);
      void showCalendarNotification({
        kind: "event-update",
        ...text,
        tag: `cal-rsvp-failed:${target.eventId}`,
        eventId: target.eventId,
      });
    }
  }

  /** Agent を止める。clear なら予約も消す。消せたか (Agent が無ければ true)。 */
  private async stopAgent(clear: boolean): Promise<boolean> {
    const agent = this.agent;
    this.agent = null;
    this.agentKind = null;
    this.bridge = null;
    this.cover.stop();
    if (!agent) return true;
    if (!clear) {
      agent.stop();
      return true;
    }
    return agent.clear().then(
      () => true,
      () => false,
    );
  }

  /** 止める (予約は残す)。 */
  stop(): void {
    this.stopped = true;
    void this.stopAgent(false);
    this.stopSse?.();
    this.stopSse = null;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  /** 止めて、予約と出ている予定の通知を消す。消せたか。 */
  async clear(): Promise<boolean> {
    this.stopped = true;
    const hadBridge = this.bridge !== null;
    const cleared = await this.stopAgent(true);
    this.stopSse?.();
    this.stopSse = null;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    // Agent が無かった (予約しない端末)、または Agent で消せなかったときも、橋を作って消す。
    // Web は出ている予定の通知 (push で届いたものも) を閉じる。
    const platform = await clearPlatformBridge({ closeShown: true });
    return (hadBridge && cleared) || platform;
  }
}

/**
 * OS に残った予約を消す。消せたか。
 * Web は予約が画面を閉じれば消えるので、closeShown のときだけ出ている予定の通知を閉じる
 * (ログアウト。共用の PC で前の利用者の予定の題名が通知センターに残らないように)。
 */
async function clearPlatformBridge(
  options: { closeShown?: boolean } = {},
): Promise<boolean> {
  const kind = platformBridgeKind();
  try {
    if (kind === "web") {
      if (!options.closeShown) return true;
      const { closeCalendarNotifications, createSharedShownReminders } =
        await import("@/lib/calendar/notifications/web-bridge");
      createSharedShownReminders().clear();
      await closeCalendarNotifications(await existingRegistration());
      return true;
    }
    await (await createBridge(kind)).clear();
    return true;
  } catch {
    // 消せなくても、ログアウトは続ける。
    return false;
  }
}

let runtime: CalendarNotificationRuntime | null = null;

/**
 * ログインした利用者の予定の通知を動かす。戻り値の関数で止める (予約は残す)。
 * 同じ利用者で動いていれば、それを使い続ける。
 */
export function startCalendarNotifications(userId: string): () => void {
  if (typeof window === "undefined") return () => {};
  if (runtime && runtime.userId !== userId) {
    runtime.stop();
    runtime = null;
  }
  if (!runtime) {
    const current = new CalendarNotificationRuntime(userId);
    runtime = current;
    void current.start().catch(() => {});
  }
  const mine = runtime;
  return () => {
    if (runtime !== mine) return;
    runtime = null;
    mine.stop();
  };
}

/** 動いている仕組み (テスト用)。 */
export function currentCalendarNotificationRuntime(): CalendarNotificationRuntime | null {
  return runtime;
}

/**
 * ログアウト・401・利用者の切り替えで呼ぶ。予約を消し、通知の仕組みを止める
 * (OS に残った予約が次の利用者に出ないようにする。設計 7 章の 2)。
 * 予約した利用者の印 (OWNER_KEY) は、消せたときだけ外す (消せなければ、次に別の利用者が
 * 開いたときにもう一度消す)。
 */
export async function clearCalendarReminders(): Promise<void> {
  const current = runtime;
  runtime = null;
  const cleared = current
    ? await current.clear()
    : await clearPlatformBridge({ closeShown: true });
  if (cleared) writeStorage(OWNER_KEY, null);
}
