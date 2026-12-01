/**
 * なりすましの判定に使う組織の一覧の状態 (/v1/sender-brands) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BUILTIN_BRAND_LIST, type SenderBrandListStatus } from "@orbit/core";
import {
  createDb,
  type Database,
  senderBrandLists,
  senderBrandState,
} from "@orbit/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { senderBrandRoutes } from "./sender-brands.js";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("組織の一覧の状態", () => {
  const dbName = `orbit_brand_status_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let app: Hono<AppEnv>;

  const status = async () => {
    const response = await app.request("/sender-brands");
    expect(response.status).toBe(200);
    return (await response.json()) as SenderBrandListStatus;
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
    app = new Hono<AppEnv>();
    app.route("/sender-brands", senderBrandRoutes({ db }));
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

  it("worker がまだ記録していなければ、組み込みの一覧として返す", async () => {
    expect(await status()).toEqual({
      source: "builtin",
      count: BUILTIN_BRAND_LIST.brands.length,
      learned: 0,
      updates: false,
      fetchedAt: null,
      checkedAt: null,
      lastError: null,
    });
  });

  it("取得した一覧の数と日時、取得できていない理由を返す (一覧の中身は返さない)", async () => {
    const brands = [
      { label: "Shop", names: ["shop"], domains: ["shop.example.com"] },
    ];
    const fetchedAt = new Date("2026-12-01T00:00:00Z");
    const checkedAt = new Date("2026-12-02T00:00:00Z");
    await db.insert(senderBrandLists).values({
      url: "https://lists.example/brands.json",
      brands,
      revision: 2,
      fetchedAt,
      checkedAt,
      lastError: "接続できませんでした。",
    });
    await db.insert(senderBrandState).values({
      source: "fetched",
      revision: 2,
      brandCount: 3,
      learnedCount: 2,
      appliedBrands: brands,
    });
    expect(await status()).toEqual({
      source: "fetched",
      // count は自動で足した組織 (learned) を含む。
      count: 3,
      learned: 2,
      updates: true,
      fetchedAt: fetchedAt.toISOString(),
      checkedAt: checkedAt.toISOString(),
      lastError: "接続できませんでした。",
    });
  });
});
