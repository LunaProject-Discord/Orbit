import { createHash } from "node:crypto";
import {
  addAccountHolidayRegions,
  googleHolidayEvents,
  HOLIDAYS_VERSION,
  type HolidayEvent,
  type HolidayLanguage,
  type HolidaySettings,
  holidayCalendarEvents,
  holidayCalendarName,
  holidayIcsUrl,
  holidayRegion,
  loadSubscription,
  readHolidaySettings,
} from "@orbit/core";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { replaceCalendarEvents } from "./calendar-store.js";
import type { Database } from "./index.js";
import { calendars, events, userSettings } from "./schema.js";

/**
 * 祝日のカレンダー (source holidays)。国や地域ごとに 1 つで、remoteId が国や地域の ID、
 * url が取得元 (Google カレンダーの公開している祝日の ICS)、etag が入れた予定のハッシュ。
 *
 * - API は、利用者の設定 (user_settings.calendar_holidays。無ければ日本) とカレンダーをそろえる
 *   (ensureHolidayCalendars)。日本は、作ったときに持っているデータ (内閣府の一覧) を先に入れる。
 * - 取得は worker が 1 日 1 回行う (refreshDueHolidayCalendars)。取得できなければ前回の予定を
 *   そのまま残し、1 時間後にやり直す。
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** 変更履歴に載せる (API と worker の recordChanges を、この形に合わせて渡す)。 */
export type HolidayChangeRecorder = (
  tx: Tx,
  userId: string,
  entity: "calendar" | "event",
  op: "upsert" | "delete",
  ids: string[],
) => Promise<void>;

/** 祝日のカレンダーの色 (これまでの「日本の祝日」と同じ)。 */
export const HOLIDAY_CALENDAR_COLOR = "#f43f5e";
/** 取得の間隔 (1 日)。 */
export const HOLIDAY_REFRESH_SECONDS = 24 * 60 * 60;
/** 取得できなかったときに、やり直すまでの間隔 (1 時間)。 */
export const HOLIDAY_RETRY_SECONDS = 60 * 60;
/** 取得できない状態がこれより長く続いたら、カレンダーにエラーを出す (7 日)。 */
export const HOLIDAY_STALE_SECONDS = 7 * 24 * 60 * 60;
/** 一度に確認する数。 */
export const HOLIDAY_BATCH = 20;

const todayOf = (now: Date) => now.toISOString().slice(0, 10);

/** 利用者の祝日の設定 (保存していなければ日本、日本語)。 */
export async function loadHolidaySettings(
  db: Database | Tx,
  userId: string,
): Promise<HolidaySettings> {
  const [row] = await db
    .select({ calendarHolidays: userSettings.calendarHolidays })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return readHolidaySettings(row?.calendarHolidays);
}

function hashOf(inputs: readonly HolidayEvent[]): string {
  const hash = createHash("sha256");
  hash.update(HOLIDAYS_VERSION);
  for (const input of inputs)
    hash.update(`\u0000${input.uid}\u0000${input.raw}`);
  return `sha256:${hash.digest("hex")}`;
}

/**
 * 利用者の祝日のカレンダーを、設定の国や地域とそろえる。足りなければ作り、選ばれていない
 * 国や地域のものは消し、言語が変わったものは取得し直すようにする。変えたら true。
 * 以前の「日本の祝日」(remoteId の無い行) は、日本のカレンダーとして引き継ぐ。
 */
