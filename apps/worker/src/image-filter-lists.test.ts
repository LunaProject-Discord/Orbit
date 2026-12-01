/**
 * メール本文の外部の画像の判定に使うフィルタリングリストの取得 (packages/db の
 * image-filter-lists.ts) を、実際の PostgreSQL で確かめる。DATABASE_URL が無い環境では実行しない。
 * 取得は fetch を差し替えて行う (配布元へは接続しない)。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DEFAULT_IMAGE_FILTER_LISTS } from "@orbit/core";
import {
  countFilterRules,
  createDb,
  type Database,
  filterListTitle,
  IMAGE_FILTER_REFRESH_SECONDS,
  IMAGE_FILTER_RETRY_SECONDS,
  imageFilterLists,
  loadImageFilterListUrls,
  looksLikeFilterList,
  refreshDueImageFilterLists,
} from "@orbit/db";
import { asc, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const adminUrl = process.env.DATABASE_URL;

const LIST_A = "https://lists.example/a.txt";
const LIST_B = "https://lists.example/b.txt";

const list = (title: string, rules: string[]) =>
  [
    "[Adblock Plus 2.0]",
    `! Title: ${title}`,
    "! Expires: 1 days",
    "",
    ...rules,
  ].join("\n");

describe("フィルタリングリストの形の確認", () => {
  it("Adblock 形式らしいものだけを受け入れる", () => {
    expect(looksLikeFilterList(list("A", ["||tracker.example^"]))).toBe(true);
    // 見出しが無くても、注釈の行があればよい。
    expect(looksLikeFilterList("! comment\n||tracker.example^\n")).toBe(true);
    expect(looksLikeFilterList("﻿[Adblock]\n/pixel.gif?\n")).toBe(true);
    // HTML のエラーページ、空、規則の無いもの、注釈の無いただの文字は受け入れない。
    expect(
      looksLikeFilterList("<!DOCTYPE html><html><body>Error</body></html>"),
    ).toBe(false);
    expect(looksLikeFilterList("")).toBe(false);
    expect(looksLikeFilterList("[Adblock Plus 2.0]\n! Title: x\n")).toBe(false);
    expect(looksLikeFilterList("hello\nworld\n")).toBe(false);
  });

  it("見出しと規則の数を読む", () => {
    const text = list("EasyPrivacy", ["||a.example^", "", "! x", "/b.gif?"]);
    expect(filterListTitle(text)).toBe("EasyPrivacy");
    expect(filterListTitle("||a.example^")).toBeNull();
    expect(countFilterRules(text)).toBe(2);
  });

  it("IMAGE_FILTER_LISTS を読む (未設定なら標準、空なら取得しない)", () => {
    expect(loadImageFilterListUrls({})).toEqual([
      ...DEFAULT_IMAGE_FILTER_LISTS,
    ]);
    expect(loadImageFilterListUrls({ IMAGE_FILTER_LISTS: "" })).toEqual([]);
    expect(loadImageFilterListUrls({ IMAGE_FILTER_LISTS: " , " })).toEqual([]);
    expect(
      loadImageFilterListUrls({
        IMAGE_FILTER_LISTS: ` ${LIST_A}, ${LIST_B} ,${LIST_A}`,
      }),
    ).toEqual([LIST_A, LIST_B]);
    expect(() =>
      loadImageFilterListUrls({ IMAGE_FILTER_LISTS: "ftp://x.example/a" }),
    ).toThrow(/IMAGE_FILTER_LISTS/);
    expect(() =>
      loadImageFilterListUrls({ IMAGE_FILTER_LISTS: "not a url" }),
    ).toThrow(/IMAGE_FILTER_LISTS/);
  });
});

describe.skipIf(!adminUrl)("フィルタリングリストの取得", () => {
  const dbName = `mail_imgfilter_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;

  /** URL ごとの応答を返す関数。無い URL は 404。 */
  const responders = new Map<string, (headers: Headers) => Response>();
  const requests: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    requests.push({ url, headers });
    const respond = responders.get(url);
    if (!respond) return new Response("not found", { status: 404 });
    return respond(headers);
  }) as typeof fetch;

  const rows = () =>
    db.select().from(imageFilterLists).orderBy(asc(imageFilterLists.url));
  const rowOf = async (url: string) =>
    (
      await db
        .select()
        .from(imageFilterLists)
        .where(eq(imageFilterLists.url, url))
    )[0];
  const refresh = (now: Date, urls = [LIST_A]) =>
    refreshDueImageFilterLists(db, { urls, fetchImpl, now, log: () => {} });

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
        new URL("../../../packages/db/drizzle", import.meta.url),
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

  it("取得して保存し、1 日後まで取り直さない。304 なら確認日時だけ進める", async () => {
    const first = new Date("2026-12-01T00:00:00Z");
    responders.set(
      LIST_A,
      () =>
        new Response(list("Test List", ["||tracker.example^", "/pixel.gif?"]), {
          headers: {
            "content-type": "text/plain",
            etag: '"v1"',
            "last-modified": "Tue, 01 Dec 2026 00:00:00 GMT",
          },
        }),
    );
    expect(await refresh(first)).toBe(1);
    const saved = await rowOf(LIST_A);
    expect(saved).toMatchObject({
      title: "Test List",
      rules: 2,
      etag: '"v1"',
      lastModified: "Tue, 01 Dec 2026 00:00:00 GMT",
      fetchedAt: first,
      checkedAt: first,
      nextCheckAt: new Date(
        first.getTime() + IMAGE_FILTER_REFRESH_SECONDS * 1000,
      ),
      lastError: null,
      failingSince: null,
    });
    expect(saved?.content).toContain("||tracker.example^");
    // 最初は条件を付けない。
    expect(requests.at(-1)?.headers.get("if-none-match")).toBeNull();

    // 時期が来るまでは取得しない。
    requests.length = 0;
    expect(await refresh(new Date(first.getTime() + 3600_000))).toBe(0);
    expect(requests).toEqual([]);

    // 1 日後。変わっていなければ (304)、内容と取得日時はそのままで、確認日時だけ進む。
    const second = new Date(
      first.getTime() + IMAGE_FILTER_REFRESH_SECONDS * 1000,
    );
    responders.set(LIST_A, (headers) =>
      headers.get("if-none-match") === '"v1"'
        ? new Response(null, { status: 304 })
        : new Response("unexpected", { status: 500 }),
    );
    expect(await refresh(second)).toBe(1);
    expect(requests.at(-1)?.headers.get("if-none-match")).toBe('"v1"');
    expect(requests.at(-1)?.headers.get("if-modified-since")).toBe(
      "Tue, 01 Dec 2026 00:00:00 GMT",
    );
    expect(await rowOf(LIST_A)).toMatchObject({
      content: saved?.content,
      fetchedAt: first,
      checkedAt: second,
      nextCheckAt: new Date(
        second.getTime() + IMAGE_FILTER_REFRESH_SECONDS * 1000,
      ),
    });
  });

  it("取得できなければ前回の内容を残し、1 時間後にやり直す。形式の違う応答は保存しない", async () => {
    const before = await rowOf(LIST_A);
    const start = before?.nextCheckAt as Date;
    // HTML のエラーページ (200)。
    responders.set(
      LIST_A,
      () =>
        new Response("<!DOCTYPE html><html><body>Maintenance</body></html>", {
          headers: { "content-type": "text/html" },
        }),
    );
    expect(await refresh(start)).toBe(1);
    const failed = await rowOf(LIST_A);
    expect(failed).toMatchObject({
      content: before?.content,
      title: "Test List",
      rules: 2,
      etag: '"v1"',
      fetchedAt: before?.fetchedAt,
      checkedAt: start,
      nextCheckAt: new Date(
        start.getTime() + IMAGE_FILTER_RETRY_SECONDS * 1000,
      ),
      failingSince: start,
      lastError: "フィルタリングリストの形式ではありません。",
    });

    // 1 時間後も失敗 (HTTP のエラー)。失敗し始めた日時は変わらない。
    const retry = failed?.nextCheckAt as Date;
    responders.set(LIST_A, () => new Response("busy", { status: 503 }));
    expect(await refresh(retry)).toBe(1);
    expect(await rowOf(LIST_A)).toMatchObject({
      content: before?.content,
      failingSince: start,
      lastError: "取得できませんでした (HTTP 503)。",
    });

    // 接続できない。
    const third = new Date(retry.getTime() + IMAGE_FILTER_RETRY_SECONDS * 1000);
    responders.set(LIST_A, () => {
      throw new TypeError("fetch failed");
    });
    expect(await refresh(third)).toBe(1);
    expect((await rowOf(LIST_A))?.lastError).toBe("接続できませんでした。");

    // 大きすぎる応答 (Content-Length で分かるもの)。
    const fourth = new Date(
      third.getTime() + IMAGE_FILTER_RETRY_SECONDS * 1000,
    );
    responders.set(
      LIST_A,
      () =>
        new Response("[Adblock]\n||a.example^\n", {
          headers: { "content-length": String(30 * 1024 * 1024) },
        }),
    );
    expect(await refresh(fourth)).toBe(1);
    expect((await rowOf(LIST_A))?.lastError).toMatch(/大きすぎます/);

    // 取得できたら、失敗の記録を消す。
    const fifth = new Date(
      fourth.getTime() + IMAGE_FILTER_RETRY_SECONDS * 1000,
    );
    responders.set(
      LIST_A,
      () =>
        new Response(list("Test List 2", ["||tracker.example^"]), {
          headers: { etag: '"v2"' },
        }),
    );
    expect(await refresh(fifth)).toBe(1);
    expect(await rowOf(LIST_A)).toMatchObject({
      title: "Test List 2",
      rules: 1,
      etag: '"v2"',
      lastModified: null,
      fetchedAt: fifth,
      failingSince: null,
      lastError: null,
    });
  });

  it("設定から外した URL の行は消し、足した URL は取得する。空にするとすべて消す", async () => {
    const now = new Date("2027-01-01T00:00:00Z");
    responders.set(
      LIST_B,
      () => new Response(list("B", ["/pixel.gif?"]), { status: 200 }),
    );
    await refresh(now, [LIST_A, LIST_B]);
    expect((await rows()).map((row) => row.url)).toEqual([LIST_A, LIST_B]);
    expect((await rowOf(LIST_B))?.title).toBe("B");

    await refresh(now, [LIST_B]);
    expect((await rows()).map((row) => row.url)).toEqual([LIST_B]);

    expect(await refresh(now, [])).toBe(0);
    expect(await rows()).toEqual([]);
  });
});
