/**
 * 予定の検索の SQL (eventSearchCondition) が、端末内の照合 (@orbit/core の matchEventSearch) と
 * 同じ結果になることを、実際の PostgreSQL で確かめる。during: (SQL は広めの条件) は、SQL の結果が
 * 当てはまる予定をすべて含むことと、ルート (/events/search) の結果が matchEventSearch と同じことを確かめる。
 *
 * DATABASE_URL が無い環境では、DB を使う確かめは実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  matchEventSearch,
  parseEventSearch,
  type SearchableEvent,
} from "@orbit/core";
import {
  calendars,
  createDb,
  type Database,
  type EventPerson,
  eventAttendees,
  events,
  users,
} from "@orbit/db";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { calendarRoutes } from "../routes/calendars.js";
import {
  calendarIdsNamed,
  eventSearchCondition,
  hasCalendarTerm,
  type SearchCalendar,
  searchCalendarNames,
} from "./event-search-sql.js";

const adminUrl = process.env.DATABASE_URL;

describe("calendarIdsNamed", () => {
  const rows: SearchCalendar[] = [
    { id: "work", name: "仕事", source: "local" },
    { id: "work2", name: "ｼｺﾞﾄ", source: "local" },
    { id: "contacts", name: "Contacts", source: "birthdays" },
    {
      id: "google-birthdays",
      name: "Birthdays",
      source: "google",
      providerState: { kind: "birthdays" },
    },
    { id: "jp", name: "日本の祝日", source: "holidays" },
  ];
  it("名前は全角と半角・大文字と小文字をそろえて完全一致で見る", () => {
    expect(calendarIdsNamed("仕事", rows)).toEqual(["work"]);
    expect(calendarIdsNamed("シゴト", rows)).toEqual(["work2"]);
    expect(calendarIdsNamed("CONTACTS", rows)).toEqual(["contacts"]);
    expect(calendarIdsNamed("仕", rows)).toEqual([]);
  });
  it("「誕生日」「祝日」は、まとめて出しているカレンダーにも当てはまる", () => {
    expect(calendarIdsNamed("誕生日", rows)).toEqual([
      "contacts",
      "google-birthdays",
    ]);
    expect(calendarIdsNamed("祝日", rows)).toEqual(["jp"]);
    expect(searchCalendarNames(rows[3] as SearchCalendar)).toEqual([
      "Birthdays",
      "誕生日",
    ]);
  });
  it("calendar: があるかを見分ける", () => {
    expect(hasCalendarTerm(parseEventSearch("会議 -in:仕事"))).toBe(true);
    expect(hasCalendarTerm(parseEventSearch("会議 is:allday"))).toBe(false);
  });
});

type Seed = {
  /** 結果を見分ける目印 (uid に入れる)。 */
  key: string;
  calendar: string;
  summary?: string | null;
  location?: string | null;
  description?: string | null;
  allDay?: boolean;
  startAt?: string | null;
  endAt?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  rrule?: string | null;
  rdates?: string[] | null;
  exdates?: string[] | null;
  startTimeZone?: string | null;
  /** 例外の原本の key。 */
  parent?: string;
  organizer?: EventPerson | null;
  attendees?: { email: string; name?: string | null }[];
};

const CALENDARS: (Omit<SearchCalendar, "id"> & { key: string })[] = [
  { key: "personal", name: "個人", source: "local" },
  { key: "work", name: "仕事", source: "local" },
  { key: "contacts", name: "Contacts", source: "birthdays" },
  { key: "jp", name: "日本の祝日", source: "holidays" },
  {
    key: "google-birthdays",
    name: "Birthdays",
    source: "google",
    providerState: { kind: "birthdays" },
  },
];

