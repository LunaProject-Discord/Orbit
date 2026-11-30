/**
 * BIMI のロゴの先読み (bimi-prefetch.ts) の対象の選び方を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { SENDER_CHECK_VERSION } from "@orbit/core";
import {
  accounts,
  createDb,
  type Database,
  messages,
  senderIcons,
  users,
} from "@orbit/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bimiPrefetchDomains, prefetchBimiOnce } from "./bimi-prefetch.js";

const NOW = Date.UTC(2026, 10, 30, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("BIMI のロゴの先読み", () => {
  const dbName = `mail_bimi_prefetch_${randomUUID().replaceAll("-", "")}`;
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
    const [user] = await db
      .insert(users)
      .values({ name: "先読み", email: "prefetch@example.com" })
      .returning({ id: users.id });
    const [account] = await db
      .insert(accounts)
      .values({
        userId: user?.id as string,
        email: "me@example.com",
        provider: "generic",
        authType: "password",
        username: "me@example.com",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    const verified = {
      verified: true,
      warnings: [],
      claimed: null,
      version: SENDER_CHECK_VERSION,
    };
    const seeds: {
      from: string;
      check: unknown;
      age?: number;
      count?: number;
    }[] = [
      // よく来る相手 (3 通)。
      { from: "news@frequent.example", check: verified, count: 3 },
      { from: "hello@new.example", check: verified },
      { from: "a@cached.example", check: verified },
      { from: "a@expiring.example", check: verified },
      { from: "a@logo-expiring.example", check: verified },
      // 対象にしないもの: 注意がある、確かめられていない、古い決まり、古いメール。
      {
        from: "a@warned.example",
        check: { ...verified, warnings: ["name_mismatch"] },
      },
      { from: "a@unverified.example", check: { ...verified, verified: false } },
      { from: "a@old-version.example", check: { ...verified, version: 1 } },
      { from: "a@old-mail.example", check: verified, age: 40 * DAY },
    ];
    for (const seed of seeds) {
      for (let i = 0; i < (seed.count ?? 1); i++) {
        await db.insert(messages).values({
          accountId: account?.id as string,
          threadKey: randomUUID(),
          subject: "テスト",
          from: [{ address: seed.from }],
          to: [{ address: "me@example.com" }],
          receivedAt: new Date(NOW - (seed.age ?? DAY)),
          snippet: "",
          senderCheck: seed.check as never,
        });
      }
    }
    const icon = (key: string, expires: number, data: Buffer | null) => ({
      key,
      contentType: data ? "image/svg+xml" : null,
      data,
      fetchedAt: new Date(NOW - DAY),
      expiresAt: new Date(expires),
    });
    const svg = Buffer.from("<svg/>");
    await db.insert(senderIcons).values([
      // ロゴがあり、期限まで十分ある。
      icon("bimi-mark:cached.example", NOW + 10 * 60 * 60 * 1000, svg),
      // ロゴはあるが、期限が 1 時間後。
      icon("bimi-mark:expiring.example", NOW + 60 * 60 * 1000, svg),
      // 証明書付きのロゴは無く、証明書の無いロゴの期限が近い。
      icon("bimi-mark:logo-expiring.example", NOW + 2 * DAY, null),
      icon("bimi-logo:logo-expiring.example", NOW + 30 * 60 * 1000, svg),
      // よく来る相手も期限が近い。
      icon("bimi-mark:frequent.example", NOW + 60 * 60 * 1000, svg),
    ]);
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

  it("確かめられた最近の差出人のうち、まだ覚えていない・期限が近いドメインを選ぶ", async () => {
    const domains = await bimiPrefetchDomains(db, { now: NOW });
    // まだ覚えていない相手が先、次に届いた数の多い順 (同じ数ならドメイン名の順)。
    expect(domains).toEqual([
      "new.example",
      "frequent.example",
      "expiring.example",
      "logo-expiring.example",
    ]);
  });

  it("1 回に選ぶ数を limit で抑える", async () => {
    expect(await bimiPrefetchDomains(db, { now: NOW, limit: 2 })).toEqual([
      "new.example",
      "frequent.example",
    ]);
  });

  it("選んだドメインを順に取りに行き、失敗しても次へ進む", async () => {
    const called: string[] = [];
    const count = await prefetchBimiOnce(
      db,
      {
        async prefetchBimi(domain) {
          called.push(domain);
          if (domain === "new.example") throw new Error("失敗");
          return null;
        },
      },
      NOW,
    );
    expect(count).toBe(4);
    expect(called).toEqual([
      "new.example",
      "frequent.example",
      "expiring.example",
      "logo-expiring.example",
    ]);
  });
});
