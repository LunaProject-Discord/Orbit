/**
 * メール本文の外部の画像の設定 (/v1/remote-images) と、メールの詳細に付く照合の結果
 * (imageCheck) を、実際の PostgreSQL で確かめる。DATABASE_URL が無い環境では実行しない。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { ImageCheck, RemoteImageSettings } from "@orbit/core";
import {
  accounts,
  createDb,
  type Database,
  imageAllowedSenders,
  imageFilterLists,
  messages,
  users,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import type { EventsHub } from "../lib/events-hub.js";
import { createImageFilter } from "../lib/image-filter.js";
import { messageRoutes } from "./messages.js";
import { MAX_IMAGE_SENDERS, remoteImageRoutes } from "./remote-images.js";

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("外部の画像の設定", () => {
  const dbName = `orbit_remote_images_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let db: Database;
  let pool: pg.Pool;
  let app: Hono<AppEnv>;
  let owner: string;
  let other: string;
  /** 要求を出す利用者。 */
  let current: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? JSON.parse(text) : null,
    };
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
    const created = await db
      .insert(users)
      .values([
        { email: "owner@example.com", name: "owner" },
        { email: "other@example.com", name: "other" },
      ])
      .returning({ id: users.id });
    owner = created[0]?.id as string;
    other = created[1]?.id as string;
    current = owner;
    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: current, email: "x@example.com", name: "x" });
      await next();
    });
    app.route("/remote-images", remoteImageRoutes({ db }));
    app.route(
      "/messages",
      messageRoutes({
        db,
        hub: {} as EventsHub,
        imageFilter: createImageFilter(db, { recheckMs: 0 }),
      }),
    );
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

  it("差出人を足すと、そろえた形で保存し、同じものは 2 つ作らない", async () => {
    current = owner;
    const first = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "  News@Shop.Example ",
    });
    expect(first.status).toBe(201);
    expect(first.body.sender).toMatchObject({
      kind: "address",
      value: "news@shop.example",
    });
    const again = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "news@shop.example",
    });
    expect(again.status).toBe(200);
    expect(again.body.sender.id).toBe(first.body.sender.id);
    const domain = await call("POST", "/remote-images/senders", {
      kind: "domain",
      value: "Shop.Example",
    });
    expect(domain.status).toBe(201);

    const settings = (await call("GET", "/remote-images"))
      .body as RemoteImageSettings;
    // 作成順。
    expect(settings.senders.map((s) => `${s.kind}:${s.value}`)).toEqual([
      "address:news@shop.example",
      "domain:shop.example",
    ]);
    expect(typeof settings.senders[0]?.createdAt).toBe("string");
  });

  it("形が合わないものは 400 (だれでも作れるドメインは、ドメイン単位にできない)", async () => {
    current = owner;
    const bad: unknown[] = [
      { kind: "address", value: "not-an-address" },
      { kind: "domain", value: "gmail.com" },
      { kind: "domain", value: "localhost" },
      { kind: "domain", value: "a b.example" },
      { kind: "group", value: "shop.example" },
      { kind: "address" },
      { kind: "address", value: `${"a".repeat(400)}@example.com` },
    ];
    for (const body of bad) {
      const response = await call("POST", "/remote-images/senders", body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    // フリーメールのアドレス単位ならよい。
    const address = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "friend@gmail.com",
    });
    expect(address.status).toBe(201);
  });

  it("ほかの利用者の差出人は見えず、消せない", async () => {
    current = owner;
    const mine = (await call("GET", "/remote-images"))
      .body as RemoteImageSettings;
    const target = mine.senders[0]?.id as string;

    current = other;
    const theirs = (await call("GET", "/remote-images"))
      .body as RemoteImageSettings;
    expect(theirs.senders).toEqual([]);
    expect(
      (await call("DELETE", `/remote-images/senders/${target}`)).status,
    ).toBe(404);
    // 同じ値を足しても、別の行になる。
    const added = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "news@shop.example",
    });
    expect(added.status).toBe(201);
    expect(added.body.sender.id).not.toBe(target);

    current = owner;
    const after = (await call("GET", "/remote-images"))
      .body as RemoteImageSettings;
    expect(after.senders).toEqual(mine.senders);

    // 自分のものは消せる。もう一度消すと 404。
    expect(
      (await call("DELETE", `/remote-images/senders/${target}`)).status,
    ).toBe(204);
    expect(
      (await call("DELETE", `/remote-images/senders/${target}`)).status,
    ).toBe(404);
    expect(
      (await call("DELETE", "/remote-images/senders/not-a-uuid")).status,
    ).toBe(400);
  });

  it("1 人 1000 件まで", async () => {
    current = other;
    await db
      .delete(imageAllowedSenders)
      .where(eq(imageAllowedSenders.userId, other));
    await db.insert(imageAllowedSenders).values(
      Array.from({ length: MAX_IMAGE_SENDERS }, (_, index) => ({
        userId: other,
        kind: "address" as const,
        value: `user${index}@bulk.example`,
      })),
    );
    const over = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "one-more@bulk.example",
    });
    expect(over.status).toBe(409);
    // 既にあるものは、上限でも返す。
    const existing = await call("POST", "/remote-images/senders", {
      kind: "address",
      value: "user0@bulk.example",
    });
    expect(existing.status).toBe(200);
    await db
      .delete(imageAllowedSenders)
      .where(eq(imageAllowedSenders.userId, other));
  });

  it("リストの状態を返し、本文は返さない", async () => {
    current = owner;
    const fetchedAt = new Date("2026-12-01T00:00:00Z");
    await db.insert(imageFilterLists).values([
      {
        url: "https://lists.example/easyprivacy.txt",
        content:
          "[Adblock Plus 2.0]\n! Title: Test Privacy\n||tracker.example^\n",
        title: "Test Privacy",
        rules: 1,
        fetchedAt,
        checkedAt: fetchedAt,
      },
      {
        url: "https://lists.example/broken.txt",
        lastError: "接続できませんでした。",
        checkedAt: fetchedAt,
      },
    ]);
    const response = await app.request("/remote-images");
    const text = await response.text();
    expect(text).not.toContain("||tracker.example^");
    expect((JSON.parse(text) as RemoteImageSettings).lists).toEqual([
      {
        url: "https://lists.example/broken.txt",
        title: null,
        fetchedAt: null,
        rules: null,
        lastError: "接続できませんでした。",
      },
      {
        url: "https://lists.example/easyprivacy.txt",
        title: "Test Privacy",
        fetchedAt: fetchedAt.toISOString(),
        rules: 1,
        lastError: null,
      },
    ]);
  });

  it("メールの詳細には、本文 (HTML) があるときだけ imageCheck が付く", async () => {
    current = owner;
    const [account] = await db
      .insert(accounts)
      .values({
        userId: owner,
        email: "owner@example.com",
        provider: "generic",
        authType: "password",
        imapHost: "imap.example.com",
        imapPort: 993,
        smtpHost: "smtp.example.com",
        smtpPort: 465,
        username: "owner@example.com",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    const base = {
      accountId: account?.id as string,
      threadKey: "t",
      receivedAt: new Date(),
      bodyFetchedAt: new Date(),
    };
    const [withHtml, textOnly] = await db
      .insert(messages)
      .values([
        {
          ...base,
          messageIdHeader: "<html@example.com>",
          bodyHtml:
            '<p>hi</p><img src="https://tracker.example/o.gif?u=1" width="1" height="1"><img src="https://shop.example/hero.jpg">',
        },
        {
          ...base,
          messageIdHeader: "<text@example.com>",
          bodyText: "hi",
          bodyHtml: null,
        },
      ])
      .returning({ id: messages.id });

    const detail = await call("GET", `/messages/${withHtml?.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.message.imageCheck as ImageCheck).toEqual({
      listAt: "2026-12-01T00:00:00.000Z",
      blocked: ["https://tracker.example/o.gif?u=1"],
    });
    const plain = await call("GET", `/messages/${textOnly?.id}`);
    expect(plain.status).toBe(200);
    expect(plain.body.message).not.toHaveProperty("imageCheck");

    // リストが無ければ、照合なし (listAt: null)。
    await db.delete(imageFilterLists);
    const none = await call("GET", `/messages/${withHtml?.id}`);
    expect(none.body.message.imageCheck).toEqual({ listAt: null, blocked: [] });

    // ほかの利用者のメールは見えない。
    current = other;
    expect((await call("GET", `/messages/${withHtml?.id}`)).status).toBe(404);
  });
});
