/**
 * カレンダーの名前・説明・色の書き戻し (writeCalendarProps) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。
 */
import { calendars, type Database } from "@orbit/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { writeCalendarProps } from "./calendar-props.js";
import {
  type AccountRow,
  CalendarAuthError,
  type CalendarPropsResult,
  type CalendarPropsWrite,
  type CalendarProvider,
  type CalendarRow,
  CalendarTransientError,
} from "./provider.js";
import { makeProviderContext } from "./testing/provider-contract.js";
import {
  createTestDatabase,
  insertAccount,
  insertCalendar,
  insertUser,
  type TestDatabase,
} from "./testing/test-db.js";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("カレンダーの名前・説明・色の書き戻し", () => {
  let test: TestDatabase;
  let db: Database;
  let userId: string;
  let account: AccountRow;
  let calendar: CalendarRow;
  const calls: CalendarPropsWrite[] = [];
  let answer: (props: CalendarPropsWrite) => Promise<CalendarPropsResult>;
  const provider = {
    source: "google",
    defaultPollSeconds: 900,
    async updateCalendar(_ctx, _calendar, props) {
      calls.push(props);
      return answer(props);
    },
  } as CalendarProvider;
  const logs: string[] = [];
  const run = () =>
    writeCalendarProps({
      db,
      account,
      provider,
      ctx: makeProviderContext({ account }),
      log: (message) => logs.push(message),
    });
  const read = async () => {
    const [row] = await db
      .select()
      .from(calendars)
      .where(eq(calendars.id, calendar.id));
    return row as CalendarRow;
  };

  beforeAll(async () => {
    test = await createTestDatabase(adminUrl as string, "orbit_calprops");
    db = test.db;
    userId = await insertUser(db, "calprops@example.com");
  });

  afterAll(async () => {
    await test?.drop();
  });

  beforeEach(async () => {
    calls.length = 0;
    logs.length = 0;
    account = await insertAccount(db, userId, { calendarEnabled: true });
    calendar = await insertCalendar(db, userId, account.id, {
      name: "新しい名前",
      color: "#336699",
      providerState: {
        watch: "w1",
        remoteProps: { name: "元の名前", description: null, color: "#111111" },
        pendingProps: { name: "新しい名前", color: "#336699" },
      },
    });
  });

  it("書けた項目は前回の値を書いた値にし、受け付けない項目は書き戻し待ちから外す", async () => {
    answer = async () => ({
      // 同期先が近い色に丸めた。
      written: { color: "#3366aa" },
      skipped: ["name"],
    });
    expect(await run()).toEqual({ done: 1 });
    expect(calls).toEqual([{ name: "新しい名前", color: "#336699" }]);
    const row = await read();
    // Orbit の値はそのまま。
    expect(row.name).toBe("新しい名前");
    expect(row.color).toBe("#336699");
    expect(row.providerState).toEqual({
      watch: "w1",
      remoteProps: { name: "元の名前", description: null, color: "#3366aa" },
    });
    expect(logs.some((line) => line.includes("name"))).toBe(true);

    // 書き戻し待ちが無ければ呼ばない。
    expect(await run()).toEqual({ done: 0 });
    expect(calls).toHaveLength(1);
  });

  it("書いている間に Orbit でまた変えた項目は書き戻し待ちに残す", async () => {
    answer = async (props) => {
      await db
        .update(calendars)
        .set({
          name: "さらに変えた",
          providerState: {
            ...calendar.providerState,
            pendingProps: { name: "さらに変えた", color: "#336699" },
          },
        })
        .where(eq(calendars.id, calendar.id));
      return { written: props, skipped: [] };
    };
    await run();
    const row = await read();
    expect(row.providerState).toMatchObject({
      remoteProps: {
        name: "新しい名前",
        description: null,
        color: "#336699",
      },
      pendingProps: { name: "さらに変えた" },
    });
  });

  it("一時的な失敗は書き戻し待ちのまま、認証の失敗は投げる", async () => {
    answer = async () => {
      throw new CalendarTransientError("混んでいます");
    };
    expect(await run()).toEqual({ done: 0 });
    expect((await read()).providerState).toMatchObject({
      pendingProps: { name: "新しい名前", color: "#336699" },
    });

    answer = async () => {
      throw new CalendarAuthError("ログインし直してください");
    };
    await expect(run()).rejects.toBeInstanceOf(CalendarAuthError);
  });
});
