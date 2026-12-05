/**
 * 迷惑メールのフォルダに入った時刻 (messages.junked_at) が、所在 (message_mailboxes) の
 * 追加・移動に合わせて DB のトリガーで更新されることを、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  accounts,
  createDb,
  type Database,
  mailboxes,
  messageMailboxes,
  messages,
  users,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("迷惑メールに入った記録 (junked_at)", () => {
  const dbName = `mail_junked_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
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
      .values({ email: "junked@example.com", name: "junked" })
      .returning({ id: users.id });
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
    await db.delete(messages);
  });

  async function newMessage(place: keyof typeof box) {
    const [row] = await db
      .insert(messages)
      .values({
        accountId,
        threadKey: "t",
        receivedAt: new Date("2026-12-01T00:00:00Z"),
      })
      .returning({ id: messages.id });
    const id = row?.id as string;
    await db
      .insert(messageMailboxes)
      .values({ mailboxId: box[place], messageId: id });
    return id;
  }

  /** 移動 (API の placeAtDestination と removePlacements と同じ順: 先に移動先へ置き、元を外す)。 */
  async function move(
    id: string,
    from: keyof typeof box,
    to: keyof typeof box,
  ) {
    await db
      .insert(messageMailboxes)
      .values({ mailboxId: box[to], messageId: id });
    await db
      .delete(messageMailboxes)
      .where(
        sql`${messageMailboxes.messageId} = ${id} and ${messageMailboxes.mailboxId} = ${box[from]}`,
      );
  }

  const junkedAt = async (id: string) =>
    (
      await db
        .select({ at: messages.junkedAt })
        .from(messages)
        .where(eq(messages.id, id))
    )[0]?.at ?? null;

  it("受信トレイのメールには付かない", async () => {
    expect(await junkedAt(await newMessage("inbox"))).toBeNull();
  });

  it("迷惑メールのフォルダに取り込まれる (同期) と記録される", async () => {
    expect(await junkedAt(await newMessage("junk"))).toBeInstanceOf(Date);
  });

  it("受信トレイから迷惑メールへ移すと記録され、元の時刻は後の移動で変わらない", async () => {
    const id = await newMessage("inbox");
    await move(id, "inbox", "junk");
    const first = await junkedAt(id);
    expect(first).toBeInstanceOf(Date);
    await move(id, "junk", "trash");
    expect(await junkedAt(id)).toEqual(first);
  });

  it("迷惑メールからごみ箱へ移しても残る", async () => {
    const id = await newMessage("junk");
    await move(id, "junk", "trash");
    expect(await junkedAt(id)).toBeInstanceOf(Date);
  });

  it("受信トレイなどへ戻すと消える", async () => {
    const id = await newMessage("junk");
    await move(id, "junk", "inbox");
    expect(await junkedAt(id)).toBeNull();
    const other = await newMessage("junk");
    await move(other, "junk", "other");
    expect(await junkedAt(other)).toBeNull();
  });

  it("受信トレイからごみ箱へ移しただけのメールには付かない", async () => {
    const id = await newMessage("inbox");
    await move(id, "inbox", "trash");
    expect(await junkedAt(id)).toBeNull();
  });

  it("ごみ箱から迷惑メールへ移すと付く", async () => {
    const id = await newMessage("trash");
    await move(id, "trash", "junk");
    expect(await junkedAt(id)).toBeInstanceOf(Date);
  });
});
