/**
 * 共有メールボックス (Microsoft 365) の追加・ログインし直し・削除を、実際の PostgreSQL で確かめる。
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  encryptCredentials,
  MICROSOFT_SCOPES,
  MICROSOFT_SHARED_SCOPES,
} from "@orbit/core";
import { accounts, changes, createDb, type Database, users } from "@orbit/db";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import { accountRoutes } from "./accounts.js";

const adminUrl = process.env.DATABASE_URL;

type Json = Record<string, unknown>;

const BASE_SCOPE = MICROSOFT_SCOPES.join(" ");
const SHARED_SCOPE = [...MICROSOFT_SCOPES, ...MICROSOFT_SHARED_SCOPES].join(
  " ",
);

describe.skipIf(!adminUrl)("共有メールボックス", () => {
  const dbName = `mail_shared_mailbox_${randomUUID().replaceAll("-", "")}`;
  const encryptionKey = randomBytes(32);
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let app: Hono<AppEnv>;
  let userId: string;

  /** トークンの引き換え・更新で返す scope と、プロフィールのメールアドレス。 */
  let tokenScope = "";
  let profileEmail = "";
  /** 読めることにする共有メールボックス (小文字)。 */
  const accessible = new Set<string>();
  /** トークンの更新で求められた scope。 */
  const refreshScopes: string[] = [];

  const request = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : {}) as Json,
    };
  };

  const addParent = async (
    overrides: Partial<typeof accounts.$inferInsert>,
  ) => {
    const email = `${randomUUID()}@contoso.example`;
    const [row] = await db
      .insert(accounts)
      .values({
        userId,
        email,
        provider: "microsoft",
        authType: "oauth2",
        protocol: "graph",
        username: email,
        credentialsEncrypted: encryptCredentials(
          { type: "oauth2", refreshToken: "parent-refresh" },
          encryptionKey,
          userId,
        ),
        ...overrides,
      })
      .returning({ id: accounts.id, email: accounts.email });
    if (!row) throw new Error("アカウントを作れませんでした。");
    return row;
  };

  const authorize = async (body: Json) => {
    const result = await request("POST", "/accounts/microsoft/authorize", body);
    expect(result.status).toBe(200);
    const url = new URL(result.body.url as string);
    return {
      state: url.searchParams.get("state") as string,
      scope: url.searchParams.get("scope") as string,
      loginHint: url.searchParams.get("login_hint"),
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
    const [user] = await db
      .insert(users)
      .values({ email: "owner@example.com", name: "owner" })
      .returning({ id: users.id });
    if (!user) throw new Error("利用者を作れませんでした。");
    userId = user.id;

    const fetchImpl = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const target = String(input instanceof Request ? input.url : input);
      if (target.includes("/token")) {
        const params = new URLSearchParams(String(init?.body ?? ""));
        if (params.get("grant_type") === "refresh_token") {
          refreshScopes.push(params.get("scope") ?? "");
        }
        return Response.json({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
          scope: tokenScope,
        });
      }
      const users = /graph\.microsoft\.com\/v1\.0\/users\/([^/]+)\//.exec(
        target,
      );
      if (users?.[1]) {
        const address = decodeURIComponent(users[1]).toLowerCase();
        return accessible.has(address)
          ? Response.json({ id: "inbox" })
          : Response.json(
              { error: { code: "ErrorAccessDenied" } },
              { status: 403 },
            );
      }
      if (target.includes("graph.microsoft.com/v1.0/me")) {
        return Response.json({ mail: profileEmail, displayName: "Me" });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: userId, email: "owner@example.com", name: "owner" });
      await next();
    });
    app.route(
      "/accounts",
      accountRoutes(
        {
          db,
          encryptionKey,
          allowPrivateMailHosts: true,
          microsoft: {
            config: {
              clientId: "id",
              clientSecret: "secret",
              tenant: "common",
            },
            redirectUri: "https://web.example/oauth/microsoft",
          },
          google: null,
        },
        {
          fetchImpl,
          verifyImap: async () => ({ ok: true }),
          verifyPop3: async () => ({ ok: true }),
          verifySmtp: async () => ({ ok: true }),
        },
      ),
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

  it("共有の権限が無い親には足せず、409 consent_required を返す", async () => {
    const parent = await addParent({ oauthScopes: BASE_SCOPE });
    accessible.add("team1@contoso.example");
    const result = await request(
      "POST",
      `/accounts/${parent.id}/shared-mailboxes`,
      { email: "team1@contoso.example" },
    );
    expect(result).toEqual({
      status: 409,
      body: { error: "consent_required" },
    });
  });

  it("共有の権限がある親なら、読めるか確かめてから別のアカウントとして足す", async () => {
    const parent = await addParent({ oauthScopes: SHARED_SCOPE });
    accessible.add("team2@contoso.example");
    tokenScope = SHARED_SCOPE;
    refreshScopes.length = 0;
    const result = await request(
      "POST",
      `/accounts/${parent.id}/shared-mailboxes`,
      { email: "team2@contoso.example", sentTo: "parent" },
    );
    expect(result.status).toBe(201);
    expect(result.body.account).toMatchObject({
      email: "team2@contoso.example",
      protocol: "graph",
      sharedParentId: parent.id,
      sharedSentTo: "parent",
      calendarEnabled: false,
      calendarConsent: "not_applicable",
      mailConsent: "granted",
      photoConsent: "not_applicable",
    });
    // トークンは共有の権限付きで取り直す。
    expect(refreshScopes.at(-1)?.split(" ")).toEqual(
      expect.arrayContaining(MICROSOFT_SHARED_SCOPES),
    );

    // 同じアドレスは二重に足せない。
    const again = await request(
      "POST",
      `/accounts/${parent.id}/shared-mailboxes`,
      { email: "TEAM2@contoso.example" },
    );
    expect(again).toEqual({ status: 409, body: { error: "account_exists" } });

    // 控えの置き場所は変えられ、カレンダーはオンにできない。
    const id = (result.body.account as Json).id as string;
    const patched = await request("PATCH", `/accounts/${id}`, {
      sharedSentTo: "shared",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.account).toMatchObject({ sharedSentTo: "shared" });
    expect(
      await request("PATCH", `/accounts/${id}`, { calendarEnabled: true }),
    ).toEqual({ status: 409, body: { error: "calendar_unavailable" } });
    // ふつうのアカウントの控えの置き場所は変えられない。
    expect(
      (
        await request("PATCH", `/accounts/${parent.id}`, {
          sharedSentTo: "shared",
        })
      ).status,
    ).toBe(404);
  });

  it("読めない共有メールボックスと、親と同じアドレスは足さない", async () => {
    const parent = await addParent({ oauthScopes: SHARED_SCOPE });
    tokenScope = SHARED_SCOPE;
    expect(
      await request("POST", `/accounts/${parent.id}/shared-mailboxes`, {
        email: "nope@contoso.example",
      }),
    ).toEqual({ status: 422, body: { error: "mailbox_inaccessible" } });
    expect(
      await request("POST", `/accounts/${parent.id}/shared-mailboxes`, {
        email: parent.email.toUpperCase(),
      }),
    ).toEqual({ status: 422, body: { error: "same_as_parent" } });
    const rows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.sharedParentId, parent.id));
    expect(rows).toEqual([]);
  });

  it("ログインし直しで共有の権限を求め、終わったら頼まれた共有メールボックスを足す", async () => {
    const parent = await addParent({ oauthScopes: BASE_SCOPE });
    accessible.add("team3@contoso.example");
    const { state, scope } = await authorize({
      accountId: parent.id,
      sharedMailbox: { email: "team3@contoso.example", sentTo: "shared" },
    });
    expect(scope.split(" ")).toEqual(
      expect.arrayContaining(MICROSOFT_SHARED_SCOPES),
    );
    profileEmail = parent.email;
    tokenScope = SHARED_SCOPE;
    const result = await request("POST", "/accounts/microsoft/complete", {
      code: "code",
      state,
    });
    expect(result.status).toBe(200);
    expect(result.body.sharedMailbox).toMatchObject({
      account: {
        email: "team3@contoso.example",
        sharedParentId: parent.id,
        sharedSentTo: "shared",
      },
    });
    const [row] = await db
      .select({ oauthScopes: accounts.oauthScopes })
      .from(accounts)
      .where(eq(accounts.id, parent.id));
    expect(row?.oauthScopes).toBe(SHARED_SCOPE);
  });

  it("Microsoft のアカウントが無くても、ログインで追加したアカウントの下に足す", async () => {
    accessible.add("team6@contoso.example");
    const { state, scope } = await authorize({
      sharedMailbox: {
        email: "team6@contoso.example",
        sentTo: "shared",
        displayName: "窓口",
      },
    });
    expect(scope.split(" ")).toEqual(
      expect.arrayContaining(MICROSOFT_SHARED_SCOPES),
    );
    profileEmail = "new-parent@contoso.example";
    tokenScope = SHARED_SCOPE;
    const result = await request("POST", "/accounts/microsoft/complete", {
      code: "code",
      state,
    });
    expect(result.status).toBe(201);
    const parentId = (result.body.account as Json).id;
    expect(result.body.sharedMailbox).toMatchObject({
      account: {
        email: "team6@contoso.example",
        displayName: "窓口",
        sharedParentId: parentId,
      },
    });
  });

  it("共有メールボックスのログインし直しは親で行い、親を直すと共有メールボックスも再開する", async () => {
    const parent = await addParent({ oauthScopes: SHARED_SCOPE });
    accessible.add("team4@contoso.example");
    tokenScope = SHARED_SCOPE;
    const added = await request(
      "POST",
      `/accounts/${parent.id}/shared-mailboxes`,
      { email: "team4@contoso.example" },
    );
    const sharedId = (added.body.account as Json).id as string;
    await db
      .update(accounts)
      .set({ status: "auth_required", lastError: "ログインし直してください" })
      .where(eq(accounts.id, sharedId));

    // 共有メールボックスを指定しても、親のアドレスでログインし、共有の権限も求める。
    const { state, scope, loginHint } = await authorize({
      accountId: sharedId,
    });
    expect(loginHint).toBe(parent.email);
    expect(scope.split(" ")).toEqual(
      expect.arrayContaining(MICROSOFT_SHARED_SCOPES),
    );
    profileEmail = parent.email;
    const result = await request("POST", "/accounts/microsoft/complete", {
      code: "code",
      state,
    });
    expect(result.status).toBe(200);
    expect((result.body.account as Json).id).toBe(parent.id);
    const [shared] = await db
      .select({ status: accounts.status, lastError: accounts.lastError })
      .from(accounts)
      .where(eq(accounts.id, sharedId));
    expect(shared).toEqual({ status: "active", lastError: null });
  });

  it("親を消すと共有メールボックスも消え、端末に消えたことを知らせる", async () => {
    const parent = await addParent({ oauthScopes: SHARED_SCOPE });
    accessible.add("team5@contoso.example");
    tokenScope = SHARED_SCOPE;
    const added = await request(
      "POST",
      `/accounts/${parent.id}/shared-mailboxes`,
      { email: "team5@contoso.example" },
    );
    const sharedId = (added.body.account as Json).id as string;
    expect((await request("DELETE", `/accounts/${parent.id}`)).status).toBe(
      204,
    );
    expect(
      await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, sharedId)),
    ).toEqual([]);
    const deleted = await db
      .select({ id: changes.entityId })
      .from(changes)
      .where(and(eq(changes.entityId, sharedId), eq(changes.op, "delete")));
    expect(deleted).toHaveLength(1);
  });
});