export async function ensureHolidayCalendars(
  db: Database,
  userId: string,
  record: HolidayChangeRecorder,
  now = new Date(),
): Promise<boolean> {
  const wanted = (settings: HolidaySettings) =>
    new Map(
      settings.regions.flatMap((id) => {
        const region = holidayRegion(id);
        return region
          ? [
              [
                id,
                {
                  region,
                  url: holidayIcsUrl(
                    region,
                    settings.language,
                    settings.observances,
                  ),
                },
              ],
            ]
          : [];
      }),
    );
  // そろっていれば、何も書かない (カレンダーの一覧を取るたびに呼ばれる)。
  {
    const [settings, rows] = await Promise.all([
      loadHolidaySettings(db, userId),
      db
        .select({ remoteId: calendars.remoteId, url: calendars.url })
        .from(calendars)
        .where(
          and(eq(calendars.userId, userId), eq(calendars.source, "holidays")),
        ),
    ]);
    const target = wanted(settings);
    if (
      rows.length === target.size &&
      rows.every(
        (row) => row.remoteId && target.get(row.remoteId)?.url === row.url,
      )
    ) {
      return false;
    }
  }
  return db.transaction(async (tx) => {
    // 同時に呼ばれても 1 つずつ作るように、利用者ごとに順番にする。
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`holidays:${userId}`}))`,
    );
    const settings = await loadHolidaySettings(tx, userId);
    const target = wanted(settings);
    const rows = await tx
      .select()
      .from(calendars)
      .where(
        and(eq(calendars.userId, userId), eq(calendars.source, "holidays")),
      )
      .orderBy(calendars.createdAt, calendars.id);
    const kept = new Map<string, (typeof rows)[number]>();
    const remove: string[] = [];
    for (const row of rows) {
      // 以前の「日本の祝日」は、日本のカレンダーとして使う。
      const id = row.remoteId ?? "jp";
      if (target.has(id) && !kept.has(id)) kept.set(id, row);
      else remove.push(row.id);
    }
    let changed = false;
    const touched: string[] = [];
    if (remove.length > 0) {
      const removed = await tx
        .delete(events)
        .where(inArray(events.calendarId, remove))
        .returning({ id: events.id });
      await tx.delete(calendars).where(inArray(calendars.id, remove));
      await record(
        tx,
        userId,
        "event",
        "delete",
        removed.map((event) => event.id),
      );
      await record(tx, userId, "calendar", "delete", remove);
      changed = true;
    }
    for (const [id, { region, url }] of target) {
      const name = holidayCalendarName(region, settings.language);
      const row = kept.get(id);
      if (row) {
        if (row.remoteId === id && row.url === url) continue;
        // 引き継ぎか、言語の変更。予定は残し、次の取得で入れ替える。
        await tx
          .update(calendars)
          .set({
            remoteId: id,
            url,
            name,
            etag: null,
            lastSyncedAt: null,
            syncAttemptedAt: null,
            lastError: null,
          })
          .where(eq(calendars.id, row.id));
        touched.push(row.id);
        continue;
      }
      const [created] = await tx
        .insert(calendars)
        .values({
          userId,
          source: "holidays",
          remoteId: id,
          url,
          name,
          color: HOLIDAY_CALENDAR_COLOR,
          timeZone: "UTC",
          readOnly: true,
        })
        .returning({ id: calendars.id });
      if (!created) continue;
      // カレンダーを先に載せる (差分同期で、予定より前にカレンダーが届くように)。
      await record(tx, userId, "calendar", "upsert", [created.id]);
      changed = true;
      // 日本は、取得を待たずに持っているデータを入れる (取得できなくても祝日が出る)。
      const inputs = holidayCalendarEvents(
        id,
        settings.language,
        todayOf(now),
        null,
      );
      if (inputs.length > 0) {
        const { upserted } = await replaceCalendarEvents(
          tx,
          { userId, calendarId: created.id },
          inputs,
        );
        await record(tx, userId, "event", "upsert", upserted);
      }
    }
    if (touched.length > 0) {
      await record(tx, userId, "calendar", "upsert", touched);
      changed = true;
    }
    return changed;
  });
}

/**
 * アカウントの祝日のカレンダーで見つけた国や地域 (@orbit/core の accountHolidayRegion) を、
 * 利用者の祝日の設定に足し、Orbit の祝日のカレンダーをそろえる (取得は worker の次の確認で
 * 始まる)。一度取り込んだ国や地域は calendar_holidays.fromAccounts に残し、利用者が設定から
 * 外しても足し直さない。上限の 10 か所は超えない。設定を変えたら true。
 */
export async function adoptAccountHolidayRegions(
  db: Database,
  userId: string,
  found: readonly string[],
  record: HolidayChangeRecorder,
  now = new Date(),
  observances = false,
): Promise<boolean> {
  if (found.length === 0) return false;
  const read = async (executor: Database | Tx, lock: boolean) => {
    const query = executor
      .select({ calendarHolidays: userSettings.calendarHolidays })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const [row] = await (lock ? query.for("update") : query);
    return row?.calendarHolidays ?? null;
  };
  // 取り込み済みなら、何も書かない (カレンダーの一覧を取るたびに呼ばれる)。
  if (
    addAccountHolidayRegions(await read(db, false), found, observances) === null
  ) {
    return false;
  }
  const changed = await db.transaction(async (tx) => {
    // 設定の保存 (PUT /settings/calendar-holidays) と重ならないように、行を押さえてから読み直す。
    const next = addAccountHolidayRegions(
      await read(tx, true),
      found,
      observances,
    );
    if (next === null) return false;
    await tx
      .insert(userSettings)
      .values({ userId, calendarHolidays: next })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { calendarHolidays: next },
      });
    return true;
  });
  if (changed) await ensureHolidayCalendars(db, userId, record, now);
  return changed;
}

type Feed =
  | { status: "ok"; events: HolidayEvent[] }
  | { status: "error"; message: string };

/** 同じ URL の取得結果を、しばらく使い回す (利用者が多くても、Google へは URL ごとに 1 回)。 */
const FEED_CACHE_MS = 10 * 60_000;
const feedCache = new Map<string, { at: number; feed: Promise<Feed> }>();

async function loadFeed(
  url: string,
  language: HolidayLanguage,
  options: { fetchImpl?: typeof fetch; allowPrivate?: boolean; now: Date },
): Promise<Feed> {
  const load = async (): Promise<Feed> => {
    const loaded = await loadSubscription(url, {
      allowPrivate: options.allowPrivate,
      defaultTimeZone: "UTC",
      fetchImpl: options.fetchImpl,
    });
    if (loaded.status === "error") return loaded;
    if (loaded.status === "not_modified") {
      return { status: "error", message: "取得できませんでした。" };
    }
    const parsed = googleHolidayEvents(loaded.calendar, language);
    // 空の応答で、いまの祝日を消さない。
    if (parsed.length === 0) {
      return { status: "error", message: "祝日が入っていませんでした。" };
    }
    return { status: "ok", events: parsed };
  };
  // テストなどで取得の方法を差し替えたときは、使い回さない。
  if (options.fetchImpl) return load();
  const at = options.now.getTime();
  const cached = feedCache.get(url);
  if (cached && at - cached.at < FEED_CACHE_MS) return cached.feed;
  const feed = load().catch(
    (): Feed => ({ status: "error", message: "取得できませんでした。" }),
  );
  feedCache.set(url, { at, feed });
  for (const [key, entry] of feedCache) {
    if (at - entry.at >= FEED_CACHE_MS) feedCache.delete(key);
  }
  const result = await feed;
  // 失敗は使い回さない (次の確認で取り直す)。
  if (result.status === "error" && feedCache.get(url)?.feed === feed) {
    feedCache.delete(url);
  }
  return result;
}

export type HolidayRefreshOptions = {
  record: HolidayChangeRecorder;
  now?: Date;
  fetchImpl?: typeof fetch;
  allowPrivate?: boolean;
};

/** 祝日のカレンダーの言語 (url から読む。設定を引かずに済むように)。 */
function languageOf(regionId: string, url: string): HolidayLanguage | null {
  const region = holidayRegion(regionId);
  if (!region) return null;
  // local と同じ URL になる言語 (日本の ja、英語圏の en) は、先に見つかった方でよい。
  for (const language of ["ja", "en", "local"] as const) {
    for (const observances of [false, true]) {
      if (holidayIcsUrl(region, language, observances) === url) {
        return language;
      }
    }
  }
  return null;
}

/**
 * 祝日のカレンダーを 1 つ取得し直す。変わっていなければ確認した時刻だけを進める。
 * 取得できなければ予定はそのまま残し、取得できない状態が長く続いたときだけエラーを出す。
 * 取得できたら true。
 */
export async function refreshHolidayCalendar(
  db: Database,
  calendar: Pick<
    typeof calendars.$inferSelect,
    "id" | "userId" | "remoteId" | "url" | "etag" | "lastSyncedAt" | "lastError"
  >,
  { record, now = new Date(), fetchImpl, allowPrivate }: HolidayRefreshOptions,
): Promise<boolean> {
  if (!calendar.url || !calendar.remoteId) return false;
  const language = languageOf(calendar.remoteId, calendar.url);
  if (!language) return false;
  const feed = await loadFeed(calendar.url, language, {
    fetchImpl,
    allowPrivate,
    now,
  });
  // 取得のあいだに設定が変わっていたら (言語の変更、削除)、この結果は使わない。
  const same = and(
    eq(calendars.id, calendar.id),
    eq(calendars.url, calendar.url),
  );
  if (feed.status === "error") {
    const stale =
      calendar.lastSyncedAt === null ||
      now.getTime() - calendar.lastSyncedAt.getTime() >=
        HOLIDAY_STALE_SECONDS * 1000;
    const lastError = stale
      ? `祝日を取得できませんでした: ${feed.message}`
      : (calendar.lastError ?? null);
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(calendars)
        .set({ syncAttemptedAt: now, lastError })
        .where(same)
        .returning({ id: calendars.id });
      if (updated.length > 0 && lastError !== (calendar.lastError ?? null)) {
        await record(tx, calendar.userId, "calendar", "upsert", [calendar.id]);
      }
    });
    return false;
  }
  const inputs = holidayCalendarEvents(
    calendar.remoteId,
    language,
    todayOf(now),
    feed.events,
  );
  const etag = hashOf(inputs);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ etag: calendars.etag, lastError: calendars.lastError })
      .from(calendars)
      .where(same)
      .for("update");
    if (!current) return;
    let changed = current.lastError !== null;
    if (current.etag !== etag) {
      const { upserted, deleted } = await replaceCalendarEvents(
        tx,
        { userId: calendar.userId, calendarId: calendar.id },
        inputs,
      );
      await record(tx, calendar.userId, "event", "upsert", upserted);
      await record(tx, calendar.userId, "event", "delete", deleted);
      changed = true;
    }
    await tx
      .update(calendars)
      .set({ etag, lastSyncedAt: now, syncAttemptedAt: now, lastError: null })
      .where(eq(calendars.id, calendar.id));
    if (changed) {
      await record(tx, calendar.userId, "calendar", "upsert", [calendar.id]);
    }
  });
  return true;
}

/**
 * 確認の時期が来た祝日のカレンダーを取得し直す (前回の取得から 1 日、取得できなかったときは
 * 1 時間後)。userId を渡すと、その利用者のまだ取得していないカレンダーだけ (設定を変えた直後)。
 * 返すのは確認した数。
 */
export async function refreshDueHolidayCalendars(
  db: Database,
  options: HolidayRefreshOptions & {
    userId?: string;
    log?: (message: string, error?: unknown) => void;
  },
): Promise<number> {
  const now = options.now ?? new Date();
  const due = await db
    .select()
    .from(calendars)
    .where(
      and(
        eq(calendars.source, "holidays"),
        isNotNull(calendars.url),
        isNotNull(calendars.remoteId),
        options.userId
          ? and(
              eq(calendars.userId, options.userId),
              sql`${calendars.lastSyncedAt} is null`,
            )
          : sql`(${calendars.lastSyncedAt} is null
              or ${calendars.lastSyncedAt} + make_interval(secs => ${HOLIDAY_REFRESH_SECONDS}) <= ${now})
            and (${calendars.syncAttemptedAt} is null
              or ${calendars.syncAttemptedAt} + make_interval(secs => ${HOLIDAY_RETRY_SECONDS}) <= ${now})`,
      ),
    )
    .orderBy(sql`${calendars.syncAttemptedAt} asc nulls first`)
    .limit(HOLIDAY_BATCH);
  for (const calendar of due) {
    try {
      await refreshHolidayCalendar(db, calendar, { ...options, now });
    } catch (error) {
      (options.log ?? console.warn)(
        `祝日のカレンダー ${calendar.id} を取得し直せませんでした。`,
        error,
      );
      await db
        .update(calendars)
        .set({ syncAttemptedAt: now })
        .where(eq(calendars.id, calendar.id));
    }
  }
  return due.length;
}