const SEEDS: Seed[] = [
  {
    key: "abc",
    calendar: "work",
    summary: "ＡＢＣ社と打ち合わせ",
    location: "会議室Ａ",
    description: "<p>資料を<b>持参</b></p>",
    // 東京では 12/1 の 0:30 から。UTC では 11/30。
    startAt: "2026-11-30T15:30:00Z",
    endAt: "2026-11-30T16:30:00Z",
    organizer: { email: "boss@example.com", name: "山田 太郎" },
    attendees: [
      { email: "misaki@example.jp", name: "佐藤 美咲" },
      { email: "Tanaka@Example.com", name: null },
    ],
  },
  {
    key: "party",
    calendar: "personal",
    summary: "忘年会",
    // 全角の空白だけは、場所なしとみなす。
    location: "\u3000 ",
    allDay: true,
    startDate: "2026-12-20",
    endDate: "2026-12-21",
  },
  {
    key: "weekly",
    calendar: "work",
    summary: "定例会議",
    location: "オンライン",
    startAt: "2026-10-05T01:00:00Z",
    endAt: "2026-10-05T02:00:00Z",
    rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130T000000Z",
  },
  {
    key: "moved",
    calendar: "work",
    summary: "定例会議 (移動)",
    startAt: "2026-10-12T05:00:00Z",
    endAt: "2026-10-12T06:00:00Z",
    parent: "weekly",
  },
  {
    key: "count",
    calendar: "personal",
    summary: "朝会",
    startAt: "2025-01-01T00:00:00Z",
    endAt: "2025-01-01T00:15:00Z",
    rrule: "FREQ=DAILY;COUNT=5",
  },
  {
    key: "until-date",
    calendar: "personal",
    summary: "通院",
    allDay: true,
    startDate: "2026-11-02",
    endDate: "2026-11-03",
    rrule: "FREQ=WEEKLY;until=20261201",
  },
  {
    key: "rdate",
    calendar: "personal",
    summary: "特別回",
    startAt: "2026-01-01T01:00:00Z",
    endAt: "2026-01-01T02:00:00Z",
    rdates: ["2027-01-10T01:00:00Z"],
  },
  {
    key: "no-end",
    calendar: "personal",
    summary: null,
    location: "Tokyo",
    allDay: true,
    startDate: "2026-11-30",
    endDate: null,
  },
  {
    key: "same-end",
    calendar: "personal",
    summary: "終わりが同じ日",
    allDay: true,
    startDate: "2026-12-01",
    endDate: "2026-12-01",
  },
  {
    key: "point",
    calendar: "personal",
    summary: "締め切り",
    // 東京では 11/30 の 23:59:59 (終わりなし)。
    startAt: "2026-11-30T14:59:59Z",
    endAt: null,
  },
  {
    key: "birthday",
    calendar: "contacts",
    summary: "山田さんの誕生日",
    allDay: true,
    startDate: "2026-12-05",
    endDate: "2026-12-06",
    rrule: "FREQ=YEARLY",
  },
  {
    key: "google-birthday",
    calendar: "google-birthdays",
    summary: "林さんの誕生日",
    allDay: true,
    startDate: "2026-12-07",
    endDate: "2026-12-08",
  },
  {
    key: "holiday",
    calendar: "jp",
    summary: "元日",
    allDay: true,
    startDate: "2027-01-01",
    endDate: "2027-01-02",
  },
  {
    key: "percent",
    calendar: "work",
    summary: "Review_1",
    description: "50%オフの件\n担当: 佐藤",
    startAt: "2026-12-10T00:00:00Z",
    endAt: "2026-12-10T01:00:00Z",
    organizer: { email: "only@example.org" },
  },
  {
    key: "exdate",
    calendar: "work",
    summary: "火曜の勉強会",
    // 11/3、11/10 (除く)、11/17 の 3 回。東京の 10 時。
    startAt: "2026-11-03T01:00:00Z",
    endAt: "2026-11-03T02:00:00Z",
    startTimeZone: "Asia/Tokyo",
    rrule: "FREQ=WEEKLY;COUNT=3",
    exdates: ["2026-11-10T01:00:00Z"],
  },
  {
    key: "yearly-old",
    calendar: "personal",
    summary: "結婚記念日",
    allDay: true,
    startDate: "2020-03-03",
    endDate: "2020-03-04",
    rrule: "FREQ=YEARLY",
  },
  {
    key: "zero",
    calendar: "personal",
    summary: "長さの無い予定",
    // 東京では 12/13 の 0 時ちょうど。
    startAt: "2026-12-12T15:00:00Z",
    endAt: "2026-12-12T15:00:00Z",
  },
  {
    key: "overnight",
    calendar: "personal",
    summary: "夜通しの作業",
    // 東京では 12/12 の 23 時から 12/13 の 1 時。
    startAt: "2026-12-12T14:00:00Z",
    endAt: "2026-12-12T16:00:00Z",
  },
  {
    key: "empty",
    calendar: "personal",
    summary: "",
    location: null,
    description: null,
    startAt: "2026-12-15T00:00:00Z",
    endAt: "2026-12-15T01:00:00Z",
    rdates: [],
    rrule: "",
  },
];

