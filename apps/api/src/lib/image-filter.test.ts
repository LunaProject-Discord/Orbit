/**
 * 本文の外部の画像とフィルタリングリストの照合。規則の当たり方は DB なしで、
 * DB のリストの読み込み (作り直し) は実際の PostgreSQL で確かめる (DATABASE_URL が無ければ実行しない)。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDb, type Database, imageFilterLists } from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildFilterEngine,
  createImageFilter,
  isBlockedImage,
} from "./image-filter.js";

const adminUrl = process.env.DATABASE_URL;

const LIST = [
  "[Adblock Plus 2.0]",
  "! Title: Test",
  "||tracker.example^",
  "/pixel.gif?",
  "@@||tracker.example/allowed/",
  "||third.example^$third-party",
  "||scripts.example^$script",
  "||shop-cdn.example^$domain=shop.example",
  "##.ad-banner",
  "example.com##.tracker",
].join("\n");

describe("リストの規則との照合", () => {
  const engine = buildFilterEngine(LIST);
  const blocked = (url: string) => isBlockedImage(engine, url);

  it("ホストの規則 (||host^) は、そのホストとサブドメインに当たる", () => {
    expect(blocked("https://tracker.example/open.gif?id=1")).toBe(true);
    expect(blocked("https://img.tracker.example/a.png")).toBe(true);
    expect(blocked("https://nottracker.example/a.png")).toBe(false);
    expect(blocked("https://tracker.example.org/a.png")).toBe(false);
  });

  it("パスの規則 (/pixel.gif?) は、どのホストでも当たる", () => {
    expect(blocked("https://cdn.example/t/pixel.gif?u=42")).toBe(true);
    expect(blocked("https://cdn.example/t/pixel.gif")).toBe(false);
    expect(blocked("https://cdn.example/logo.png")).toBe(false);
  });

  it("例外の規則 (@@) を尊重する", () => {
    expect(blocked("https://tracker.example/allowed/logo.png")).toBe(false);
  });

  it("画像はメールとは無関係な第三者からの読み込みとして扱う", () => {
    expect(blocked("https://third.example/banner.png")).toBe(true);
    // スクリプトだけの規則や、特定のサイトの上でだけ効く規則は当たらない。
    expect(blocked("https://scripts.example/a.png")).toBe(false);
    expect(blocked("https://shop-cdn.example/a.png")).toBe(false);
  });
});

describe("照合の失敗", () => {
  it("DB を読めなくても例外にせず、照合なしの結果を返す", async () => {
    const broken = {
      select: () => {
        throw new Error("db down");
      },
    } as unknown as Database;
    const filter = createImageFilter(broken, { recheckMs: 0, log: () => {} });
    expect(
      await filter.checkImages('<img src="https://tracker.example/a.gif">'),
    ).toEqual({
      listAt: null,
      blocked: [],
    });
  });
});

describe.skipIf(!adminUrl)("DB のリストからの照合", () => {
  const dbName = `mail_imgcheck_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;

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

  const html = [
    '<img src="https://tracker.example/open.gif?id=1" width="1" height="1">',
    "<img src='https://news.example/hero.jpg'>",
    '<div style="background:url(&quot;https://cdn.example/pixel.gif?u=1&quot;)"></div>',
    '<img src="cid:logo@example">',
  ].join("");

  it("リストがまだ無ければ listAt は null、blocked は空", async () => {
    const filter = createImageFilter(db, { recheckMs: 0 });
    expect(await filter.checkImages(html)).toEqual({
      listAt: null,
      blocked: [],
    });
    // 行はあっても、まだ取得できていない。
    await db
      .insert(imageFilterLists)
      .values({ url: "https://lists.example/a.txt" });
    expect(await filter.checkImages(html)).toEqual({
      listAt: null,
      blocked: [],
    });
  });

  it("リストに当たった画像の URL を返し、取得日時が変わったら作り直す", async () => {
    const filter = createImageFilter(db, { recheckMs: 0 });
    const fetchedAt = new Date("2026-12-01T00:00:00Z");
    await db
      .update(imageFilterLists)
      .set({ content: "[Adblock]\n||tracker.example^\n", fetchedAt })
      .where(eq(imageFilterLists.url, "https://lists.example/a.txt"));
    expect(await filter.checkImages(html)).toEqual({
      listAt: fetchedAt.toISOString(),
      blocked: ["https://tracker.example/open.gif?id=1"],
    });

    const later = new Date("2026-12-02T00:00:00Z");
    await db
      .update(imageFilterLists)
      .set({
        content: "[Adblock]\n||tracker.example^\n/pixel.gif?\n",
        fetchedAt: later,
      })
      .where(eq(imageFilterLists.url, "https://lists.example/a.txt"));
    expect(await filter.checkImages(html)).toEqual({
      listAt: later.toISOString(),
      blocked: [
        "https://tracker.example/open.gif?id=1",
        "https://cdn.example/pixel.gif?u=1",
      ],
    });
  });

  it("確かめる間隔のあいだは DB を見に行かない", async () => {
    const filter = createImageFilter(db, { recheckMs: 60_000 });
    const before = await filter.checkImages(html);
    await db
      .update(imageFilterLists)
      .set({
        content: "[Adblock]\n||news.example^\n",
        fetchedAt: new Date("2026-12-03T00:00:00Z"),
      })
      .where(eq(imageFilterLists.url, "https://lists.example/a.txt"));
    expect(await filter.checkImages(html)).toEqual(before);
    // 新しく作った仕組みは、いまのリストを使う。
    expect(
      (await createImageFilter(db, { recheckMs: 0 }).checkImages(html)).blocked,
    ).toEqual(["https://news.example/hero.jpg"]);
  });
});
