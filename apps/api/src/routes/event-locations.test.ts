/**
 * 予定の場所の候補 (GET /v1/calendars/locations) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { calendars, createDb, type Database, events, users } from "@orbit/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import {
  type EventLocationRow,
  eventLocationRoutes,
} from "./event-locations.js";

const adminUrl = process.env.DATABASE_URL;
const DAY = 86_400_000;

describe.skipIf(!adminUrl)("予定の場所の候補", () => {
  const dbName = `mail_locations_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let app: Hono<AppEnv>;

  const list = async (query = ""): Promise<EventLocationRow[]> => {
    const response = await app.request(`/locations${query}`);
    expect(response.status).toBe(200);
    return ((await response.json()) as { locations: EventLocationRow[] })
      .locations;
  };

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
    const [other] = await db
      .insert(users)
      .values({ email: "other@example.com", name: "other" })
      .returning({ id: users.id });
    if (!user || !other) throw new Error("利用者を作れませんでした。");

    const addCalendar = async (
      userId: string,
      source: "local" | "ics" | "holidays",
    ) => {
      const [row] = await db
        .insert(calendars)
        .values({ userId, source, name: source })
        .returning({ id: calendars.id });
      if (!row) throw new Error("カレンダーを作れませんでした。");
      return row.id;
    };
    const mine = await addCalendar(user.id, "local");
    const subscribed = await addCalendar(user.id, "ics");
    const theirs = await addCalendar(other.id, "local");

    const now = Date.now();
    const add = async (
      calendarId: string,
      userId: string,
      location: string | null,
      daysAgo: number,
      extra: Partial<typeof events.$inferInsert> = {},
    ) => {
      const [row] = await db
        .insert(events)
        .values({
          userId,
          calendarId,
          uid: randomUUID(),
          location,
          startAt: new Date(now - daysAgo * DAY),
          endAt: new Date(now - daysAgo * DAY + 3_600_000),
          ...extra,
        })
        .returning({ id: events.id, uid: events.uid });
      if (!row) throw new Error("予定を作れませんでした。");
      return row;
    };

    // よく使う場所 (3 回)。書き方が違うものは 1 つにまとめる。
    await add(mine, user.id, "本社 会議室A", 1);
    await add(mine, user.id, "本社 会議室a", 10);
    await add(mine, user.id, " 本社 会議室A ", 20);
    // 1 回だけの場所。
    await add(mine, user.id, "渋谷駅", 2);
    // 古い場所は、回数が同じでも後ろ。
    await add(mine, user.id, "新宿駅", 900);
    // 取り消した予定、URL だけの場所、空の場所は出さない。
    await add(mine, user.id, "キャンセルした店", 1, { status: "cancelled" });
    await add(mine, user.id, "https://meet.example.com/abc-defg", 1);
    await add(mine, user.id, "   ", 1);
    await add(mine, user.id, null, 1);
    // 購読しているカレンダーと、他の利用者の予定は出さない。
    await add(subscribed, user.id, "購読の会場", 1);
    await add(theirs, other.id, "他人の場所", 1);
    // 繰り返しの予定の例外は、原本と同じ場所なら数えない。
    const parent = await add(mine, user.id, "毎週のジム", 3, {
      rrule: "FREQ=WEEKLY",
    });
    await add(mine, user.id, "毎週のジム", 4, {
      uid: parent.uid,
      parentId: parent.id,
      recurrenceId: new Date(now - 4 * DAY).toISOString(),
    });

    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: user.id, email: "owner@example.com", name: "owner" });
      await next();
    });
    app.route("/locations", eventLocationRoutes({ db }));
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
  });

  it("よく使う・最近使った場所から並べ、自分で入れた場所だけを返す", async () => {
    const locations = await list();
    expect(locations.map((row) => row.location)).toEqual([
      "本社 会議室A",
      "渋谷駅",
      "毎週のジム",
      "新宿駅",
    ]);
    expect(locations[0]?.count).toBe(3);
    expect(locations.find((row) => row.location === "毎週のジム")?.count).toBe(
      1,
    );
  });

  it("入力した語で絞り込む", async () => {
    expect((await list("?q=駅")).map((row) => row.location)).toEqual([
      "渋谷駅",
      "新宿駅",
    ]);
    expect(await list("?q=%25")).toEqual([]);
  });
});
