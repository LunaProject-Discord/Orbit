/**
 * デスクトップ版を使っている間のスマホの通知 (/v1/presence、/v1/settings/desktop-quiet) を、実際の PostgreSQL で確かめる。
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
import { presenceRoutes } from "./presence.js";
import { settingsRoutes } from "./settings.js";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("デスクトップ版を使っている間のスマホの通知", () => {
  const dbName = `orbit_presence_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let app: Hono<AppEnv>;
  let clock = Date.UTC(2026, 11, 6, 12, 0, 0);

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
    app.route("/presence", presenceRoutes({ db, now: () => clock }));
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

  const json = (path: string, method: string, body: unknown) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const quiet = async () =>
    (await (await app.request("/presence/mobile-quiet")).json()).quiet;

  it("知らせが無ければ止めない", async () => {
    expect(await quiet()).toBe(false);
  });

  it("最後の操作から標準の 5 分は止め、たてば送る", async () => {
    expect(
      (await (await app.request("/settings")).json()).desktopQuietMinutes,
    ).toBe(5);
    const res = await json("/presence/desktop", "POST", { idleSeconds: 30 });
    expect(res.status).toBe(204);
    expect(await quiet()).toBe(true);
    clock += 4 * 60_000;
    expect(await quiet()).toBe(true);
    clock += 60_000;
    expect(await quiet()).toBe(false);
  });

  it("前より古い操作の知らせでは、時刻を戻さない", async () => {
    await json("/presence/desktop", "POST", { idleSeconds: 0 });
    await json("/presence/desktop", "POST", { idleSeconds: 3600 });
    expect(await quiet()).toBe(true);
  });

  it("止める時間を変えられ、0 (オフ) なら止めない", async () => {
    await json("/presence/desktop", "POST", { idleSeconds: 0 });
    clock += 2 * 60_000;
    expect(
      (await json("/settings/desktop-quiet", "PUT", { minutes: 1 })).status,
    ).toBe(200);
    expect(await quiet()).toBe(false);
    expect(
      (await json("/settings/desktop-quiet", "PUT", { minutes: 0 })).status,
    ).toBe(200);
    await json("/presence/desktop", "POST", { idleSeconds: 0 });
    expect(await quiet()).toBe(false);
    expect(
      (await (await app.request("/settings")).json()).desktopQuietMinutes,
    ).toBe(0);
  });

  it("選べない値は受け付けない", async () => {
    expect(
      (await json("/settings/desktop-quiet", "PUT", { minutes: 7 })).status,
    ).toBe(400);
    expect(
      (await json("/presence/desktop", "POST", { idleSeconds: -1 })).status,
    ).toBe(400);
  });
});
