/**
 * 既読・移動・削除になったメールのスマホの通知を消す仕組み (notified_messages) を、
 * 実際の PostgreSQL で確かめる。DATABASE_URL が無い環境では実行しない。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  accounts,
  createDb,
  type Database,
  devices,
  mailboxes,
  messageMailboxes,
  messages,
  notifiedMessages,
  users,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  dismissibleMessageIds,
  NOTIFIED_TTL_MS,
  NotifiedMailDismisser,
  parseChangeUserId,
} from "./notified-dismiss.js";

describe("parseChangeUserId", () => {
  it("変更の知らせから利用者を取り出す", () => {
    expect(parseChangeUserId('{"userId":"u1","seq":"3"}')).toBe("u1");
    expect(parseChangeUserId("x")).toBeNull();
    expect(parseChangeUserId(undefined)).toBeNull();
  });
});

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("通知したメールの通知を消す", () => {
  const dbName = `mail_dismiss_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let userId: string;
  let accountId: string;
  let box: Record<"inbox" | "junk" | "trash" | "other", string>;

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
    const [user] = await db
      .insert(users)
      .values({ email: "dismiss@example.com", name: "dismiss" })
      .returning({ id: users.id });
    userId = user?.id as string;
    const [account] = await db
      .insert(accounts)
      .values({
        userId: user?.id as string,
        email: "me@example.com",
        provider: "generic",
        authType: "password",
        protocol: "imap",
        imapSecure: true,
        smtpSecure: true,
        username: "me",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    accountId = account?.id as string;
    const rows = await db
      .insert(mailboxes)
      .values(
        (
          [
            ["INBOX", "inbox"],
            ["Junk", "junk"],
            ["Trash", "trash"],
            ["Other", null],
          ] as const
        ).map(([path, specialUse]) => ({
          accountId,
          path,
          name: path,
          specialUse,
        })),
      )
      .returning({ id: mailboxes.id, path: mailboxes.path });
    const idOf = (path: string) =>
      rows.find((row) => row.path === path)?.id as string;
    box = {
      inbox: idOf("INBOX"),
      junk: idOf("Junk"),
      trash: idOf("Trash"),
      other: idOf("Other"),
    };
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
  });

  beforeEach(async () => {
    await db.delete(notifiedMessages);
    await db.delete(messages);
    await db.delete(devices);
  });

  async function notified(place: keyof typeof box, seen = false) {
    const [row] = await db
      .insert(messages)
      .values({
        accountId,
        threadKey: "t",
        seen,
        receivedAt: new Date("2026-12-01T00:00:00Z"),
      })
      .returning({ id: messages.id });
    const id = row?.id as string;
    await db
      .insert(messageMailboxes)
      .values({ mailboxId: box[place], messageId: id });
    await db.insert(notifiedMessages).values({ userId, messageId: id });
    return id;
  }

  it("既読・受信トレイから移動・削除したメールだけを選ぶ", async () => {
    const unread = await notified("inbox");
    const read = await notified("inbox", true);
    const moved = await notified("other");
    const deleted = await notified("inbox");
    await db.delete(messages).where(eq(messages.id, deleted));
    expect((await dismissibleMessageIds(db, userId)).sort()).toEqual(
      [read, moved, deleted].sort(),
    );
    expect(await dismissibleMessageIds(db, userId)).not.toContain(unread);
  });

  it("端末へ消す知らせを送り、記録を消す", async () => {
    await db
      .insert(devices)
      .values({ userId, name: "phone", platform: "android", pushToken: "tok" });
    const unread = await notified("inbox");
    const read = await notified("inbox", true);
    const sent: [string, Record<string, string>][] = [];
    const dismisser = new NotifiedMailDismisser(db, null, {
      sendData: async (token, data) => {
        sent.push([token, data]);
      },
    });
    await dismisser.checkUser(userId);
    expect(sent).toEqual([["tok", { type: "dismiss", messageIds: read }]]);
    const left = await db
      .select({ id: notifiedMessages.messageId })
      .from(notifiedMessages);
    expect(left.map((row) => row.id)).toEqual([unread]);
    // 2 回目は何も送らない。
    await dismisser.checkUser(userId);
    expect(sent).toHaveLength(1);
  });

  it("古い記録は送らずに捨てる", async () => {
    await db
      .insert(devices)
      .values({ userId, name: "phone", platform: "android", pushToken: "tok" });
    const read = await notified("inbox", true);
    await db
      .update(notifiedMessages)
      .set({ notifiedAt: new Date(Date.now() - NOTIFIED_TTL_MS - 60_000) })
      .where(eq(notifiedMessages.messageId, read));
    const sent: unknown[] = [];
    await new NotifiedMailDismisser(db, null, {
      sendData: async (...args) => {
        sent.push(args);
      },
    }).sweep();
    expect(sent).toEqual([]);
    expect(await db.select().from(notifiedMessages)).toEqual([]);
  });
});
