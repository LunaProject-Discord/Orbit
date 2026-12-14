/**
 * Microsoft Graph が特定のメールの本文だけ 503 を返し続けるとき、残りのメールの本文の取得を
 * 止めないことを、実際の PostgreSQL で確かめる (2026-12-14、Outlook.com で「HTTP 503」が出続けた件)。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  accounts,
  createDb,
  type Database,
  mailboxes,
  messages,
  users,
} from "@orbit/db";
import { isNull, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GraphClient, GraphError } from "./graph-client.js";
import { ItemFailures } from "./graph-resilience.js";
import { fetchGraphBodies, syncGraphFolder } from "./graph-sync.js";

const adminUrl = process.env.DATABASE_URL;

function listed(id: string, minute: number) {
  return {
    id,
    internetMessageId: `<${id}@example.com>`,
    subject: id,
    from: { emailAddress: { address: "you@example.com", name: "相手" } },
    toRecipients: [{ emailAddress: { address: "me@example.com" } }],
    sentDateTime: `2026-12-14T04:0${minute}:00Z`,
    receivedDateTime: `2026-12-14T04:0${minute}:00Z`,
    bodyPreview: "冒頭",
    hasAttachments: false,
    isRead: false,
    isDraft: false,
  };
}

/** broken に入っている ID のメールの本文だけ、説明の無い 503 を返す。 */
function fakeGraph(broken: Set<string>) {
  return new GraphClient({
    getToken: async () => "token",
    sleep: async () => {},
    fetchFn: (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/messages/delta")) {
        return Response.json({
          value: [listed("good-1", 1), listed("bad", 2), listed("good-2", 3)],
          "@odata.deltaLink":
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox-id/messages/delta?deltatoken=1",
        });
      }
      const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      if (broken.has(id)) return new Response(null, { status: 503 });
      return Response.json({
        id,
        body: { contentType: "text", content: `${id} の本文` },
        internetMessageHeaders: [],
      });
    }) as typeof fetch,
  });
}

describe.skipIf(!adminUrl)("Graph の本文の取得と、取得できないメール", () => {
  const dbName = `mail_bodyguard_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let account: { id: string; userId: string };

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
      .values({ email: "bodyguard@example.com", name: "bodyguard" })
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
      .values({
        accountId: account.id,
        path: "inbox-id",
        name: "受信トレイ",
        specialUse: "inbox",
      })
      .returning({ id: mailboxes.id });
    await syncGraphFolder(db, fakeGraph(new Set()), account, {
      id: box?.id as string,
      path: "inbox-id",
      syncState: null,
    });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
  });

  async function pending() {
    const rows = await db
      .select({ subject: messages.subject })
      .from(messages)
      .where(isNull(messages.bodyFetchedAt));
    return rows.map((row) => row.subject).sort();
  }

  it("1 通だけ 503 が続いても残りを取得し、その 1 通は 3 回で後回しにする", async () => {
    const client = fakeGraph(new Set(["bad"]));
    const logs: string[] = [];
    const guard = {
      failures: new ItemFailures(),
      log: (message: string) => logs.push(message),
    };
    // 1 回目: 取得できた 2 通は済み、1 通だけ残る (全体は止めない)。
    await fetchGraphBodies(db, client, account, undefined, null, guard);
    expect(await pending()).toEqual(["bad"]);
    // 2 回目・3 回目: 残った 1 通だけが失敗する (他に取得できたものが無いので投げる)。
    for (let i = 0; i < 2; i++) {
      await expect(
        fetchGraphBodies(db, client, account, undefined, null, guard),
      ).rejects.toBeInstanceOf(GraphError);
    }
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("HTTP 503, GET /me/messages/bad");
    // 後回しにした後は対象から外れ、失敗しない。
    expect(
      await fetchGraphBodies(db, client, account, undefined, null, guard),
    ).toBe(false);
    expect(await pending()).toEqual(["bad"]);
  });

  it("後回しの仕組みを渡さなければ、これまでどおり失敗を投げる", async () => {
    await expect(
      fetchGraphBodies(db, fakeGraph(new Set(["bad"])), account),
    ).rejects.toBeInstanceOf(GraphError);
  });
});
