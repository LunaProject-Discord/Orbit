/**
 * 差出人のアイコンのキャッシュ (sender_icons) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDb, type Database } from "@orbit/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createSenderIconService,
  expireIconsOnNewBuild,
  type FetchBytes,
  type IconDeps,
  REFRESH_MIN_AGE_MS,
} from "./sender-icons.js";

const adminUrl = process.env.DATABASE_URL;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

describe.skipIf(!adminUrl)("差出人のアイコンのキャッシュ", () => {
  const dbName = `mail_sender_icons_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client | undefined;
  let db: Database;
  let pool: pg.Pool | undefined;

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
  });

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

  it("更新 (refresh) では、1 時間より古ければ期限内でも取り直す", async () => {
    let time = Date.parse("2026-11-27T00:00:00Z");
    let requests = 0;
    const fetchBytes: FetchBytes = async (url) => {
      if (!url.endsWith("/favicon.ico")) return null;
      requests++;
      return { contentType: "image/png", body: PNG, url };
    };
    const deps: IconDeps = {
      fetchBytes,
      resolveTxt: async () => [],
    };
    const service = createSenderIconService(db, deps, () => time);
    const find = (refresh: boolean) =>
      service.find("info@shop.example.com", ["favicon"], { refresh });

    expect((await find(false))?.source).toBe("favicon");
    expect(requests).toBe(1);
    // 期限内なら、通常は覚えているものを使う。
    time += REFRESH_MIN_AGE_MS + 1;
    await find(false);
    expect(requests).toBe(1);
    // 更新なら取り直す。
    await find(true);
    expect(requests).toBe(2);
    // 取り直したばかりなら、更新を続けて押されても取り直さない。
    time += 60_000;
    await find(true);
    expect(requests).toBe(2);
  });

  it("版が変わったら (デプロイしたら)、覚えているアイコンを期限切れにして取り直す", async () => {
    const time = Date.parse("2026-11-29T00:00:00Z");
    let requests = 0;
    const deps: IconDeps = {
      fetchBytes: async (url) => {
        if (!url.endsWith("/favicon.ico")) return null;
        requests++;
        return { contentType: "image/png", body: PNG, url };
      },
      resolveTxt: async () => [],
    };
    const service = createSenderIconService(db, deps, () => time);
    const find = () => service.find("info@deploy.example.org", ["favicon"]);
    await find();
    expect(requests).toBe(1);
    expect(await expireIconsOnNewBuild(db, "1.0.0+aaa", () => time)).toBe(true);
    await find();
    expect(requests).toBe(2);
    // 同じ版で起動し直しただけなら取り直さない。
    expect(await expireIconsOnNewBuild(db, "1.0.0+aaa", () => time)).toBe(
      false,
    );
    await find();
    expect(requests).toBe(2);
    // 手元の開発 (版なし) では何もしない。
    expect(await expireIconsOnNewBuild(db, null, () => time)).toBe(false);
  });

  it("BIMI の先読み (prefetchBimi) は、証明書の無いロゴも探して覚え、古ければ取り直す", async () => {
    let time = Date.parse("2026-11-30T00:00:00Z");
    let logoRequests = 0;
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
    const deps: IconDeps = {
      fetchBytes: async (url) => {
        if (url !== "https://logo.prefetch.example.net/logo.svg") return null;
        logoRequests++;
        return { contentType: "image/svg+xml", body: Buffer.from(svg), url };
      },
      resolveTxt: async (name) =>
        name === "default._bimi.prefetch.example.net"
          ? [["v=BIMI1; l=https://logo.prefetch.example.net/logo.svg"]]
          : [],
    };
    const service = createSenderIconService(db, deps, () => time);
    expect(await service.prefetchBimi("prefetch.example.net")).toBe(
      "bimi-logo",
    );
    expect(logoRequests).toBe(1);
    // 表示するときは覚えたものを使う。
    expect(
      (await service.find("news@prefetch.example.net", ["bimi", "bimi-logo"]))
        ?.source,
    ).toBe("bimi-logo");
    expect(logoRequests).toBe(1);
    // 取ったばかりなら先読みでも取り直さない。古くなったら取り直す。
    await service.prefetchBimi("prefetch.example.net");
    expect(logoRequests).toBe(1);
    time += REFRESH_MIN_AGE_MS + 1;
    await service.prefetchBimi("prefetch.example.net");
    expect(logoRequests).toBe(2);
  });

  it("まとめて探す (findCached) は覚えているものだけを使い、外部へは取りに行かない", async () => {
    let time = Date.parse("2026-12-07T00:00:00Z");
    let requests = 0;
    const deps: IconDeps = {
      fetchBytes: async (url) => {
        requests++;
        if (url !== "https://found.example/favicon.ico") return null;
        return { contentType: "image/png", body: PNG, url };
      },
      resolveTxt: async () => [],
    };
    const service = createSenderIconService(db, deps, () => time);
    await service.find("a@found.example", ["favicon"]);
    await service.find("a@missing.example", ["favicon"]);
    const fetched = requests;
    const items = [
      { address: "b@found.example", sources: ["favicon" as const] },
      { address: "b@missing.example", sources: ["favicon" as const] },
      { address: "b@never.example", sources: ["favicon" as const] },
      // 個人向けのドメインのファビコンは探さないので、見つからないと分かる。
      { address: "b@gmail.com", sources: ["favicon" as const] },
    ];
    const found = await service.findCached(items);
    expect(requests).toBe(fetched);
    expect(found[0]).toMatchObject({
      source: "favicon",
      contentType: "image/png",
    });
    expect(found.slice(1)).toEqual([null, "unknown", null]);
    // 期限が切れたものは分からない (端末が 1 件ずつ取りに行く)。
    time += 8 * 24 * 60 * 60 * 1000;
    expect(await service.findCached(items.slice(0, 2))).toEqual([
      "unknown",
      "unknown",
    ]);
  });
});
