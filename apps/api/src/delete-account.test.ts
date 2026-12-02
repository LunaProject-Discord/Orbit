/**
 * Orbit のアカウントの削除 (本人の設定画面からと、管理画面から) を、実際の PostgreSQL で確かめる。
 *
 * 本人の確かめ方 (パスワード、パスワードを持たない人はログインし直した直後)、
 * 消えるもの (メールアカウント・セッション・添付ファイルの置き場)、ほかの利用者に影響しないこと、
 * Better Auth の削除の受け口を出していないことを見る。
 *
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  accounts,
  authAccounts,
  createDb,
  type Database,
  sessions,
  users,
} from "@orbit/db";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdminAuth } from "./admin-auth.js";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";
import { SetupCode } from "./lib/admin-setup.js";
import { EventsHub } from "./lib/events-hub.js";
import { createAdmin } from "./routes/admin.js";

const adminUrl = process.env.DATABASE_URL;
const ORIGIN = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

describe.skipIf(!adminUrl)("アカウントの削除", () => {
  const dbName = `mail_delete_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let app: ReturnType<typeof createApp>;
  let dir: string;
  let signUp: ReturnType<typeof createAuth>;
  let adminToken: string;

  const json = (method: string, path: string, body?: unknown, token?: string) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  /** 利用者を作ってログインし、メールアカウントと添付ファイルを 1 つずつ持たせる。 */
  const createMember = async (mark: string) => {
    const email = `${mark}@example.com`;
    const { user } = await signUp.api.signUpEmail({
      body: { email, name: mark, password: PASSWORD },
    });
    const response = await json("POST", "/v1/auth/sign-in/email", {
      email,
      password: PASSWORD,
    });
    const token = response.headers.get("set-auth-token");
    if (!token) throw new Error(`ログインできませんでした (${mark})。`);
    await db.insert(accounts).values({
      userId: user.id,
      email,
      displayName: mark,
      provider: "generic",
      authType: "password",
      imapHost: "imap.example.com",
      imapPort: 993,
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      username: email,
      credentialsEncrypted: `${mark}-credentials`,
      // 同期ワーカーは動かさない。
      status: "disabled",
    });
    await mkdir(join(dir, user.id), { recursive: true });
    await writeFile(join(dir, user.id, randomUUID()), "attachment");
    return { userId: user.id, token };
  };

  const exists = async (path: string) =>
    stat(path).then(
      () => true,
      () => false,
    );
  const userExists = async (userId: string) =>
    (await db.select({ id: users.id }).from(users).where(eq(users.id, userId)))
      .length > 0;
  const accountCount = async (userId: string) =>
    (
      await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.userId, userId))
    ).length;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const url = new URL(adminUrl as string);
    url.pathname = `/${dbName}`;
    ({ db, pool } = createDb(url.toString()));
    // uuidv7() は PostgreSQL 18 から。古い版で確かめるときだけ、代わりの関数を置く。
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

    dir = await mkdtemp(join(tmpdir(), "mail-delete-"));
    process.env.ATTACHMENTS_DIR = dir;
    const authOptions = {
      db,
      secret: "delete-test-secret-delete-test-secret-delete",
      baseURL: "http://localhost:8787",
      trustedOrigins: [ORIGIN],
    };
    signUp = createAuth({ ...authOptions, allowSignUp: true });
    const adminSignUp = createAdminAuth({ ...authOptions, allowSignUp: true });
    app = createApp({
      db,
      auth: createAuth(authOptions),
      signUpAuth: signUp,
      adminAuth: createAdminAuth(authOptions),
      adminSignUpAuth: adminSignUp,
      setupCode: new SetupCode(() => {}),
      hub: new EventsHub(url.toString()),
      allowedOrigins: [ORIGIN],
      encryptionKey: Buffer.alloc(32, 7),
      allowPrivateMailHosts: false,
      microsoft: null,
      google: null,
      webPushPublicKey: null,
      fcmEnabled: false,
      webOrigin: ORIGIN,
      mailer: null,
      build: { version: "0.0.0-test", commit: null },
      updatePolicy: {
        channel: "stable",
        pinnedVersion: null,
        serverAutoUpdate: false,
        appUpdate: "auto",
      },
      appReleasesDir: null,
      publicUrl: "http://localhost:8787",
    });

    const created = await createAdmin(db, adminSignUp, {
      username: "root",
      name: "管理者",
      password: PASSWORD,
    });
    expect(created.ok).toBe(true);
    const signIn = await json("POST", "/v1/admin/auth/sign-in/username", {
      username: "root",
      password: PASSWORD,
    });
    adminToken = signIn.headers.get("set-auth-token") as string;
    expect(adminToken).toBeTruthy();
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
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("Better Auth の削除の受け口は出していない", async () => {
    const alice = await createMember("alice-hidden");
    for (const path of [
      "/v1/auth/delete-user",
      "/v1/auth/delete-user/callback",
    ]) {
      const response = await json(
        "POST",
        path,
        { password: PASSWORD },
        alice.token,
      );
      expect(response.status).toBe(404);
    }
    expect(await userExists(alice.userId)).toBe(true);
  });

  it("ログインしていなければ削除できない", async () => {
    const response = await json("POST", "/v1/security/delete-account", {
      password: PASSWORD,
    });
    expect(response.status).toBe(401);
  });

  it("パスワードが違う・無いときは削除しない", async () => {
    const alice = await createMember("alice-wrong");
    for (const body of [{ password: "wrong password!!" }, {}]) {
      const response = await json(
        "POST",
        "/v1/security/delete-account",
        body,
        alice.token,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_password" });
    }
    expect(await userExists(alice.userId)).toBe(true);
    expect(await accountCount(alice.userId)).toBe(1);
  });

  it("正しいパスワードなら、本人のデータだけを消してログアウトさせる", async () => {
    const alice = await createMember("alice-ok");
    const bob = await createMember("bob-ok");
    const response = await json(
      "POST",
      "/v1/security/delete-account",
      { password: PASSWORD },
      alice.token,
    );
    expect(response.status).toBe(204);

    expect(await userExists(alice.userId)).toBe(false);
    expect(await accountCount(alice.userId)).toBe(0);
    expect(
      await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, alice.userId)),
    ).toEqual([]);
    expect(await exists(join(dir, alice.userId))).toBe(false);
    // 同じトークンではもう何もできない。
    expect((await json("GET", "/v1/me", undefined, alice.token)).status).toBe(
      401,
    );
    // ログインもできない (同じアドレスの利用者はもういない)。
    const signIn = await json("POST", "/v1/auth/sign-in/email", {
      email: "alice-ok@example.com",
      password: PASSWORD,
    });
    expect(signIn.headers.get("set-auth-token")).toBeNull();

    // ほかの利用者はそのまま。
    expect(await userExists(bob.userId)).toBe(true);
    expect(await accountCount(bob.userId)).toBe(1);
    expect(await exists(join(dir, bob.userId))).toBe(true);
    expect((await json("GET", "/v1/me", undefined, bob.token)).status).toBe(
      200,
    );
  });

  it("パスワードを持たない利用者は、ログインし直した直後だけ削除できる", async () => {
    const carol = await createMember("carol-sso");
    // IdP で作った利用者と同じく、パスワードを持たない状態にする。
    await db
      .update(authAccounts)
      .set({ password: null })
      .where(
        and(
          eq(authAccounts.userId, carol.userId),
          eq(authAccounts.providerId, "credential"),
        ),
      );
    // ログインから時間が経った端末では断る。
    await db
      .update(sessions)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(eq(sessions.userId, carol.userId));
    const stale = await json(
      "POST",
      "/v1/security/delete-account",
      {},
      carol.token,
    );
    expect(stale.status).toBe(403);
    expect(await stale.json()).toEqual({ error: "SESSION_NOT_FRESH" });
    expect(await userExists(carol.userId)).toBe(true);

    await db
      .update(sessions)
      .set({ createdAt: sql`now()` })
      .where(eq(sessions.userId, carol.userId));
    const fresh = await json(
      "POST",
      "/v1/security/delete-account",
      {},
      carol.token,
    );
    expect(fresh.status).toBe(204);
    expect(await userExists(carol.userId)).toBe(false);
  });

  it("管理者は利用者を削除できる (一般の利用者のトークンでは使えない)", async () => {
    const dave = await createMember("dave-admin");
    const erin = await createMember("erin-admin");
    expect(
      (
        await json(
          "DELETE",
          `/v1/admin/users/${dave.userId}`,
          undefined,
          erin.token,
        )
      ).status,
    ).toBe(401);
    expect(await userExists(dave.userId)).toBe(true);

    const response = await json(
      "DELETE",
      `/v1/admin/users/${dave.userId}`,
      undefined,
      adminToken,
    );
    expect(response.status).toBe(204);
    expect(await userExists(dave.userId)).toBe(false);
    expect(await accountCount(dave.userId)).toBe(0);
    expect(await exists(join(dir, dave.userId))).toBe(false);
    expect((await json("GET", "/v1/me", undefined, dave.token)).status).toBe(
      401,
    );

    const again = await json(
      "DELETE",
      `/v1/admin/users/${dave.userId}`,
      undefined,
      adminToken,
    );
    expect(again.status).toBe(404);
    expect(await userExists(erin.userId)).toBe(true);
  });
});
