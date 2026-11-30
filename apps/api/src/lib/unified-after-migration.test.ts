/**
 * マイグレーション 0060 (統合フォルダに保存済みの after: / since: の日付を 1 日前にする) を、
 * 実際の PostgreSQL で確かめる。書き換えた後の検索の書き方を今の決まり (after: はその日を含まない)
 * で読むと、書き換える前を以前の決まり (その日を含む) で読んだのと同じ条件になること。
 *
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDb, type Database, unifiedFolders, users } from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  parseSearchQuery,
  type SearchLeaf,
  searchLeaves,
} from "./search-query.js";

const adminUrl = process.env.DATABASE_URL;
const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);
const statements = readFileSync(
  `${migrationsFolder}/0060_unified_after_exclusive.sql`,
  "utf8",
)
  .split("--> statement-breakpoint")
  .map((statement) => statement.trim());
const creates = statements.filter((s) => /CREATE FUNCTION/.test(s));
const update = statements.find((s) => /UPDATE "unified_folders"/.test(s));
const drops = statements.filter((s) => s.startsWith("DROP FUNCTION"));

const previousDay = (date: string) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
};

/** 条件の葉の並び。shiftSince のときは、after: / since: の日付を 1 日前にして返す。 */
const leaves = (query: string, shiftSince: boolean) =>
  [...searchLeaves(parseSearchQuery(query).nodes)].map(
    ({ leaf, inverted }): { leaf: SearchLeaf; inverted: boolean } => ({
      leaf:
        shiftSince && leaf.kind === "since"
          ? { ...leaf, date: previousDay(leaf.date) }
          : leaf,
      inverted,
    }),
  );

/** [書き換える前, 書き換えた後]。 */
const CASES: [string, string][] = [
  ["after:2026-11-01", "after:2026-10-31"],
  ["since:2026-01-01", "since:2025-12-31"],
  ["AFTER:2026/3/1", "AFTER:2026-02-28"],
  ["after：2024.03.01 定例", "after：2024-02-29 定例"],
  [
    "from:a after:2026-11-10 before:2026-12-01",
    "from:a after:2026-11-09 before:2026-12-01",
  ],
  [
    "(after:2026-11-01 OR since:2026-05-01) -(after:2026-01-01)",
    "(after:2026-10-31 OR since:2026-04-30) -(after:2025-12-31)",
  ],
  ['after:"2026-11-01"', 'after:"2026-10-31"'],
  ['"after:2026-11-01"', '"after:2026-10-31"'],
  ["定例　after:2026-11-01\tbody:x", "定例　after:2026-10-31\tbody:x"],
  // 日付の条件として読まれないものは変えない。
  ["-after:2026-11-01", "-after:2026-11-01"],
  ["after:2026-02-31", "after:2026-02-31"],
  ["after:1969-05-01", "after:1969-05-01"],
  ["after:2026-11", "after:2026-11"],
  ["after:2026-11-01)", "after:2026-11-01)"],
  ['"会議 after:2026-11-01"', '"会議 after:2026-11-01"'],
  [
    "xafter:2026-11-01 subject:after:2026-11-01",
    "xafter:2026-11-01 subject:after:2026-11-01",
  ],
  [
    "before:2026-11-01 until:2026-11-01 during:2026-11-01",
    "before:2026-11-01 until:2026-11-01 during:2026-11-01",
  ],
  ["", ""],
];

describe.skipIf(!adminUrl)("統合フォルダの after: の書き換え (0060)", () => {
  const dbName = `mail_unified_after_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let userId: string;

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
    await migrate(db, { migrationsFolder });
    const [user] = await db
      .insert(users)
      .values({ email: "owner@example.com", name: "owner" })
      .returning({ id: users.id });
    if (!user) throw new Error("利用者を作れませんでした。");
    userId = user.id;
    // マイグレーションの最後に消している関数を、確かめのために作り直す。
    for (const statement of creates) await pool.query(statement);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    // 接続が閉じ切るまで、消すのを少し待つ。
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        await admin.query(`drop database if exists ${dbName}`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await admin?.end();
  });

  it("マイグレーションは、作った関数を最後にすべて消している", () => {
    expect(creates).toHaveLength(3);
    expect(drops).toHaveLength(3);
    expect(update).toBeDefined();
  });

  it("after: / since: の日付だけを 1 日前にし、以前の決まりで読んだのと同じ条件になる", async () => {
    for (const [before, after] of CASES) {
      const { rows } = await pool.query<{ value: string }>(
        "select orbit_tmp_shift_after($1) as value",
        [before],
      );
      expect(rows[0]?.value, before).toBe(after);
      // 今の決まりで読んだ結果: 書き換えた後 = 書き換える前の after: を 1 日前にしたもの。
      expect(leaves(after, false), before).toEqual(leaves(before, true));
    }
  });

  it("1970-01-01 は 1 日前を日付の条件として書けないので、そのまま残す", async () => {
    const { rows } = await pool.query<{ value: string }>(
      "select orbit_tmp_shift_after($1) as value",
      ["after:1970-01-01"],
    );
    expect(rows[0]?.value).toBe("after:1970-01-01");
  });

  it("条件の木の中の「検索の書き方」だけを書き換える", async () => {
    const filters = {
      version: 2,
      root: {
        type: "group",
        match: "all",
        children: [
          { type: "query", value: "after:2026-11-01 定例", negate: false },
          {
            type: "text",
            field: "subject",
            value: "after:2026-11-01",
            negate: false,
          },
          { type: "flag", flag: "unread", negate: false },
          {
            type: "group",
            match: "any",
            children: [
              { type: "query", value: "since:2026-01-01", negate: true },
              { type: "received", days: 7, negate: false },
            ],
          },
        ],
      },
    };
    const untouched = {
      version: 2,
      root: {
        type: "group",
        match: "all",
        children: [
          { type: "query", value: "before:2026-11-01", negate: false },
        ],
      },
    };
    const [changed, same] = await db
      .insert(unifiedFolders)
      .values([
        {
          userId,
          name: "a",
          scope: { all: true } as never,
          filters: filters as never,
        },
        {
          userId,
          name: "b",
          scope: { all: true } as never,
          filters: untouched as never,
        },
      ])
      .returning({ id: unifiedFolders.id });
    await pool.query(update as string);
    const read = async (id: string) =>
      (
        await db
          .select({ filters: unifiedFolders.filters })
          .from(unifiedFolders)
          .where(eq(unifiedFolders.id, id))
      )[0]?.filters;
    const expected = structuredClone(filters);
    (expected.root.children[0] as { value: string }).value =
      "after:2026-10-31 定例";
    (
      (expected.root.children[3] as { children: { value?: string }[] })
        .children[0] as { value: string }
    ).value = "since:2025-12-31";
    expect(await read(changed?.id as string)).toEqual(expected);
    expect(await read(same?.id as string)).toEqual(untouched);
  });
});