/** 突き合わせる検索。OR とかっこ (grouping) を使うものと使わないものの両方で確かめる。 */
const QUERIES = [
  "abc",
  "持参",
  "資料を持参",
  "title:会議",
  "location:会議室",
  "notes:資料",
  "notes:会議",
  "-会議",
  "会議 -title:移動",
  "with:佐藤",
  "with:misaki@",
  "with:tanaka@example",
  "with:山田太郎",
  "with:only",
  "-with:佐藤",
  "calendar:仕事",
  "calendar:誕生日",
  "calendar:祝日",
  "-calendar:個人",
  "calendar:存在しない",
  "in:contacts",
  "is:allday",
  "-is:allday",
  "is:recurring",
  "-is:recurring",
  "has:attendees",
  "-has:attendees",
  "has:location",
  "-has:location",
  "after:2026-12-01",
  "since:2026-12-01",
  "since:2026-11-30",
  "until:2026-12-01",
  "after:2026-11-30",
  "after:2026-11-29",
  "after:2026-12-02",
  "after:2027-01-01",
  "after:2027-01-11",
  "before:2026-12-01",
  "before:2026-11-30",
  "after:2026-12-01 before:2026-12-21",
  "after:2026-11-30 is:recurring",
  "50%",
  "%",
  "review_1",
  "_",
  "-(after:2026-12-01)",
  "-(before:2026-12-01 is:allday)",
  "定例 OR 朝会",
  "(is:allday OR has:attendees) -忘年会",
  "with:佐藤 OR calendar:誕生日",
  "-(with:佐藤 OR has:location)",
];

/**
 * during: の検索。SQL は当てはまる予定をすべて含む広めの条件で、ルートが 1 件ずつ確かめる。
 * 日・月・年と、繰り返し (毎年・毎週・EXDATE・UNTIL・COUNT)、長さの無い予定、日をまたぐ予定を見る。
 */
const PERIOD_QUERIES = [
  "during:2026-11-10",
  "during:2026-11-17",
  "during:2026-11",
  "during:2026-12",
  "during:2026",
  "during:2025",
  "during:2027-01",
  "during:2026-03",
  "during:2026-04",
  "during:2026-12-12",
  "during:2026-12-13",
  "during:2025-01-03",
  "during:2025-01-06",
  "during:2026-10-12",
  "during:2026-11-23",
  "during:2026-12-01",
  "during:2027-01-10",
  "会議 during:2026-10",
  "during:2026-12 is:allday",
  "during:2026-12 -calendar:誕生日",
  "-during:2026-11",
  "-(during:2026-11)",
  "during:2026-12 OR is:allday",
  "-(during:2026-12 -is:allday)",
];

const TIME_ZONES = ["UTC", "Asia/Tokyo", "America/Los_Angeles"];

