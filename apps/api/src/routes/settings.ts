import { zValidator } from "@hono/zod-validator";
import {
  type CalendarNotificationSettingsBody,
  type CalendarNotificationSettingsNotification,
  CHANNEL_CALENDAR_NOTIFICATION_SETTINGS,
  CHANNEL_CHANGES,
  type ChangeNotification,
  DESKTOP_QUIET_MINUTES_OPTIONS,
  enabledDefaultMinutes,
  type HolidaySettings,
  readCalendarNotificationSettings,
  readDesktopQuietMinutes,
  readHolidaySettings,
  readNotificationActions,
  storedCalendarNotificationSettings,
} from "@orbit/core";
import {
  calendars,
  type Database,
  ensureHolidayCalendars,
  refreshDueHolidayCalendars,
  userSettings,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";
import { recordChanges, recordHolidayChanges } from "../lib/changes.js";
import {
  calendarHolidaySettings,
  calendarNotificationSettingsBody,
  calendarStartViewSettings,
  composeFormatSettings,
  dateFormatSettings,
  notificationActionSettings,
  readDateFormat,
  readSwipe,
  senderIconSettings,
  swipeSettings,
} from "../lib/settings.js";

/** 利用者のほかの端末に、設定を取得し直すきっかけを送る (変更履歴には載せない)。 */
async function announce(db: Database, userId: string) {
  const payload: ChangeNotification = { userId, seq: "resync" };
  await db.execute(
    sql`select pg_notify(${CHANNEL_CHANGES}, ${JSON.stringify(payload)})`,
  );
}

/**
 * どの端末でも同じにする設定 (一覧のスワイプ操作、通知に付けるボタン、日付と時刻の形式、
 * 差出人のアイコンに Gravatar を使うか)。
 * フォントや行の間隔など、端末ごとに違ってよい設定は端末側に保存する。
 */
export function settingsRoutes({
  db,
  allowPrivateMailHosts = false,
  holidayFetch,
  holidayWaitMs = 8000,
}: Pick<RouteDeps, "db"> &
  Partial<Pick<RouteDeps, "allowPrivateMailHosts">> & {
    /** 祝日の取得の方法 (テストで差し替える)。 */
    holidayFetch?: typeof fetch;
    /** 祝日の設定を保存したときに、最初の取得を待つ長さ (ミリ秒)。 */
    holidayWaitMs?: number;
  }) {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const [row] = await db
      .select({
        swipe: userSettings.swipe,
        notificationActions: userSettings.notificationActions,
        dateFormat: userSettings.dateFormat,
        senderIconGravatar: userSettings.senderIconGravatar,
        composeFormat: userSettings.composeFormat,
        calendarNotifications: userSettings.calendarNotifications,
        timeZone: userSettings.timeZone,
        calendarHolidays: userSettings.calendarHolidays,
        calendarStartView: userSettings.calendarStartView,
        desktopQuietMinutes: userSettings.desktopQuietMinutes,
      })
      .from(userSettings)
      .where(eq(userSettings.userId, c.var.user.id));
    return c.json({
      swipe: readSwipe(row?.swipe),
      notificationActions: readNotificationActions(row?.notificationActions),
      // 保存していなければ null (画面側が標準の値を使う)。
      dateFormat: readDateFormat(row?.dateFormat),
      senderIconGravatar: row?.senderIconGravatar ?? false,
      composeFormat: row?.composeFormat ?? "html",
      // 予定の通知 (段取り 9)。保存していなければ標準の値。timeZone は未設定なら null。
      // 古い画面のために、古い形の allDay も添える。
      calendarNotifications: storedCalendarNotificationSettings(
        readCalendarNotificationSettings(row?.calendarNotifications),
      ),
      timeZone: row?.timeZone ?? null,
      // 祝日のカレンダーの国や地域と祝日名の言語。保存していなければ日本、日本語。
      calendarHolidays: readHolidaySettings(row?.calendarHolidays),
      // カレンダーを開いたときの表示。保存していなければ null (画面側が標準の値を使う)。
      calendarStartView: row?.calendarStartView ?? null,
      // デスクトップ版を使っている間、スマホへの通知を止める時間 (分、0 はオフ)。
      desktopQuietMinutes: readDesktopQuietMinutes(row?.desktopQuietMinutes),
    });
  });

  /** デスクトップ版を使っている間、スマホへの通知を止める時間 (分、0 はオフ) を保存する。 */
  app.put(
    "/desktop-quiet",
    zValidator(
      "json",
      z.object({
        minutes: z
          .number()
          .int()
          .refine((value) => DESKTOP_QUIET_MINUTES_OPTIONS.includes(value)),
      }),
    ),
    async (c) => {
      const { minutes: desktopQuietMinutes } = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, desktopQuietMinutes })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { desktopQuietMinutes },
        });
      await announce(db, userId);
      return c.json({ desktopQuietMinutes });
    },
  );

  /**
   * 祝日のカレンダーの国や地域と祝日名の言語を保存し、カレンダーをそろえる (足りなければ作り、
   * 外した国や地域のものは消す)。新しく足した分は、ここで最初の取得まで行う (長くかかるときは
   * 待たずに返し、続きは worker の次の確認に任せる)。
   */
  app.put(
    "/calendar-holidays",
    zValidator("json", calendarHolidaySettings),
    async (c) => {
      const body = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, calendarHolidays: body })
        .onConflictDoUpdate({
          target: userSettings.userId,
          // アカウントの祝日から取り込み済みの国や地域 (fromAccounts) は残す
          // (外した国や地域を、worker が足し直さないように)。
          set: {
            calendarHolidays: sql`coalesce(${userSettings.calendarHolidays}, '{}'::jsonb) || ${JSON.stringify(body)}::jsonb`,
          },
        });
      await ensureHolidayCalendars(db, userId, recordHolidayChanges);
      const refresh = refreshDueHolidayCalendars(db, {
        userId,
        record: recordHolidayChanges,
        fetchImpl: holidayFetch,
        allowPrivate: allowPrivateMailHosts,
      }).catch((error) => {
        console.warn("祝日を取得できませんでした。", error);
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        refresh,
        new Promise((resolve) => {
          timer = setTimeout(resolve, holidayWaitMs);
        }),
      ]);
      clearTimeout(timer);
      await announce(db, userId);
      const [saved] = await db
        .select({ calendarHolidays: userSettings.calendarHolidays })
        .from(userSettings)
        .where(eq(userSettings.userId, userId));
      const calendarHolidays: HolidaySettings = readHolidaySettings(
        saved?.calendarHolidays,
      );
      return c.json({ calendarHolidays });
    },
  );

  /**
   * 予定の通知の設定と利用者のタイムゾーンを保存する (段取り 9、設計 6.2・6.3)。
   * 省いた項目は今の値を残す。鳴らす時刻に関わる値 (既定の通知、タイムゾーン) が変わったときだけ、
   * worker に作り直しを頼み (変わらない PUT の連打で作り直しを積ませない。レビュー M8)、
   * 利用者のカレンダーの変更を記録して changes の位置を進める (端末が新しい設定で予約し直すまで、
   * 作り直した job を「予約済み」と見なさないため。レビュー M2)。
   */
  app.put(
    "/calendar-notifications",
    zValidator("json", calendarNotificationSettingsBody),
    async (c) => {
      const body = c.req.valid("json");
      const userId = c.var.user.id;
      const saved = await db.transaction(async (tx) => {
        await tx
          .insert(userSettings)
          .values({ userId })
          .onConflictDoNothing({ target: userSettings.userId });
        const [current] = await tx
          .select({
            calendarNotifications: userSettings.calendarNotifications,
            timeZone: userSettings.timeZone,
          })
          .from(userSettings)
          .where(eq(userSettings.userId, userId))
          .for("update");
        const previous = readCalendarNotificationSettings(
          current?.calendarNotifications,
        );
        const { allDay: legacyAllDay, ...patch } =
          body.calendarNotifications ?? {};
        // previous は今の形 (行) だけを持つ。古い画面が送る分の一覧 (allDayMinutes・timedMinutes)
        // は、行と食い違えば readCalendarNotificationSettings がそちらを使う。
        const calendarNotifications = readCalendarNotificationSettings({
          ...previous,
          ...patch,
          // さらに古い画面が送る終日の既定 (1 つ) は、今の形が無いときだけ使う。
          ...(legacyAllDay !== undefined &&
          patch.allDayMinutes === undefined &&
          patch.allDayReminders === undefined
            ? { allDayMinutes: legacyAllDay ? [legacyAllDay.minutes] : [] }
            : {}),
        });
        const stored = storedCalendarNotificationSettings(
          calendarNotifications,
        );
        const timeZone =
          body.timeZone === undefined
            ? (current?.timeZone ?? null)
            : body.timeZone;
        await tx
          .update(userSettings)
          .set({ calendarNotifications: stored, timeZone })
          .where(eq(userSettings.userId, userId));
        const timingChanged =
          timeZone !== (current?.timeZone ?? null) ||
          JSON.stringify([stored.allDayMinutes, stored.timedMinutes]) !==
            JSON.stringify([
              enabledDefaultMinutes(previous.allDayReminders),
              enabledDefaultMinutes(previous.timedReminders),
            ]);
        if (timingChanged) {
          const owned = await tx
            .select({ id: calendars.id })
            .from(calendars)
            .where(eq(calendars.userId, userId));
          await recordChanges(
            tx,
            userId,
            "calendar",
            owned.map((row) => row.id),
          );
          const notification: CalendarNotificationSettingsNotification = {
            userId,
          };
          await tx.execute(
            sql`select pg_notify(${CHANNEL_CALENDAR_NOTIFICATION_SETTINGS}, ${JSON.stringify(notification)})`,
          );
        }
        return { calendarNotifications: stored, timeZone };
      });
      await announce(db, userId);
      return c.json(saved satisfies CalendarNotificationSettingsBody);
    },
  );

  /** カレンダーを開いたときの表示 (広い画面とスマホ) を保存する。 */
  app.put(
    "/calendar-start-view",
    zValidator("json", calendarStartViewSettings),
    async (c) => {
      const calendarStartView = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, calendarStartView })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { calendarStartView },
        });
      await announce(db, userId);
      return c.json({ calendarStartView });
    },
  );

  /** 一覧の行を左右にスワイプしたときの操作を保存する。 */
  app.put("/swipe", zValidator("json", swipeSettings), async (c) => {
    const swipe = c.req.valid("json");
    const userId = c.var.user.id;
    await db
      .insert(userSettings)
      .values({ userId, swipe })
      .onConflictDoUpdate({ target: userSettings.userId, set: { swipe } });
    await announce(db, userId);
    return c.json({ swipe });
  });

  /** 新着メールの通知に付けるボタンを保存する。次に届く通知から変わる。 */
  app.put(
    "/notification-actions",
    zValidator("json", notificationActionSettings),
    async (c) => {
      const { actions: notificationActions } = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, notificationActions })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { notificationActions },
        });
      await announce(db, userId);
      return c.json({ notificationActions });
    },
  );

  /** 日付と時刻の形式を保存する。 */
  app.put("/date-format", zValidator("json", dateFormatSettings), async (c) => {
    const dateFormat = c.req.valid("json");
    const userId = c.var.user.id;
    await db
      .insert(userSettings)
      .values({ userId, dateFormat })
      .onConflictDoUpdate({ target: userSettings.userId, set: { dateFormat } });
    await announce(db, userId);
    return c.json({ dateFormat });
  });

  /**
   * 差出人のアイコンの設定を保存する。取得はサーバーが代わりに行うので、
   * Gravatar を使うかどうかは端末ごとではなく、どの端末でも共通にする。
   */
  app.put(
    "/sender-icons",
    zValidator("json", senderIconSettings),
    async (c) => {
      const { gravatar: senderIconGravatar } = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, senderIconGravatar })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { senderIconGravatar },
        });
      await announce(db, userId);
      return c.json({ senderIconGravatar });
    },
  );

  /** メールを書くときの既定の形式 (書式付きかテキストか) を保存する。 */
  app.put(
    "/compose-format",
    zValidator("json", composeFormatSettings),
    async (c) => {
      const { format: composeFormat } = c.req.valid("json");
      const userId = c.var.user.id;
      await db
        .insert(userSettings)
        .values({ userId, composeFormat })
        .onConflictDoUpdate({
          target: userSettings.userId,
          set: { composeFormat },
        });
      await announce(db, userId);
      return c.json({ composeFormat });
    },
  );

  return app;
}

/** 利用者が差出人のアイコンを Gravatar で探す設定にしているか (標準はオフ)。 */
export async function senderIconGravatarAllowed(
  db: Database,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ senderIconGravatar: userSettings.senderIconGravatar })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return row?.senderIconGravatar ?? false;
}
