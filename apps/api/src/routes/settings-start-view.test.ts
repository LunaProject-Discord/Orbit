/**
 * カレンダーを開いたときの表示 (/v1/settings/calendar-start-view) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDb, type Database, users } from "@orbit/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { settingsRoutes } from "./settings.js";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("カレンダーを開いたときの表示", () => {
  const dbName = `orbit_startview_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let app: Hono<AppEnv>;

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
    if (!user) throw new Error("利用者を作れませんでした。");
    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: user.id, email: "owner@example.com", name: "owner" });
      await next();
    });
    app.route("/settings", settingsRoutes({ db, allowPrivateMailHosts: true }));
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

  const put = (body: unknown) =>
    app.request("/settings/calendar-start-view", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("保存していなければ null、保存すればどの端末でも同じ値を返す", async () => {
    expect(
      (await (await app.request("/settings")).json()).calendarStartView,
    ).toBe(null);
    const saved = await put({ wide: "month", narrow: "agenda" });
    expect(saved.status).toBe(200);
    expect(
      (await (await app.request("/settings")).json()).calendarStartView,
    ).toEqual({ wide: "month", narrow: "agenda" });
  });

  it("その画面に無い表示は受け付けない", async () => {
    expect((await put({ wide: "3day", narrow: "week" })).status).toBe(400);
  });
});