describe.skipIf(!adminUrl)("予定の検索の SQL (PostgreSQL)", () => {
  const dbName = `mail_event_search_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let userId: string;
  const calendarRows: SearchCalendar[] = [];
  const keyOf = new Map<string, string>();
  let searchable: { key: string; event: SearchableEvent }[] = [];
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
    const [user, other] = await db
      .insert(users)
      .values([
        { email: "owner@example.com", name: "owner" },
        { email: "other@example.com", name: "other" },
      ])
      .returning({ id: users.id });
    if (!user || !other) throw new Error("利用者を作れませんでした。");
    userId = user.id;

    const calendarIds = new Map<string, string>();
    for (const { key, ...calendar } of CALENDARS) {
      const [row] = await db
        .insert(calendars)
        .values({
          userId,
          name: calendar.name,
          source: calendar.source as "local",
          providerState: calendar.providerState as Record<string, unknown>,
        })
        .returning({ id: calendars.id });
      calendarIds.set(key, row?.id as string);
      calendarRows.push({ id: row?.id as string, ...calendar });
    }
    const eventIds = new Map<string, string>();
    for (const seed of SEEDS) {
      const [row] = await db
        .insert(events)
        .values({
          userId,
          calendarId: calendarIds.get(seed.calendar) as string,
          uid: seed.key,
          parentId: seed.parent ? eventIds.get(seed.parent) : null,
          recurrenceId: seed.parent ? "2026-10-12T01:00:00Z" : null,
          summary: seed.summary === undefined ? seed.key : seed.summary,
          location: seed.location ?? null,
          description: seed.description ?? null,
          allDay: seed.allDay ?? false,
          startAt: seed.startAt ? new Date(seed.startAt) : null,
          endAt: seed.endAt ? new Date(seed.endAt) : null,
          startDate: seed.startDate ?? null,
          endDate: seed.endDate ?? null,
          rrule: seed.rrule ?? null,
          rdates: seed.rdates ?? null,
          exdates: seed.exdates ?? null,
          startTimeZone: seed.startTimeZone ?? null,
          organizer: seed.organizer ?? null,
        })
        .returning({ id: events.id });
      const id = row?.id as string;
      eventIds.set(seed.key, id);
      keyOf.set(id, seed.key);
      if (seed.attendees?.length) {
        await db
          .insert(eventAttendees)
          .values(seed.attendees.map((person) => ({ eventId: id, ...person })));
      }
    }
    // ほかの利用者の予定は、どの検索にも出ない。
    const [otherCalendar] = await db
      .insert(calendars)
      .values({ userId: other.id, name: "仕事", source: "local" })
      .returning({ id: calendars.id });
    await db.insert(events).values({
      userId: other.id,
      calendarId: otherCalendar?.id as string,
      uid: "other",
      summary: "ＡＢＣ社と打ち合わせ (ほかの人)",
      startAt: new Date("2026-12-01T00:00:00Z"),
    });

    // 端末内の照合に渡す形 (DB から読み直したもの)。
    const rows = await db
      .select()
      .from(events)
      .where(eq(events.userId, userId));
    const attendees = await db.select().from(eventAttendees);
    searchable = rows.map((row) => ({
      key: row.uid,
      event: {
        calendarId: row.calendarId,
        parentId: row.parentId,
        summary: row.summary,
        location: row.location,
        description: row.description,
        allDay: row.allDay,
        startAt: row.startAt?.toISOString() ?? null,
        endAt: row.endAt?.toISOString() ?? null,
        startDate: row.startDate,
        endDate: row.endDate,
        rrule: row.rrule,
        rdates: row.rdates,
        exdates: row.exdates,
        startTimeZone: row.startTimeZone,
        organizer: row.organizer,
        attendees: attendees.filter((person) => person.eventId === row.id),
      },
    }));
  });

  beforeAll(() => {
    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: userId, email: "owner@example.com", name: "owner" });
      await next();
    });
    app.route("/calendars", calendarRoutes({ db, writebackSources: [] }));
  });

  afterAll(async () => {
    await pool?.end();
    // 接続が閉じ切るまで、消すのを少し待つ。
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

  const sqlKeys = async (
    q: string,
    grouping: boolean,
    timeZone: string,
  ): Promise<string[]> => {
    const condition = eventSearchCondition(parseEventSearch(q, { grouping }), {
      userId,
      timeZone,
      calendars: calendarRows,
    });
    const rows = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.userId, userId), condition));
    return rows.map((row) => keyOf.get(row.id) as string).sort();
  };

  const localKeys = (q: string, grouping: boolean, timeZone: string) => {
    const search = parseEventSearch(q, { grouping });
    const names = new Map(
      calendarRows.map((row) => [row.id, searchCalendarNames(row)]),
    );
    return searchable
      .filter(({ event }) =>
        matchEventSearch(search, event, {
          timeZone,
          calendarNames: (id) => names.get(id) ?? [],
        }),
      )
      .map(({ key }) => key)
      .sort();
  };

  it("SQL と端末内の照合が同じ結果になる", async () => {
    const mismatches: string[] = [];
    for (const timeZone of TIME_ZONES) {
      for (const grouping of [true, false]) {
        for (const q of QUERIES) {
          const fromSql = await sqlKeys(q, grouping, timeZone);
          const local = localKeys(q, grouping, timeZone);
          if (JSON.stringify(fromSql) !== JSON.stringify(local)) {
            mismatches.push(
              `${q} (${timeZone}, grouping=${grouping}): SQL ${fromSql.join(",")} / 端末 ${local.join(",")}`,
            );
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
    // 検索を数百回流すので、遅い環境 (CI) では既定の 5 秒に収まらない。
  }, 60_000);

  const routeKeys = async (q: string, timeZone: string, query = "") => {
    const response = await app.request(
      `/calendars/events/search?q=${encodeURIComponent(q)}&timeZone=${timeZone}&limit=200${query}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { events: { uid: string }[] };
    return body.events.map((event) => event.uid);
  };

  it("during: は、SQL が当てはまる予定をすべて含み、ルートの結果は端末内の照合と同じ", async () => {
    const mismatches: string[] = [];
    for (const timeZone of TIME_ZONES) {
      for (const q of PERIOD_QUERIES) {
        const local = localKeys(q, false, timeZone);
        for (const grouping of [true, false]) {
          const candidates = await sqlKeys(q, grouping, timeZone);
          const missing = localKeys(q, grouping, timeZone).filter(
            (key) => !candidates.includes(key),
          );
          if (missing.length > 0) {
            mismatches.push(
              `${q} (${timeZone}, grouping=${grouping}): SQL に無い ${missing.join(",")}`,
            );
          }
        }
        const fromRoute = (await routeKeys(q, timeZone)).sort();
        if (JSON.stringify(fromRoute) !== JSON.stringify(local)) {
          mismatches.push(
            `${q} (${timeZone}, ルート): ${fromRoute.join(",")} / 端末 ${local.join(",")}`,
          );
        }
      }
    }
    expect(mismatches).toEqual([]);
    // 検索を数百回流すので、遅い環境 (CI) では既定の 5 秒に収まらない。
  }, 60_000);

  it("during: の主な結果と、並び順・件数", async () => {
    const keys = (q: string) => localKeys(q, false, "Asia/Tokyo");
    // EXDATE で除いた回の日は当てはまらない。
    expect(await routeKeys("during:2026-11-10", "Asia/Tokyo")).not.toContain(
      "exdate",
    );
    expect(keys("during:2026-11-17")).toContain("exdate");
    // SQL の候補は、繰り返さない予定は期間で決まり、繰り返す予定は始まりが期間より前のものに絞る。
    expect(await sqlKeys("during:2026-03", false, "Asia/Tokyo")).toEqual([
      "count",
      "rdate",
      "yearly-old",
    ]);
    // 毎年の予定は、何年たっても当てはまる。
    expect(keys("during:2026-03")).toEqual(["yearly-old"]);
    // UNTIL の後の回は無い (最後は 11/23)。
    expect(keys("during:2026-11-23")).toContain("weekly");
    expect(keys("during:2026-12-01")).not.toContain("weekly");
    // 長さの無い予定は開始の日、日をまたぐ予定は両方の日。
    expect(keys("during:2026-12-13")).toEqual(
      expect.arrayContaining(["zero", "overnight"]),
    );
    expect(keys("during:2026-12-12")).toContain("overnight");
    expect(keys("during:2026-12-12")).not.toContain("zero");
    // 並び順は SQL のまま (古い順)、先頭 limit 件。
    const ordered = await routeKeys(
      "during:2026-12 -calendar:誕生日",
      "Asia/Tokyo",
      "&sort=date&order=asc",
    );
    expect(ordered.slice(0, 3)).toEqual(["abc", "same-end", "percent"]);
    const limited = await app.request(
      `/calendars/events/search?q=${encodeURIComponent("during:2026-12 -calendar:誕生日")}&timeZone=Asia/Tokyo&sort=date&order=asc&limit=2`,
    );
    const body = (await limited.json()) as { events: { uid: string }[] };
    expect(body.events.map((event) => event.uid)).toEqual(["abc", "same-end"]);
  });

  it("書き方ごとの結果 (主なもの)", async () => {
    const keys = (q: string, timeZone = "Asia/Tokyo") =>
      sqlKeys(q, true, timeZone);
    expect(await keys("abc")).toEqual(["abc"]);
    expect(await keys("location:会議室")).toEqual(["abc"]);
    expect(await keys("notes:会議")).toEqual([]);
    expect(await keys("with:佐藤")).toEqual(["abc"]);
    expect(await keys("with:only")).toEqual(["percent"]);
    expect(await keys("calendar:誕生日")).toEqual([
      "birthday",
      "google-birthday",
    ]);
    expect(await keys("calendar:祝日")).toEqual(["holiday"]);
    expect(await keys("is:recurring")).toEqual([
      "birthday",
      "count",
      "exdate",
      "moved",
      "rdate",
      "until-date",
      "weekly",
      "yearly-old",
    ]);
    expect(await keys("-has:location has:attendees")).toEqual([]);
    expect(await keys("has:location")).toEqual(["abc", "no-end", "weekly"]);
    expect(await keys("50%")).toEqual(["percent"]);
    expect(await keys("_")).toEqual(["percent"]);
    // after:2026-11-30 は、12/1 の 0 時 (東京) 以降にかかる時刻付きの予定と、繰り返し (UNTIL が 12/1 以降か無いもの)。
    expect(await keys("after:2026-11-30 -is:allday")).toEqual([
      "abc",
      "count",
      "empty",
      "exdate",
      "overnight",
      "percent",
      "rdate",
      "zero",
    ]);
    // after: はその日を含まない (Discord と同じ)。12/1 の 0:30 (東京) からの abc は after:2026-11-30 だけ。
    expect(await keys("after:2026-11-30 title:abc")).toEqual(["abc"]);
    expect(await keys("after:2026-12-01 title:abc")).toEqual([]);
    // since: は after: の別名。
    expect(await keys("since:2026-11-30 title:abc")).toEqual(["abc"]);
    expect(await keys("since:2026-12-01 title:abc")).toEqual([]);
    // UTC では、abc は 11/30 の予定。
    expect(await keys("before:2026-12-01 title:abc", "UTC")).toEqual(["abc"]);
    expect(await keys("before:2026-12-01 title:abc")).toEqual([]);
  });
});
