/**
 * Microsoft Graph の送信トレイ (Outbox) を毎回全件で取り直す処理を、実際の PostgreSQL で確かめる。
 * 送信トレイから送信済みへ移ったメールが、差分取得では抜けたことが届かず、
 * 送信済みの 1 通と並んで 2 通に見えていた件 (2026-12-07)。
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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GraphClient } from "./graph-client.js";
import { syncGraphFolder } from "./graph-sync.js";

const adminUrl = process.env.DATABASE_URL;

/** 送信途中のメール。差分の初回 (全件) にだけ現れる。 */
const inTransit = {
  id: "AAMk-outbox-1",
  internetMessageId: "<sent-1@example.com>",
  subject: "Re: 件名",
  from: { emailAddress: { address: "me@example.com", name: "自分" } },
  toRecipients: [{ emailAddress: { address: "you@example.com" } }],
  sentDateTime: "2026-12-07T07:01:00Z",
  receivedDateTime: "2026-12-07T07:01:00Z",
  bodyPreview: "本文",
  hasAttachments: false,
  isRead: true,
  isDraft: false,
};

/**
 * 1 回目の全件取得では送信途中のメールを返し、2 回目以降の全件取得では空を返す
 * (送信済みへ移った後)。deltaLink からの差分は、抜けたことを返さない (空)。
 */
function fakeGraph() {
  const requested: string[] = [];
  let fullCalls = 0;
  const client = new GraphClient({
    getToken: async () => "token",
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes("deltatoken=")) {
        return Response.json({
          value: [],
          "@odata.deltaLink": `${url.split("?")[0]}?deltatoken=next`,
        });
      }
      fullCalls++;
      return Response.json({
        value: fullCalls === 1 ? [inTransit] : [],
        "@odata.deltaLink":
          "https://graph.microsoft.com/v1.0/me/mailFolders/outbox-id/messages/delta?deltatoken=1",
      });
    }) as typeof fetch,
  });
  return { client, requested };
}

describe.skipIf(!adminUrl)("Graph の送信トレイの同期", () => {
  const dbName = `mail_outbox_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let account: { id: string; userId: string };
  let outboxBox: { id: string; path: string; syncState: string | null };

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
      .values({ email: "outbox@example.com", name: "outbox" })
      .returning({ id: users.id });
    const [created] = await db
      .insert(accounts)
      .values({
        userId: user?.id as string,
        email: "me@example.com",
        provider: "microsoft",
        authType: "oauth2",
        protocol: "graph",
        username: "me@example.com",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    account = { id: created?.id as string, userId: user?.id as string };
    const [box] = await db
      .insert(mailboxes)
      .values({ accountId: account.id, path: "outbox-id", name: "送信トレイ" })
      .returning({ id: mailboxes.id, path: mailboxes.path });
    outboxBox = { id: box?.id as string, path: "outbox-id", syncState: null };
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
  });

  async function placed() {
    return db
      .select({ id: messages.id })
      .from(messageMailboxes)
      .innerJoin(messages, eq(messages.id, messageMailboxes.messageId))
      .where(eq(messageMailboxes.mailboxId, outboxBox.id));
  }

  async function saved() {
    const [row] = await db
      .select({ syncState: mailboxes.syncState })
      .from(mailboxes)
      .where(eq(mailboxes.id, outboxBox.id));
    return { ...outboxBox, syncState: row?.syncState ?? null };
  }

  it("送信済みへ移ったメールを、次の同期で送信トレイから外す", async () => {
    const { client, requested } = fakeGraph();
    const first = await syncGraphFolder(
      db,
      client,
      account,
      await saved(),
      undefined,
      { alwaysFull: true },
    );
    expect(first.added).toBe(1);
    expect(await placed()).toHaveLength(1);

    // 保存した deltaLink があっても使わず、全件を取り直す。
    const mailbox = await saved();
    expect(mailbox.syncState).not.toBeNull();
    const second = await syncGraphFolder(
      db,
      client,
      account,
      mailbox,
      undefined,
      { alwaysFull: true },
    );
    expect(second.removed).toBe(1);
    expect(await placed()).toHaveLength(0);
    expect(requested.some((url) => url.includes("deltatoken="))).toBe(false);
    // どのフォルダにも無くなったメッセージは消える。
    expect(await db.select({ id: messages.id }).from(messages)).toHaveLength(0);
  });

  it("差分だけの同期では抜けたことが届かず残る (全件に頼る理由)", async () => {
    const { client } = fakeGraph();
    await db
      .update(mailboxes)
      .set({ syncState: null })
      .where(eq(mailboxes.id, outboxBox.id));
    await syncGraphFolder(db, client, account, await saved());
    expect(await placed()).toHaveLength(1);
    await syncGraphFolder(db, client, account, await saved());
    expect(await placed()).toHaveLength(1);
  });
});
