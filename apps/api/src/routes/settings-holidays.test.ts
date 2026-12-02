/**
 * 祝日のカレンダーの設定 (/v1/settings/calendar-holidays) と取得を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type HolidayRegion, holidayIcsUrl, holidayRegion } from "@orbit/core";
import {
  adoptAccountHolidayRegions,
  calendars,
  changes,
  createDb,
  type Database,
  events,
  HOLIDAY_RETRY_SECONDS,
  HOLIDAY_STALE_SECONDS,
  refreshDueHolidayCalendars,
  userSettings,
  users,
} from "@orbit/db";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { recordHolidayChanges } from "../lib/changes.js";
import { ensureHolidays } from "./calendars.js";
import { settingsRoutes } from "./settings.js";

const adminUrl = process.env.DATABASE_URL;

const urlOf = (id: string, language: "ja" | "en" | "local" = "ja") =>
  holidayIcsUrl(holidayRegion(id) as HolidayRegion, language);

/** Google の祝日のカレンダーの応答の形。DTSTAMP は取得のたびに変わる。 */
function feed(holidays: [date: string, name: string][]) {
  const compact = (date: string) => date.replaceAll("-", "");
  const next = (date: string) => {
    const day = new Date(`${date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 1);
    return day.toISOString().slice(0, 10);
  };
  const stamp = `${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-CALNAME:祝日",
    ...holidays.flatMap(([date, name]) => [
      "BEGIN:VEVENT",
      `DTSTART;VALUE=DATE:${compact(date)}`,
      `DTEND;VALUE=DATE:${compact(next(date))}`,
      `DTSTAMP:${stamp}`,
      `UID:${compact(date)}_${Buffer.from(name).toString("hex")}@google.com`,
      "DESCRIPTION:Public holiday",
      "STATUS:CONFIRMED",
      `SUMMARY:${name}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");
}

describe.skipIf(!adminUrl)("祝日のカレンダー", () => {
  const dbName = `orbit_holidays_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let app: Hono<AppEnv>;
  let userId: string;
  let legacyUserId: string;

  /** URL ごとの応答。無い URL は 404、null は接続の失敗。 */
  const feeds = new Map<string, string | null>();
  const requests: string[] = [];
  const fetchImpl = (async (url: string) => {
    requests.push(url);
    const body = feeds.get(url);
    if (body === null) throw new Error("network");
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { headers: { "content-type": "text/calendar" } });
  }) as typeof fetch;

  const put = async (body: unknown) => {
    const response = await app.request("/settings/calendar-holidays", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const holidayCalendars = (id = userId) =>
    db
      .select()
      .from(calendars)
      .where(and(eq(calendars.userId, id), eq(calendars.source, "holidays")))
      .orderBy(calendars.remoteId);

  const eventsOf = async (calendarId: string) =>
    (
      await db
        .select({ startDate: events.startDate, summary: events.summary })
        .from(events)
        .where(eq(events.calendarId, calendarId))
        .orderBy(events.startDate)
    ).map((row) => `${row.startDate} ${row.summary}`);

  const refresh = (now: Date) =>
    refreshDueHolidayCalendars(db, {
      record: recordHolidayChanges,
      fetchImpl,
      allowPrivate: true,
      now,
    });

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const url = new URL(adminUrl as string);
    url.pathname = `/${dbName}`;
    ({ db, pool } = createDb(url.toString()));
    await db.execute(sql`do $$ begin
      if to_regproc('uuidv7') is null then
        create function uuidv7() returns uuid language sql volatile
          as 'select gen_random_uuid()';
      end if;
    end $$`);
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL("../../../../packages/db/drizzle", import.meta.url),
      ),
    });
    const [user] = await db
      .insert(users)
      .values({ email: "owner@example.com", name: "owner" })
      .returning({ id: users.id });
    const [legacy] = await db
      .insert(users)
      .values({ email: "legacy@example.com", name: "legacy" })
      .returning({ id: users.id });
    if (!user || !legacy) throw new Error("利用者を作れませんでした。");
    userId = user.id;
    legacyUserId = legacy.id;
    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: userId, email: "owner@example.com", name: "owner" });
      await next();
    });
    app.route(
      "/settings",
      settingsRoutes({
        db,
        allowPrivateMailHosts: true,
        holidayFetch: fetchImpl,
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        await admin?.query(`drop database if exists ${dbName}`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await admin?.end();
  });

  it("設定が無ければ日本。取得できるまでは持っているデータを出す", async () => {
    const settings = await (await app.request("/settings")).json();
    expect(settings.calendarHolidays).toEqual({
      regions: ["jp"],
      language: "ja",
      observances: false,
    });
    await ensureHolidays(db, userId, new Date("2026-11-30T00:00:00Z"));
    const [japan] = await holidayCalendars();
    expect(japan).toMatchObject({
      remoteId: "jp",
      name: "日本の祝日",
      color: "#f43f5e",
      url: urlOf("jp"),
      readOnly: true,
      lastSyncedAt: null,
    });
    const before = await eventsOf(japan?.id as string);
    expect(before).toContain("2026-11-23 勤労感謝の日");
    expect(before).toContain("2000-01-01 元日");

    // 取得に失敗しても、予定はそのまま。初めての取得なので、エラーを出す。
    feeds.set(urlOf("jp"), null);
    const failedAt = new Date("2026-11-30T01:00:00Z");
    expect(await refresh(failedAt)).toBe(1);
    const [failed] = await holidayCalendars();
    expect(failed).toMatchObject({ lastSyncedAt: null, etag: null });
    expect(failed?.lastError).toContain("祝日を取得できませんでした");
    expect(await eventsOf(japan?.id as string)).toEqual(before);
    // やり直しは 1 時間後。
    expect(await refresh(new Date(failedAt.getTime() + 60_000))).toBe(0);

    // 取得できたら、取得した年 (2026〜2027) は取得したものに入れ替え、ほかの年は残す。
    feeds.set(
      urlOf("jp"),
      feed([
        ["2026-11-23", "勤労感謝の日"],
        ["2027-01-01", "元日"],
      ]),
    );
    const okAt = new Date(failedAt.getTime() + HOLIDAY_RETRY_SECONDS * 1000);
    expect(await refresh(okAt)).toBe(1);
    const [fetched] = await holidayCalendars();
    expect(fetched).toMatchObject({ lastSyncedAt: okAt, lastError: null });
    expect(fetched?.etag).toMatch(/^sha256:/);
    const after = await eventsOf(japan?.id as string);
    expect(after.filter((row) => /^202[67]/.test(row))).toEqual([
      "2026-11-23 勤労感謝の日",
      "2027-01-01 元日",
    ]);
    expect(after).toContain("2000-01-01 元日");
    expect(after).toContain("2028-01-01 元日");
  });

  it("中身が同じなら書き換えず、1 日たつまで取りに行かない", async () => {
    const [japan] = await holidayCalendars();
    const count = async () =>
      (await db.select({ seq: changes.seq }).from(changes)).length;
    const changesBefore = await count();
    const sent = requests.length;
    const last = japan?.lastSyncedAt as Date;
    expect(await refresh(new Date(last.getTime() + 23 * 3600_000))).toBe(0);
    expect(requests.length).toBe(sent);
    // DTSTAMP だけが違う応答。
    feeds.set(
      urlOf("jp"),
      feed([
        ["2026-11-23", "勤労感謝の日"],
        ["2027-01-01", "元日"],
      ]),
    );
    const next = new Date(last.getTime() + 24 * 3600_000);
    expect(await refresh(next)).toBe(1);
    expect(requests.length).toBe(sent + 1);
    expect(await count()).toBe(changesBefore);
    const [again] = await holidayCalendars();
    expect(again).toMatchObject({ lastSyncedAt: next, etag: japan?.etag });
  });

  it("取得できない日が続いても前回の祝日を残し、7 日を過ぎたらエラーを出す", async () => {
    const [japan] = await holidayCalendars();
    const before = await eventsOf(japan?.id as string);
    const last = japan?.lastSyncedAt as Date;
    feeds.delete(urlOf("jp"));
    // 空の応答も失敗として扱う (祝日を消さない)。
    feeds.set(urlOf("jp"), feed([]));
    expect(await refresh(new Date(last.getTime() + 25 * 3600_000))).toBe(1);
    let [row] = await holidayCalendars();
    expect(row).toMatchObject({ lastSyncedAt: last, lastError: null });
    expect(await eventsOf(japan?.id as string)).toEqual(before);

    feeds.delete(urlOf("jp"));
    const stale = new Date(last.getTime() + HOLIDAY_STALE_SECONDS * 1000);
    expect(await refresh(stale)).toBe(1);
    [row] = await holidayCalendars();
    expect(row?.lastError).toBe(
      "祝日を取得できませんでした: 取得できませんでした (HTTP 404)。",
    );
    expect(await eventsOf(japan?.id as string)).toEqual(before);

    // 取得できたら、エラーを消す。
    feeds.set(
      urlOf("jp"),
      feed([
        ["2026-11-23", "勤労感謝の日"],
        ["2027-01-01", "元日"],
      ]),
    );
    expect(await refresh(new Date(stale.getTime() + 3600_000))).toBe(1);
    [row] = await holidayCalendars();
    expect(row?.lastError).toBeNull();
  });

  it("国や地域を足すと、その場で取得する。外すと消す", async () => {
    feeds.set(urlOf("us"), feed([["2026-12-25", "Christmas Day"]]));
    const saved = await put({ regions: ["jp", "us"], language: "ja" });
    expect(saved.status).toBe(200);
    expect(saved.body.calendarHolidays).toEqual({
      regions: ["jp", "us"],
      language: "ja",
      observances: false,
    });
    let rows = await holidayCalendars();
    expect(rows.map((row) => [row.remoteId, row.name])).toEqual([
      ["jp", "日本の祝日"],
      ["us", "アメリカ合衆国の祝日"],
    ]);
    const us = rows[1];
    expect(us?.lastSyncedAt).not.toBeNull();
    expect(await eventsOf(us?.id as string)).toEqual([
      "2026-12-25 Christmas Day",
    ]);

    // 取得できない国や地域は、空のカレンダーにエラーを出す (worker が後でやり直す)。
    await put({ regions: ["jp", "us", "fr"], language: "ja" });
    rows = await holidayCalendars();
    const france = rows.find((row) => row.remoteId === "fr");
    expect(france?.lastSyncedAt).toBeNull();
    expect(france?.lastError).toContain("祝日を取得できませんでした");

    const japanId = rows.find((row) => row.remoteId === "jp")?.id;
    await put({ regions: ["jp"], language: "ja" });
    rows = await holidayCalendars();
    expect(rows.map((row) => row.id)).toEqual([japanId]);
    // 消したカレンダーと予定は、変更履歴に載る。
    const removed = await db
      .select({ entity: changes.entity })
      .from(changes)
      .where(
        and(eq(changes.entityId, us?.id as string), eq(changes.op, "delete")),
      );
    expect(removed).toEqual([{ entity: "calendar" }]);

    // 知らない国や地域と重複は受け付けない。
    expect((await put({ regions: ["xx"], language: "ja" })).status).toBe(400);
    expect((await put({ regions: ["jp", "jp"], language: "ja" })).status).toBe(
      400,
    );
  });

  it("言語を変えると、同じカレンダーのまま取得し直す", async () => {
    const [before] = await holidayCalendars();
    feeds.set(
      urlOf("jp", "en"),
      feed([
        ["2026-11-23", "Labor Thanksgiving Day"],
        ["2027-01-01", "New Year's Day"],
      ]),
    );
    await put({ regions: ["jp"], language: "en" });
    const [after] = await holidayCalendars();
    expect(after).toMatchObject({
      id: before?.id,
      name: "Holidays in Japan",
      url: urlOf("jp", "en"),
    });
    const rows = await eventsOf(after?.id as string);
    expect(rows).toContain("2026-11-23 Labor Thanksgiving Day");
    expect(rows).toContain("2000-01-01 New Year's Day");
    expect(rows.some((row) => row.endsWith("元日"))).toBe(false);
    // 手元でも 2 秒ほどかかり、遅い環境 (CI) では既定の 5 秒に収まらないことがある。
  }, 30_000);

  it("すべて外すと祝日を出さず、作り直さない", async () => {
    await put({ regions: [], language: "ja" });
    expect(await holidayCalendars()).toEqual([]);
    await ensureHolidays(db, userId);
    expect(await holidayCalendars()).toEqual([]);
  });

  it("以前の「日本の祝日」を引き継ぎ、取得できるまで予定を残す", async () => {
    const [legacy] = await db
      .insert(calendars)
      .values({
        userId: legacyUserId,
        source: "holidays",
        name: "日本の祝日",
        color: "#f43f5e",
        timeZone: "Asia/Tokyo",
        readOnly: true,
        etag: "cao-2027-11-23+rules-1/2026",
        lastSyncedAt: new Date("2026-11-01T00:00:00Z"),
        visible: false,
      })
      .returning({ id: calendars.id });
    await db.insert(events).values({
      userId: legacyUserId,
      calendarId: legacy?.id as string,
      uid: "2026-11-23@holidays.orbit.lunaproject.jp",
      summary: "勤労感謝の日",
      allDay: true,
      startDate: "2026-11-23",
      endDate: "2026-11-24",
      raw: "2026-11-23 勤労感謝の日",
    });
    expect(await ensureHolidays(db, legacyUserId)).toBe(true);
    const [adopted] = await holidayCalendars(legacyUserId);
    // 同じカレンダー (表示の設定もそのまま) を、日本のカレンダーとして使う。
    expect(adopted).toMatchObject({
      id: legacy?.id,
      remoteId: "jp",
      url: urlOf("jp"),
      visible: false,
      etag: null,
      lastSyncedAt: null,
    });
    expect(await eventsOf(legacy?.id as string)).toEqual([
      "2026-11-23 勤労感謝の日",
    ]);
    expect(await ensureHolidays(db, legacyUserId)).toBe(false);
  });

  it("アカウントの祝日の国や地域を設定に足す (保存していなければ日本を残す)", async () => {
    const [user] = await db
      .insert(users)
      .values({ email: "accounts@example.com", name: "accounts" })
      .returning({ id: users.id });
    const id = user?.id as string;
    expect(
      await adoptAccountHolidayRegions(
        db,
        id,
        ["us", "jp", "us"],
        recordHolidayChanges,
      ),
    ).toBe(true);
    const [row] = await db
      .select({ calendarHolidays: userSettings.calendarHolidays })
      .from(userSettings)
      .where(eq(userSettings.userId, id));
    expect(row?.calendarHolidays).toEqual({
      regions: ["jp", "us"],
      language: "ja",
      observances: false,
      fromAccounts: ["us", "jp"],
    });
    // Orbit の祝日のカレンダーも、その場で作る (取得は worker の次の確認)。
    expect((await holidayCalendars(id)).map((c) => c.remoteId)).toEqual([
      "jp",
      "us",
    ]);
    // 取り込み済みなら何もしない。
    expect(
      await adoptAccountHolidayRegions(db, id, ["us"], recordHolidayChanges),
    ).toBe(false);
  });

  it("設定から外した国や地域は足し直さない (保存しても取り込み済みは残る)", async () => {
    expect(
      await adoptAccountHolidayRegions(
        db,
        userId,
        ["kr"],
        recordHolidayChanges,
      ),
    ).toBe(true);
    const before = await (await app.request("/settings")).json();
    expect(before.calendarHolidays.regions).toContain("kr");
    // 利用者が韓国を外す。
    const regions = (before.calendarHolidays.regions as string[]).filter(
      (region) => region !== "kr",
    );
    const saved = await put({ regions, language: "ja" });
    expect(saved.status).toBe(200);
    const [row] = await db
      .select({ calendarHolidays: userSettings.calendarHolidays })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    expect(row?.calendarHolidays).toMatchObject({
      regions,
      fromAccounts: ["kr"],
    });
    expect(
      await adoptAccountHolidayRegions(
        db,
        userId,
        ["kr"],
        recordHolidayChanges,
      ),
    ).toBe(false);
    expect((await holidayCalendars()).map((c) => c.remoteId)).not.toContain(
      "kr",
    );
  });
});
