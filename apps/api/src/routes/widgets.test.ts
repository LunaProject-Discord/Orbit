/**
 * ウィジェットの受け口 (/v1/widgets) を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  type HolidayRegion,
  holidayIcsUrl,
  holidayRegion,
} from "@orbit/core/holiday-regions";
import {
  accounts,
  calendars,
  createDb,
  type Database,
  eventAttendees,
  events,
  mailboxes,
  messageMailboxes,
  messages,
  unifiedFolders,
  userSettings,
  users,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { widgetCalendarColors } from "../lib/widget-colors.js";
import { widgetRoutes } from "./widgets.js";

const adminUrl = process.env.DATABASE_URL;

describe("widgetCalendarColors", () => {
  const base = {
    accountId: null,
    source: "local",
    color: null,
    colorCustom: false,
    accountDefault: false,
  };
  it("既定のカレンダーはアカウントの色、選んだ色はそのまま、無ければ並び順の色", () => {
    const colors = widgetCalendarColors(
      [
        {
          ...base,
          id: "primary",
          accountId: "b",
          color: "#111111",
          accountDefault: true,
        },
        {
          ...base,
          id: "custom",
          accountId: "a",
          color: "#222222",
          colorCustom: true,
          accountDefault: true,
        },
        { ...base, id: "holidays", source: "holidays" },
        { ...base, id: "plain" },
      ],
      [
        { id: "a", color: "#abcdef" },
        { id: "b", color: null },
      ],
    );
    expect(Object.fromEntries(colors)).toEqual({
      primary: "#8b5cf6",
      custom: "#222222",
      holidays: "#f43f5e",
      plain: "#f59e0b",
    });
  });
});

describe.skipIf(!adminUrl)("ウィジェットの API", () => {
  const dbName = `mail_widgets_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let app: Hono<AppEnv>;
  let otherApp: Hono<AppEnv>;
  let appFor: (id: string) => Hono<AppEnv>;
  let userId: string;
  let accountId: string;
  let inboxId: string;
  let archiveId: string;

  const get = async (path: string, target = app) => {
    const response = await target.request(`/widgets${path}`);
    return {
      status: response.status,
      // biome-ignore lint/suspicious/noExplicitAny: 応答の形はそれぞれのテストで確かめる
      body: (await response.json()) as any,
    };
  };

  const addMessage = async (
    values: Partial<typeof messages.$inferInsert> & { receivedAt: Date },
    mailboxId = inboxId,
  ) => {
    const [row] = await db
      .insert(messages)
      .values({ accountId, threadKey: randomUUID(), ...values })
      .returning({ id: messages.id });
    const id = row?.id as string;
    await db.insert(messageMailboxes).values({ mailboxId, messageId: id });
    return id;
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
    const rows = await db
      .insert(users)
      .values([
        { email: "owner@example.com", name: "owner" },
        { email: "other@example.com", name: "other" },
      ])
      .returning({ id: users.id, email: users.email });
    const idOf = (email: string) =>
      rows.find((row) => row.email === email)?.id as string;
    userId = idOf("owner@example.com");
    appFor = (id: string) => {
      const target = new Hono<AppEnv>();
      target.use(async (c, next) => {
        c.set("user", { id, email: "u@example.com", name: "u" });
        await next();
      });
      target.route("/widgets", widgetRoutes({ db }));
      return target;
    };
    app = appFor(userId);
    otherApp = appFor(idOf("other@example.com"));

    const [account] = await db
      .insert(accounts)
      .values({
        userId,
        email: "me@example.com",
        provider: "generic",
        authType: "password",
        username: "me",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    accountId = account?.id as string;
    const boxes = await db
      .insert(mailboxes)
      .values([
        { accountId, path: "INBOX", name: "INBOX", specialUse: "inbox" },
        { accountId, path: "Archive", name: "Archive", specialUse: "archive" },
      ])
      .returning({ id: mailboxes.id, path: mailboxes.path });
    inboxId = boxes.find((row) => row.path === "INBOX")?.id as string;
    archiveId = boxes.find((row) => row.path === "Archive")?.id as string;
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    // 接続を閉じ終わるまで消せないので、少し待って繰り返す (force で消すと、閉じかけの接続が
    // 切られてテストの実行全体が失敗することがある)。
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

  it("受信トレイの未読数と、会話ごとに 1 件のメールを新しい順に返す", async () => {
    await addMessage({
      threadKey: "t1",
      subject: "見積もり",
      from: [{ name: "三浦 里奈", address: "miura@example.com" }],
      receivedAt: new Date("2026-12-22T00:00:00Z"),
      seen: false,
    });
    const head = await addMessage({
      threadKey: "t1",
      subject: "Re: 見積もり",
      from: [{ name: "三浦 里奈", address: "miura@example.com" }],
      snippet: "あ".repeat(500),
      receivedAt: new Date("2026-12-22T01:00:00Z"),
      seen: true,
    });
    const single = await addMessage({
      subject: "発送",
      from: [{ address: "shop@example.com" }],
      receivedAt: new Date("2026-12-21T01:00:00Z"),
      seen: true,
    });
    await addMessage(
      { receivedAt: new Date("2026-12-22T02:00:00Z"), seen: false },
      archiveId,
    );

    const { status, body } = await get("/mail");
    expect(status).toBe(200);
    expect(body.unreadCount).toBe(1);
    expect(body.messages).toEqual([
      {
        id: head,
        from: "三浦 里奈",
        subject: "Re: 見積もり",
        snippet: "あ".repeat(120),
        receivedAt: "2026-12-22T01:00:00.000Z",
        seen: false,
      },
      {
        id: single,
        from: "shop@example.com",
        subject: "発送",
        snippet: "",
        receivedAt: "2026-12-21T01:00:00.000Z",
        seen: true,
      },
    ]);
    expect(body.dateFormat).toMatchObject({
      shortTimeFormat: "H:mm",
      relativeDays: true,
      listDate: "auto",
    });
    expect((await get("/mail?limit=1")).body.messages).toHaveLength(1);
    expect((await get("/mail?limit=31")).status).toBe(400);

    const other = await get("/mail", otherApp);
    expect(other.body).toMatchObject({ unreadCount: 0, messages: [] });
  });

  it("選んだフォルダの未読数とメールを、見出しと一緒に返す", async () => {
    const [sent, clients] = await db
      .insert(mailboxes)
      .values([
        { accountId, path: "Sent", name: "Sent", specialUse: "sent" },
        { accountId, path: "Archive/取引先", name: "取引先" },
      ])
      .returning({ id: mailboxes.id });
    const sentId = sent?.id as string;
    const clientsId = clients?.id as string;
    await db
      .update(mailboxes)
      .set({ parentId: archiveId })
      .where(eq(mailboxes.id, clientsId));
    const reply = await addMessage(
      {
        subject: "返事",
        from: [{ address: "me@example.com" }],
        to: [{ name: "三浦 里奈", address: "miura@example.com" }],
        receivedAt: new Date("2026-12-22T03:00:00Z"),
        flagged: true,
        seen: true,
      },
      sentId,
    );
    const starred = await addMessage(
      {
        subject: "契約書",
        from: [{ address: "law@example.com" }],
        receivedAt: new Date("2026-12-20T03:00:00Z"),
        flagged: true,
        seen: false,
      },
      clientsId,
    );
    const [folder] = await db
      .insert(unifiedFolders)
      .values({
        userId,
        name: "取引先まとめ",
        scope: { all: false, roles: [], mailboxIds: [clientsId] },
        filters: {
          version: 2,
          root: { type: "group", match: "all", children: [] },
        },
      })
      .returning({ id: unifiedFolders.id });
    const folderId = folder?.id as string;
    const idsOf = (body: { messages: { id: string }[] }) =>
      body.messages.map((message) => message.id);

    const mailbox = await get(`/mail?source=mailbox:${sentId}`);
    expect(mailbox.body).toMatchObject({
      source: {
        key: `mailbox:${sentId}`,
        title: "送信済み",
        account: "me@example.com",
        role: "sent",
        path: `/mail/accounts/${accountId}/folders/${sentId}`,
      },
      unreadCount: 0,
      messages: [{ id: reply, from: "三浦 里奈", seen: true }],
    });

    const stars = await get("/mail?source=starred");
    expect(stars.body.source).toMatchObject({
      title: "スター付き",
      account: null,
      path: "/mail/starred",
    });
    expect(stars.body.unreadCount).toBe(1);
    expect(idsOf(stars.body)).toEqual([reply, starred]);

    const unified = await get(`/mail?source=unified:${folderId}`);
    expect(unified.body).toMatchObject({
      source: { title: "取引先まとめ", path: `/mail/unified/${folderId}` },
      unreadCount: 1,
      messages: [{ id: starred, seen: false }],
    });

    const inbox = await get("/mail?source=inbox");
    const { source, ...rest } = inbox.body;
    expect(source).toMatchObject({
      title: "すべての受信トレイ",
      path: "/mail",
    });
    // 選んでいないウィジェットは、これまでと同じ内容 (source を付けない)。
    expect((await get("/mail")).body).toEqual(rest);

    // 消えたフォルダと、ほかの利用者のフォルダ。
    for (const key of [`mailbox:${randomUUID()}`, `unified:${randomUUID()}`]) {
      expect(await get(`/mail?source=${key}`)).toEqual({
        status: 404,
        body: { error: "source_not_found" },
      });
    }
    for (const key of [`mailbox:${sentId}`, `unified:${folderId}`]) {
      expect((await get(`/mail?source=${key}`, otherApp)).status).toBe(404);
    }
    expect((await get("/mail?source=drafts")).status).toBe(400);

    const { body } = await get("/mail/sources");
    expect(body.groups).toEqual([
      {
        category: null,
        title: null,
        detail: null,
        items: [
          {
            key: "inbox",
            title: "すべての受信トレイ",
            role: "inbox",
            depth: 0,
          },
          { key: "starred", title: "スター付き", role: "flagged", depth: 0 },
          {
            key: `unified:${folderId}`,
            title: "取引先まとめ",
            role: "unified",
            depth: 0,
          },
        ],
      },
      {
        category: null,
        title: "me@example.com",
        detail: null,
        items: [
          {
            key: `mailbox:${inboxId}`,
            title: "受信トレイ",
            role: "inbox",
            depth: 0,
          },
          {
            key: `mailbox:${sentId}`,
            title: "送信済み",
            role: "sent",
            depth: 0,
          },
          {
            key: `mailbox:${archiveId}`,
            title: "アーカイブ",
            role: "archive",
            depth: 0,
          },
          {
            key: `mailbox:${clientsId}`,
            title: "取引先",
            role: null,
            depth: 1,
          },
        ],
      },
    ]);
    const other = await get("/mail/sources", otherApp);
    expect(other.body.groups).toHaveLength(1);
  });

  it("利用者の日付と時刻の書式を返す", async () => {
    const dateFormat = {
      listDate: "datetime" as const,
      shortDateFormat: "yyyy-MM-dd",
      monthDayFormat: "MM/dd",
      longDateFormat: "yyyy年M月d日",
      shortTimeFormat: "tt h:mm",
      longTimeFormat: "tt h:mm:ss",
      relativeDays: false,
    };
    await db.insert(userSettings).values({ userId, dateFormat });
    expect((await get("/mail")).body.dateFormat).toEqual(dateFormat);
  });

  it("期間内の予定を始まる順に返し、不参加の予定とほかの利用者の予定は返さない", async () => {
    const [work, hidden] = await db
      .insert(calendars)
      .values([
        {
          userId,
          source: "local",
          name: "仕事",
          color: "#123456",
          sortOrder: 0,
        },
        {
          userId,
          source: "local",
          name: "隠す",
          color: "#654321",
          visible: false,
          sortOrder: 1,
        },
      ])
      .returning({ id: calendars.id });
    const calendarId = work?.id as string;
    const event = (values: Partial<typeof events.$inferInsert>) => ({
      userId,
      calendarId,
      uid: randomUUID(),
      ...values,
    });
    const rows = await db
      .insert(events)
      .values([
        event({
          summary: "週次",
          startAt: new Date("2026-12-15T01:00:00Z"),
          endAt: new Date("2026-12-15T02:00:00Z"),
          startTimeZone: "Asia/Tokyo",
          rrule: "FREQ=WEEKLY",
          location: " 会議室 ",
          conferenceUrl: "https://meet.google.com/abc-defg-hij",
        }),
        event({
          summary: "締め切り",
          allDay: true,
          startDate: "2026-12-23",
          endDate: "2026-12-24",
          calendarId: hidden?.id as string,
          conferenceUrl: "javascript:alert(1)",
        }),
        event({
          summary: "断った会議",
          startAt: new Date("2026-12-22T05:00:00Z"),
          endAt: new Date("2026-12-22T06:00:00Z"),
        }),
        event({
          summary: "期間の外",
          startAt: new Date("2027-01-10T05:00:00Z"),
          endAt: new Date("2027-01-10T06:00:00Z"),
        }),
      ])
      .returning({ id: events.id, summary: events.summary });
    const idOf = (summary: string) =>
      rows.find((row) => row.summary === summary)?.id as string;
    await db.insert(eventAttendees).values({
      eventId: idOf("断った会議"),
      email: "me@example.com",
      status: "declined",
      self: true,
    });

    const path = "/agenda?from=2026-12-22&to=2026-12-29&timeZone=Asia/Tokyo";
    const { status, body } = await get(path);
    expect(status).toBe(200);
    expect(body.events).toEqual([
      {
        eventId: idOf("週次"),
        recurrenceId: expect.any(String),
        calendarId,
        title: "週次",
        location: "会議室",
        conferenceUrl: "https://meet.google.com/abc-defg-hij",
        allDay: false,
        startAt: "2026-12-22T01:00:00.000Z",
        endAt: "2026-12-22T02:00:00.000Z",
        startDate: null,
        endDate: null,
        color: "#123456",
        visible: true,
        merged: null,
      },
      {
        eventId: idOf("締め切り"),
        recurrenceId: null,
        calendarId: hidden?.id,
        title: "締め切り",
        location: "",
        conferenceUrl: null,
        allDay: true,
        startAt: null,
        endAt: null,
        startDate: "2026-12-23",
        endDate: "2026-12-24",
        color: "#654321",
        visible: false,
        merged: null,
      },
    ]);
    expect((await get(path, otherApp)).body.events).toEqual([]);
    expect(
      (await get("/agenda?from=2026-12-22&to=2026-12-22&timeZone=Asia/Tokyo"))
        .status,
    ).toBe(400);
    expect(
      (await get("/agenda?from=2026-12-01&to=2027-03-01&timeZone=Asia/Tokyo"))
        .status,
    ).toBe(400);
  });

  it("月のカレンダーは 6 週まで返し、いちばん上の地域の祝日だけを休日にする", async () => {
    const monthUser = randomUUID();
    await db.insert(users).values({
      id: monthUser,
      name: "month",
      email: `${monthUser}@example.com`,
    });
    const holidayUrl = (region: string) =>
      holidayIcsUrl(holidayRegion(region) as HolidayRegion, "ja", true);
    await db.insert(userSettings).values({
      userId: monthUser,
      calendarHolidays: {
        regions: ["jp", "us"],
        language: "ja",
        observances: true,
      },
    });
    const [jp, us] = await db
      .insert(calendars)
      .values(
        ["jp", "us"].map((region, index) => ({
          userId: monthUser,
          source: "holidays" as const,
          name: region,
          url: holidayUrl(region),
          sortOrder: index,
        })),
      )
      .returning({ id: calendars.id });
    const holiday = (
      calendarId: string | undefined,
      summary: string,
      startDate: string,
      endDate: string,
      description: string,
    ) => ({
      userId: monthUser,
      calendarId: calendarId as string,
      uid: randomUUID(),
      allDay: true,
      summary,
      startDate,
      endDate,
      description,
    });
    await db
      .insert(events)
      .values([
        holiday(jp?.id, "大晦日", "2026-12-31", "2027-01-01", "行事"),
        holiday(jp?.id, "元日", "2027-01-01", "2027-01-02", "祝日"),
        holiday(us?.id, "クリスマス", "2026-12-25", "2026-12-26", "祝日"),
      ]);
    const monthApp = appFor(monthUser);
    const { status, body } = await get(
      "/month?from=2026-11-29&to=2027-01-10&timeZone=Asia/Tokyo",
      monthApp,
    );
    expect(status).toBe(200);
    expect(
      body.events.map((event: { title: string; dayOff: boolean }) => [
        event.title,
        event.dayOff,
      ]),
    ).toEqual([
      ["クリスマス", false],
      ["大晦日", false],
      ["元日", true],
    ]);
    expect(body.events[0]).not.toHaveProperty("location");
    expect(
      (
        await get(
          "/month?from=2026-11-29&to=2027-01-11&timeZone=Asia/Tokyo",
          monthApp,
        )
      ).status,
    ).toBe(400);
  });
});
