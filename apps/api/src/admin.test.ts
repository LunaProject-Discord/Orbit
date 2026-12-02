/**
 * 管理者アカウントの API を、実際の PostgreSQL で確かめる。
 *
 * 初回セットアップ (合言葉)、ログイン (名前 + パスワード、2 段階認証)、
 * 管理者と一般の利用者のトークンが互いに使えないこと、許可リスト外の受け口が 404 になることを見る。
 *
 * DATABASE_URL が無い環境では実行しない。接続先に確認用の DB を作り、終わったら消す。
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { adminUsers, createDb, type Database, invitations } from "@orbit/db";
import { sql } from "drizzle-orm";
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
const encryptionKey = Buffer.alloc(32, 7);

/** base32 (RFC 4648) を bytes に戻す。otpauth URI の secret はこの形。 */
function base32Decode(value: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of value.toUpperCase().replace(/=+$/, "")) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`base32 ではない文字: ${char}`);
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/** 認証アプリと同じ TOTP (RFC 6238: HMAC-SHA1、30 秒、6 桁) を計算する。 */
function totp(secretBase32: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac("sha1", base32Decode(secretBase32))
    .update(counter)
    .digest();
  const offset = (hmac[hmac.length - 1] as number) & 0x0f;
  const code =
    (((hmac[offset] as number) & 0x7f) << 24) |
    ((hmac[offset + 1] as number) << 16) |
    ((hmac[offset + 2] as number) << 8) |
    (hmac[offset + 3] as number);
  return String(code % 1_000_000).padStart(6, "0");
}

/** 応答の X-Auth-State (JSON) を、要求の X-Auth-State (「名前=値; 名前=値」) にする。 */
function authStateRequestHeader(response: Response): string {
  const raw = response.headers.get("x-auth-state");
  if (!raw) throw new Error("X-Auth-State が返っていません。");
  const state = JSON.parse(raw) as Record<
    string,
    { value: string; maxAge: number | null }
  >;
  return Object.entries(state)
    .filter(([, entry]) => entry.value !== "")
    .map(([name, entry]) => `${name}=${entry.value}`)
    .join("; ");
}

it.runIf(process.env.CI === "true")("CI では DATABASE_URL がある", () => {
  expect(adminUrl).toBeTruthy();
});

describe.skipIf(!adminUrl)("管理者アカウントの API", () => {
  const dbName = `mail_admin_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let app: ReturnType<typeof createApp>;
  let dir: string;
  let signUp: ReturnType<typeof createAuth>;
  let adminSignUp: ReturnType<typeof createAdminAuth>;
  /** SetupCode に渡した log が受け取った合言葉。 */
  const logged: string[] = [];

  const json = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const setupBody = (over: Record<string, unknown> = {}) => ({
    code: logged.at(-1) ?? "",
    username: "Root",
    name: "最初の管理者",
    password: PASSWORD,
    ...over,
  });
  const adminLogin = async (username: string, password = PASSWORD) => {
    const response = await json("POST", "/v1/admin/auth/sign-in/username", {
      username,
      password,
    });
    return { response, token: response.headers.get("set-auth-token") };
  };
  const adminCount = async () => {
    const result = await db.execute(
      sql`select count(*)::int as n from admin_users`,
    );
    return (result.rows[0] as { n: number }).n;
  };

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

    dir = await mkdtemp(join(tmpdir(), "mail-admin-"));
    process.env.ATTACHMENTS_DIR = dir;
    const authOptions = {
      db,
      secret: "admin-test-secret-admin-test-secret-admin",
      baseURL: "http://localhost:8787",
      trustedOrigins: [ORIGIN],
    };
    signUp = createAuth({ ...authOptions, allowSignUp: true });
    adminSignUp = createAdminAuth({ ...authOptions, allowSignUp: true });
    app = createApp({
      db,
      auth: createAuth(authOptions),
      signUpAuth: signUp,
      adminAuth: createAdminAuth(authOptions),
      adminSignUpAuth: adminSignUp,
      setupCode: new SetupCode((code) => logged.push(code)),
      hub: new EventsHub(url.toString()),
      allowedOrigins: [ORIGIN],
      encryptionKey,
      allowPrivateMailHosts: false,
      microsoft: null,
      google: null,
      webPushPublicKey: "test-public-key",
      fcmEnabled: true,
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
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    // 接続が閉じ終わるまで少しかかることがあるので、消せるまで繰り返す。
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

  // 上から順に実行する (最初は管理者が 0 人で、途中で最初の管理者ができる)。
  describe("初回セットアップ", () => {
    it("管理者が 0 人なら needed: true で、ログインが要る API は 401", async () => {
      const response = await json("GET", "/v1/admin/setup");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ needed: true });
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatch(/^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
      // もう一度呼んでも、合言葉は作り直さない。
      await json("GET", "/v1/admin/setup");
      expect(logged).toHaveLength(1);
      expect((await json("GET", "/v1/admin/me")).status).toBe(401);
    });

    it("合言葉が違うと 403 invalid_code で、作られない", async () => {
      const response = await json(
        "POST",
        "/v1/admin/setup",
        setupBody({ code: "AAAAA-AAAAA-AAAAA-AAAAA" }),
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "invalid_code" });
      expect(await adminCount()).toBe(0);
    });

    it.each([
      ["空白を含む名前", "a b"],
      ["記号を含む名前", "a@b!"],
      ["2 文字の名前", "ab"],
    ])("%s は 400 で、作られない", async (_label, username) => {
      const response = await json(
        "POST",
        "/v1/admin/setup",
        setupBody({ username }),
      );
      expect(response.status).toBe(400);
      expect(await adminCount()).toBe(0);
    });

    it("短いパスワードは 400 password_too_short", async () => {
      const response = await json(
        "POST",
        "/v1/admin/setup",
        setupBody({ password: "short" }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "password_too_short" });
      expect(await adminCount()).toBe(0);
    });

    it("間違いが続くと 429 になる (次のテストで、正しい合言葉はそれでも通ることを確かめる)", async () => {
      let last = 0;
      for (let i = 0; i < 11; i++) {
        last = (
          await json(
            "POST",
            "/v1/admin/setup",
            setupBody({ code: "BBBBB-BBBBB-BBBBB-BBBBB" }),
          )
        ).status;
      }
      expect(last).toBe(429);
      expect(await adminCount()).toBe(0);
    });

    it("同時に 2 回送っても、管理者は 1 人しかできない", async () => {
      const [first, second] = await Promise.all([
        json("POST", "/v1/admin/setup", setupBody()),
        json("POST", "/v1/admin/setup", setupBody()),
      ]);
      expect([first.status, second.status].sort()).toEqual([201, 409]);
      const rejected = first.status === 409 ? first : second;
      expect(await rejected.json()).toEqual({ error: "already_set_up" });
      expect(await adminCount()).toBe(1);
    });

    it("作成後は GET が needed: false、POST は 409 already_set_up", async () => {
      const get = await json("GET", "/v1/admin/setup");
      expect(await get.json()).toEqual({ needed: false });
      const post = await json("POST", "/v1/admin/setup", setupBody());
      expect(post.status).toBe(409);
      expect(await post.json()).toEqual({ error: "already_set_up" });
      expect(await adminCount()).toBe(1);
    });

    it("正しければ 201 で、名前は小文字になる", async () => {
      const [row] = await db.select().from(adminUsers);
      expect(row?.username).toBe("root");
      expect(row?.name).toBe("最初の管理者");
    });
  });

  describe("ログインと許可リスト", () => {
    let token = "";

    it("名前とパスワードでログインでき、set-auth-token が返る", async () => {
      const { response, token: issued } = await adminLogin("root");
      expect(response.status).toBe(200);
      expect(issued).toBeTruthy();
      token = issued as string;
      const me = await json("GET", "/v1/admin/me", undefined, bearer(token));
      expect(me.status).toBe(200);
      const body = (await me.json()) as { admin: { username: string } };
      expect(body.admin.username).toBe("root");
    });

    it("セッションは Cookie では受け付けない (Authorization: Bearer だけ)", async () => {
      const response = await json("GET", "/v1/admin/me", undefined, {
        cookie: `orbit-admin.session_token=${token}`,
      });
      expect(response.status).toBe(401);
    });

    it("名前は大文字小文字を区別せず、パスワード違いは失敗する", async () => {
      expect((await adminLogin("ROOT")).token).toBeTruthy();
      const wrong = await adminLogin("root", "wrong password 123");
      expect(wrong.response.status).toBe(401);
      expect(wrong.token).toBeNull();
    });

    it.each([
      [
        "POST",
        "/sign-in/email",
        { email: "root@admin.orbit.invalid", password: PASSWORD },
      ],
      [
        "POST",
        "/sign-up/email",
        {
          email: "x@admin.orbit.invalid",
          name: "x",
          password: PASSWORD,
          username: "xxx",
        },
      ],
      ["POST", "/update-user", { name: "改名" }],
      ["POST", "/change-email", { newEmail: "new@example.com" }],
      ["POST", "/is-username-available", { username: "someone" }],
      [
        "POST",
        "/request-password-reset",
        { email: "root@admin.orbit.invalid" },
      ],
    ])("許可リストに無い %s %s は 404", async (method, path, body) => {
      const response = await json(
        method,
        `/v1/admin/auth${path}`,
        body,
        bearer(token),
      );
      expect(response.status).toBe(404);
      expect(await adminCount()).toBe(1);
    });

    it("一般の /v1/auth では、管理者の名前やダミーアドレスでログインできない", async () => {
      for (const email of ["root", "root@admin.orbit.invalid"]) {
        const response = await json("POST", "/v1/auth/sign-in/email", {
          email,
          password: PASSWORD,
        });
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.headers.get("set-auth-token")).toBeNull();
      }
    });
  });

  describe("管理者と一般の利用者の分離", () => {
    it("管理者のトークンでは /v1/me と /v1/accounts は 401", async () => {
      const { token } = await adminLogin("root");
      expect(token).toBeTruthy();
      for (const path of ["/v1/me", "/v1/accounts"]) {
        const response = await json(
          "GET",
          path,
          undefined,
          bearer(token as string),
        );
        expect(response.status).toBe(401);
      }
    });

    it("一般の利用者のトークンでは /v1/admin/me は 401", async () => {
      const email = "plain-user@example.com";
      await signUp.api.signUpEmail({
        body: { email, name: "利用者", password: PASSWORD },
      });
      const response = await json("POST", "/v1/auth/sign-in/email", {
        email,
        password: PASSWORD,
      });
      const userToken = response.headers.get("set-auth-token");
      expect(userToken).toBeTruthy();
      // 利用者としては有効なトークン。
      expect(
        (await json("GET", "/v1/me", undefined, bearer(userToken as string)))
          .status,
      ).toBe(200);
      for (const path of [
        "/v1/admin/me",
        "/v1/admin/security",
        "/v1/admin/admins",
        "/v1/admin/users",
      ]) {
        const denied = await json(
          "GET",
          path,
          undefined,
          bearer(userToken as string),
        );
        expect(denied.status).toBe(401);
      }
    });
  });

  describe("管理者の API", () => {
    let token = "";
    let adminId = "";

    it("GET /security、PUT /security/name、GET /admins、GET /users", async () => {
      token = (await adminLogin("root")).token as string;
      const [row] = await db.select().from(adminUsers);
      adminId = row?.id as string;

      const security = await json(
        "GET",
        "/v1/admin/security",
        undefined,
        bearer(token),
      );
      expect(security.status).toBe(200);
      expect(await security.json()).toEqual({
        username: "root",
        twoFactorEnabled: false,
        passkeyCount: 0,
      });

      const rename = await json(
        "PUT",
        "/v1/admin/security/name",
        { name: "  新しい表示名  " },
        bearer(token),
      );
      expect(rename.status).toBe(200);
      expect(await rename.json()).toEqual({ name: "新しい表示名" });
      const me = await json("GET", "/v1/admin/me", undefined, bearer(token));
      expect(
        ((await me.json()) as { admin: { name: string } }).admin.name,
      ).toBe("新しい表示名");
      const empty = await json(
        "PUT",
        "/v1/admin/security/name",
        { name: " " },
        bearer(token),
      );
      expect(empty.status).toBe(400);

      const admins = await json(
        "GET",
        "/v1/admin/admins",
        undefined,
        bearer(token),
      );
      const listed = (await admins.json()) as {
        admins: { id: string; username: string; name: string }[];
      };
      expect(listed.admins.map((a) => a.username)).toEqual(["root"]);
      expect(listed.admins[0]?.id).toBe(adminId);

      const usersResponse = await json(
        "GET",
        "/v1/admin/users",
        undefined,
        bearer(token),
      );
      expect(usersResponse.status).toBe(200);
      const userList = (await usersResponse.json()) as {
        users: { email: string }[];
      };
      // 管理者は利用者の一覧に出ない。
      expect(userList.users.map((u) => u.email)).not.toContain(
        "root@admin.orbit.invalid",
      );
    });

    it("招待を発行すると、createdBy が管理者の id になる", async () => {
      const response = await json(
        "POST",
        "/v1/admin/invitations",
        { label: "テスト" },
        bearer(token),
      );
      expect(response.status).toBe(201);
      const rows = await db.select().from(invitations);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.createdBy).toBe(adminId);
      expect(rows[0]?.label).toBe("テスト");
    });
  });

  describe("利用者の無効化とパスワードでのログインの停止", () => {
    const email = "disable-me@example.com";
    let token = "";
    let userId = "";
    const signIn = (address = email, password = PASSWORD) =>
      json("POST", "/v1/auth/sign-in/email", { email: address, password });
    const countRows = async (table: string) => {
      const result = await db.execute(
        sql.raw(
          `select count(*)::int as n from ${table} where user_id = '${userId}'`,
        ),
      );
      return (result.rows[0] as { n: number }).n;
    };

    it("無効にすると全端末からログアウトし、ログインも API も使えない。戻すとログインできる", async () => {
      token = (await adminLogin("root")).token as string;
      const { user } = await signUp.api.signUpEmail({
        body: { email, name: "無効にする人", password: PASSWORD },
      });
      userId = user.id;
      const first = await signIn();
      const userToken = first.headers.get("set-auth-token") as string;
      expect(userToken).toBeTruthy();
      await db.execute(sql`insert into push_subscriptions
        (user_id, endpoint, p256dh, auth)
        values (${userId}, 'https://push.example.com/1', 'k', 'a')`);
      await db.execute(sql`insert into devices (user_id, name, platform, push_token)
        values (${userId}, '端末', 'android', 'fcm-token')`);

      // 一般の利用者のトークンでは無効にできない。
      expect(
        (
          await json(
            "POST",
            `/v1/admin/users/${userId}/disable`,
            undefined,
            bearer(userToken),
          )
        ).status,
      ).toBe(401);

      const disabled = await json(
        "POST",
        `/v1/admin/users/${userId}/disable`,
        undefined,
        bearer(token),
      );
      expect(disabled.status).toBe(204);
      expect(
        (await json("GET", "/v1/me", undefined, bearer(userToken))).status,
      ).toBe(401);
      expect(await countRows("sessions")).toBe(0);
      expect(await countRows("push_subscriptions")).toBe(0);
      expect(await countRows("devices")).toBe(0);

      // ログインと無効化が重なっても、DB がセッションと通知の送り先を作らせない。
      for (const statement of [
        sql`insert into sessions (user_id, token, expires_at) values (${userId}, ${`raced-${randomUUID()}`}, now() + interval '1 day')`,
        sql`insert into push_subscriptions (user_id, endpoint, p256dh, auth) values (${userId}, 'https://push.example.com/2', 'k', 'a')`,
        sql`insert into devices (user_id, name, platform) values (${userId}, '端末', 'android')`,
      ]) {
        const error = await db.execute(statement).then(
          () => null,
          (cause: unknown) => cause as { cause?: { constraint?: string } },
        );
        expect(error?.cause?.constraint).toBe("user_disabled");
      }
      // 無効にする前に申し込んだメールアドレスの変更も、完了させない (中身だけを読んで断る)。
      const fakeToken = `x.${Buffer.from(JSON.stringify({ email, updateTo: "new@example.com" })).toString("base64url")}.y`;
      const verify = await json(
        "GET",
        `/v1/auth/verify-email?token=${fakeToken}`,
      );
      expect(verify.status).toBe(403);

      // 正しいパスワードでも、セッションは作らない。
      const again = await signIn();
      expect(again.status).toBe(403);
      expect(((await again.json()) as { code: string }).code).toBe(
        "USER_DISABLED",
      );
      expect(again.headers.get("set-auth-token")).toBeNull();
      expect(await countRows("sessions")).toBe(0);
      // パスワードが違えば、無効かどうかは分からない (通常の失敗)。
      const wrong = await signIn(email, "wrong password wrong");
      expect(wrong.status).toBe(401);

      const list = (await (
        await json("GET", "/v1/admin/users", undefined, bearer(token))
      ).json()) as { users: { id: string; disabledAt: string | null }[] };
      expect(list.users.find((u) => u.id === userId)?.disabledAt).toBeTruthy();

      // 2 回目も 204 (何も変わらない)。
      expect(
        (
          await json(
            "POST",
            `/v1/admin/users/${userId}/disable`,
            undefined,
            bearer(token),
          )
        ).status,
      ).toBe(204);

      const enabled = await json(
        "POST",
        `/v1/admin/users/${userId}/enable`,
        undefined,
        bearer(token),
      );
      expect(enabled.status).toBe(204);
      const back = await signIn();
      expect(back.status).toBe(200);
      const backToken = back.headers.get("set-auth-token") as string;
      expect(
        (await json("GET", "/v1/me", undefined, bearer(backToken))).status,
      ).toBe(200);
    });

    it("無効にした時点で残っていたセッションも、API では通さない", async () => {
      const login = await signIn();
      const userToken = login.headers.get("set-auth-token") as string;
      // セッションを消す前にログインが割り込んだ場合を、列だけ変えて再現する。
      await db.execute(
        sql`update users set disabled_at = now() where id = ${userId}`,
      );
      expect(
        (await json("GET", "/v1/me", undefined, bearer(userToken))).status,
      ).toBe(401);
      await db.execute(
        sql`update users set disabled_at = null where id = ${userId}`,
      );
      expect(
        (await json("GET", "/v1/me", undefined, bearer(userToken))).status,
      ).toBe(200);
    });

    it("いない利用者は 404、ID の形が違えば 400", async () => {
      const missing = randomUUID();
      for (const action of ["disable", "enable"]) {
        expect(
          (
            await json(
              "POST",
              `/v1/admin/users/${missing}/${action}`,
              undefined,
              bearer(token),
            )
          ).status,
        ).toBe(404);
      }
      expect(
        (
          await json(
            "POST",
            "/v1/admin/users/not-a-uuid/disable",
            undefined,
            bearer(token),
          )
        ).status,
      ).toBe(400);
    });

    it("パスワードでのログインを止めると、ログイン・再設定・招待での登録を断る。戻すと使える", async () => {
      const existing = await signIn();
      const existingToken = existing.headers.get("set-auth-token") as string;

      const before = await json(
        "GET",
        "/v1/admin/login-settings",
        undefined,
        bearer(token),
      );
      expect(before.status).toBe(200);
      const beforeBody = (await before.json()) as {
        passwordLogin: boolean;
        enabledSsoProviders: number;
        withoutOtherMethod: number;
      };
      expect(beforeBody.passwordLogin).toBe(true);
      expect(beforeBody.enabledSsoProviders).toBe(0);
      expect(beforeBody.withoutOtherMethod).toBeGreaterThanOrEqual(1);

      // 一般の利用者のトークンでは変えられない。
      expect(
        (
          await json(
            "PUT",
            "/v1/admin/login-settings",
            { passwordLogin: false },
            bearer(existingToken),
          )
        ).status,
      ).toBe(401);

      const invitation = (await (
        await json(
          "POST",
          "/v1/admin/invitations",
          { label: "停止中" },
          bearer(token),
        )
      ).json()) as { url: string };
      const inviteToken = new URL(invitation.url).searchParams.get(
        "token",
      ) as string;

      // パスワードを確かめた後の、2 段階認証のコード待ちの値。
      await db.execute(
        sql`insert into verifications (identifier, value, expires_at) values ('2fa-pending', ${userId}, now() + interval '10 minutes')`,
      );
      const off = await json(
        "PUT",
        "/v1/admin/login-settings",
        { passwordLogin: false },
        bearer(token),
      );
      expect(off.status).toBe(200);
      expect(
        ((await off.json()) as { passwordLogin: boolean }).passwordLogin,
      ).toBe(false);

      const pending = await db.execute(
        sql`select count(*)::int as n from verifications where identifier = '2fa-pending'`,
      );
      expect((pending.rows[0] as { n: number }).n).toBe(0);

      const denied = await signIn();
      expect(denied.status).toBe(403);
      expect(((await denied.json()) as { code: string }).code).toBe(
        "PASSWORD_LOGIN_DISABLED",
      );
      // 書き方を変えても通らない。
      for (const path of [
        "/v1/auth//sign-in/email",
        "/v1/auth/sign-in/email/",
        "/v1/auth/SIGN-IN/EMAIL",
        "/v1/auth/sign-in%2Femail",
      ]) {
        const response = await json("POST", path, {
          email,
          password: PASSWORD,
        });
        expect(response.status, path).not.toBe(200);
        expect(response.headers.get("set-auth-token"), path).toBeNull();
      }
      expect(
        (
          await json("POST", "/v1/auth/request-password-reset", {
            email,
            redirectTo: `${ORIGIN}/reset-password`,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await json("POST", "/v1/auth/reset-password", {
            token: "x",
            newPassword: "new password new password",
          })
        ).status,
      ).toBe(403);

      const features = (await (
        await json("GET", "/v1/auth-features")
      ).json()) as { passwordLogin: boolean };
      expect(features.passwordLogin).toBe(false);

      const lookup = await json(
        "GET",
        `/v1/invitations/lookup?token=${encodeURIComponent(inviteToken)}`,
      );
      expect(lookup.status).toBe(403);
      expect(((await lookup.json()) as { error: string }).error).toBe(
        "password_login_disabled",
      );
      const accept = await json("POST", "/v1/invitations/accept", {
        token: inviteToken,
        email: "invited-while-off@example.com",
        name: "招待",
        password: PASSWORD,
      });
      expect(accept.status).toBe(403);
      // 使えない招待のままにしない (戻したら使える)。
      const [unused] = (
        await db.execute(
          sql`select count(*)::int as n from invitations where uses = 0 and label = '停止中'`,
        )
      ).rows as { n: number }[];
      expect(unused?.n).toBe(1);

      // ログイン済みの端末はそのまま使える。
      expect(
        (await json("GET", "/v1/me", undefined, bearer(existingToken))).status,
      ).toBe(200);

      const on = await json(
        "PUT",
        "/v1/admin/login-settings",
        { passwordLogin: true },
        bearer(token),
      );
      expect(on.status).toBe(200);
      expect((await signIn()).status).toBe(200);
      expect(
        (
          await json(
            "GET",
            `/v1/invitations/lookup?token=${encodeURIComponent(inviteToken)}`,
          )
        ).status,
      ).toBe(200);
    });
  });

  describe("招待の使用回数とインスタンスの公開", () => {
    let token = "";
    const accept = (inviteToken: string, address: string) =>
      json("POST", "/v1/invitations/accept", {
        token: inviteToken,
        email: address,
        name: "招待された人",
        password: PASSWORD,
      });
    const issue = async (body: Record<string, unknown>) => {
      const response = await json(
        "POST",
        "/v1/admin/invitations",
        body,
        bearer(token),
      );
      return response;
    };
    const tokenOf = (url: string) =>
      new URL(url).searchParams.get("token") as string;
    type Listed = {
      id: string;
      label: string | null;
      expiresAt: string | null;
      maxUses: number | null;
      uses: number;
      usedBy: { name: string | null; email: string | null; usedAt: string }[];
    };
    const list = async () =>
      (
        (await (
          await json("GET", "/v1/admin/invitations", undefined, bearer(token))
        ).json()) as { invitations: Listed[] }
      ).invitations;

    it("使用回数の上限まで登録でき、使用数と登録した人が一覧に出る", async () => {
      token = (await adminLogin("root")).token as string;
      const response = await issue({
        label: "2 回",
        maxUses: 2,
        expiresInMinutes: null,
      });
      expect(response.status).toBe(201);
      const issued = (await response.json()) as {
        invitation: Listed;
        url: string;
      };
      expect(issued.invitation).toMatchObject({
        maxUses: 2,
        uses: 0,
        expiresAt: null,
        usedBy: [],
      });
      const inviteToken = tokenOf(issued.url);

      expect((await accept(inviteToken, "multi-1@example.com")).status).toBe(
        201,
      );
      expect((await accept(inviteToken, "multi-2@example.com")).status).toBe(
        201,
      );
      // 使い切ったら、確かめる段階から使えない。
      const third = await accept(inviteToken, "multi-3@example.com");
      expect(third.status).toBe(404);
      expect(
        (
          await json(
            "GET",
            `/v1/invitations/lookup?token=${encodeURIComponent(inviteToken)}`,
          )
        ).status,
      ).toBe(404);

      const row = (await list()).find((item) => item.label === "2 回");
      expect(row?.uses).toBe(2);
      expect(row?.usedBy.map((use) => use.email).sort()).toEqual([
        "multi-1@example.com",
        "multi-2@example.com",
      ]);
    });

    it("作成したリンクは、あとから何度でも同じものを受け取れる。DB には暗号化して置く", async () => {
      const issued = (await (
        await issue({ label: "コピー", maxUses: null })
      ).json()) as { invitation: Listed & { copyable: boolean }; url: string };
      expect(issued.invitation.copyable).toBe(true);
      const link = async (id: string, auth = bearer(token)) =>
        json("GET", `/v1/admin/invitations/${id}/link`, undefined, auth);
      for (let i = 0; i < 2; i++) {
        const response = await link(issued.invitation.id);
        expect(response.status).toBe(200);
        expect(((await response.json()) as { url: string }).url).toBe(
          issued.url,
        );
      }
      const value = tokenOf(issued.url);
      const stored = await db.execute(
        sql`select token_encrypted from invitations where id = ${issued.invitation.id}`,
      );
      const encrypted = (stored.rows[0] as { token_encrypted: string })
        .token_encrypted;
      expect(encrypted).toBeTruthy();
      expect(encrypted).not.toContain(value);
      // 一覧には合言葉を入れない。
      expect(JSON.stringify(await list())).not.toContain(value);
      // ログインしていなければ受け取れない。
      expect((await link(issued.invitation.id, {})).status).toBe(401);
      expect((await link("00000000-0000-7000-8000-000000000000")).status).toBe(
        404,
      );
      // 別の招待の行へ写した暗号文は使えない (照合用のハッシュと合わない)。
      const other = (await (await issue({ label: "写し先" })).json()) as {
        invitation: Listed;
      };
      await db.execute(
        sql`update invitations set token_encrypted = ${encrypted} where id = ${other.invitation.id}`,
      );
      expect((await link(other.invitation.id)).status).toBe(409);
      // この仕組みより前の招待 (暗号文なし) は出せない。
      await db.execute(
        sql`update invitations set token_encrypted = null where id = ${other.invitation.id}`,
      );
      expect((await link(other.invitation.id)).status).toBe(409);
      const listed = (await list()).find(
        (item) => item.id === other.invitation.id,
      ) as Listed & { copyable: boolean };
      expect(listed.copyable).toBe(false);
    });

    it("同じ招待を同時に使っても、上限を超えて作られない", async () => {
      const issued = (await (
        await issue({ label: "同時", maxUses: 1 })
      ).json()) as { url: string };
      const inviteToken = tokenOf(issued.url);
      const results = await Promise.all([
        accept(inviteToken, "race-1@example.com"),
        accept(inviteToken, "race-2@example.com"),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
      const row = (await list()).find((item) => item.label === "同時");
      expect(row?.uses).toBe(1);
      expect(row?.usedBy).toHaveLength(1);
    });

    it("登録に失敗したら、数えた回数を戻す", async () => {
      const issued = (await (
        await issue({ label: "戻す", maxUses: 1 })
      ).json()) as { url: string };
      // すでにある利用者のメールアドレスでは作れない。
      const taken = await accept(tokenOf(issued.url), "multi-1@example.com");
      expect(taken.status).toBe(409);
      const row = (await list()).find((item) => item.label === "戻す");
      expect(row?.uses).toBe(0);
    });

    it("メールアドレスを決めた招待は 1 回だけ。期限や回数の範囲外は 400", async () => {
      expect(
        (await issue({ email: "only@example.com", maxUses: 5 })).status,
      ).toBe(400);
      expect(
        (await issue({ email: "only@example.com", maxUses: null })).status,
      ).toBe(400);
      expect((await issue({ maxUses: 0 })).status).toBe(400);
      expect((await issue({ maxUses: 101 })).status).toBe(400);
      expect((await issue({ expiresInMinutes: 10 })).status).toBe(400);
      expect((await issue({ expiresInMinutes: 60 * 24 * 31 })).status).toBe(
        400,
      );
      const ok = await issue({
        label: "無制限",
        maxUses: null,
        expiresInMinutes: 30,
      });
      expect(ok.status).toBe(201);
      const created = ((await ok.json()) as { invitation: Listed }).invitation;
      expect(created.maxUses).toBeNull();
      const minutes =
        (new Date(created.expiresAt as string).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(29);
      expect(minutes).toBeLessThanOrEqual(30);
    });

    it("公開していなければ、招待なしの新規登録を断る。公開すると登録できる", async () => {
      const signUpBody = (address: string) => ({
        name: "公開で登録",
        email: address,
        password: PASSWORD,
      });
      const features = async () =>
        (await (await json("GET", "/v1/auth-features")).json()) as {
          signUp: boolean;
        };

      expect((await features()).signUp).toBe(false);
      const closed = await json(
        "POST",
        "/v1/sign-up",
        signUpBody("open-1@example.com"),
      );
      expect(closed.status).toBe(403);
      expect(((await closed.json()) as { error: string }).error).toBe(
        "registration_closed",
      );

      const settings = await json(
        "GET",
        "/v1/admin/registration",
        undefined,
        bearer(token),
      );
      expect(await settings.json()).toEqual({
        openRegistration: false,
        passwordLogin: true,
      });
      // 一般の利用者や、ログインしていない人は変えられない。
      expect(
        (
          await json("PUT", "/v1/admin/registration", {
            openRegistration: true,
          })
        ).status,
      ).toBe(401);
      const opened = await json(
        "PUT",
        "/v1/admin/registration",
        { openRegistration: true },
        bearer(token),
      );
      expect(opened.status).toBe(200);
      expect((await features()).signUp).toBe(true);

      const created = await json(
        "POST",
        "/v1/sign-up",
        signUpBody("open-1@example.com"),
      );
      expect(created.status).toBe(201);
      // 登録と同時のセッションは残さない。通常の手順でログインできる。
      const sessions = await db.execute(
        sql`select count(*)::int as n from sessions s join users u on u.id = s.user_id where u.email = 'open-1@example.com'`,
      );
      expect((sessions.rows[0] as { n: number }).n).toBe(0);
      expect(
        (
          await json("POST", "/v1/auth/sign-in/email", {
            email: "open-1@example.com",
            password: PASSWORD,
          })
        ).status,
      ).toBe(200);
      // 公開で登録した人のメールアドレスは、確かめたものとして扱わない。
      const verified = await db.execute(
        sql`select email_verified from users where email = 'open-1@example.com'`,
      );
      expect(
        (verified.rows[0] as { email_verified: boolean }).email_verified,
      ).toBe(false);

      const duplicate = await json(
        "POST",
        "/v1/sign-up",
        signUpBody("OPEN-1@example.com"),
      );
      expect(duplicate.status).toBe(409);

      // パスワードでのログインを止めると、公開していても登録できない。
      await json(
        "PUT",
        "/v1/admin/login-settings",
        { passwordLogin: false },
        bearer(token),
      );
      expect((await features()).signUp).toBe(false);
      expect(
        (await json("POST", "/v1/sign-up", signUpBody("open-2@example.com")))
          .status,
      ).toBe(403);
      await json(
        "PUT",
        "/v1/admin/login-settings",
        { passwordLogin: true },
        bearer(token),
      );

      await json(
        "PUT",
        "/v1/admin/registration",
        { openRegistration: false },
        bearer(token),
      );
      expect((await features()).signUp).toBe(false);
    });
  });

  describe("2 段階認証", () => {
    it("有効にすると、ログインは twoFactorRedirect になり、コードでログインできる", async () => {
      const created = await createAdmin(db, adminSignUp, {
        username: "twofa",
        name: "二段階",
        password: PASSWORD,
      });
      expect(created.ok).toBe(true);
      const { token } = await adminLogin("twofa");
      expect(token).toBeTruthy();

      const enable = await json(
        "POST",
        "/v1/admin/auth/two-factor/enable",
        { password: PASSWORD },
        bearer(token as string),
      );
      expect(enable.status).toBe(200);
      const { totpURI } = (await enable.json()) as { totpURI: string };
      const secret = new URL(totpURI).searchParams.get("secret");
      expect(secret).toBeTruthy();

      const verify = await json(
        "POST",
        "/v1/admin/auth/two-factor/verify-totp",
        { code: totp(secret as string) },
        {
          ...bearer(token as string),
          ...(enable.headers.get("x-auth-state")
            ? { "x-auth-state": authStateRequestHeader(enable) }
            : {}),
        },
      );
      expect(verify.status).toBe(200);
      // 有効にした時点で Better Auth はセッションを作り直す (古いトークンは使えなくなる)。
      const renewed = verify.headers.get("set-auth-token");
      expect(renewed).toBeTruthy();
      expect(renewed).not.toBe(token);
      expect(
        (await json("GET", "/v1/admin/me", undefined, bearer(token as string)))
          .status,
      ).toBe(401);
      const security = await json(
        "GET",
        "/v1/admin/security",
        undefined,
        bearer(renewed as string),
      );
      expect(
        ((await security.json()) as { twoFactorEnabled: boolean })
          .twoFactorEnabled,
      ).toBe(true);

      // 次のログインは、パスワードだけでは通らない。
      const login = await adminLogin("twofa");
      expect(login.response.status).toBe(200);
      // Better Auth は set-auth-token を返すが、2 段階認証が済むまでセッションは無く、使えない。
      if (login.token) {
        const early = await json(
          "GET",
          "/v1/admin/me",
          undefined,
          bearer(login.token),
        );
        expect(early.status).toBe(401);
      }
      expect(await login.response.json()).toMatchObject({
        twoFactorRedirect: true,
      });
      const state = JSON.parse(
        login.response.headers.get("x-auth-state") ?? "{}",
      ) as Record<string, unknown>;
      expect(Object.keys(state).length).toBeGreaterThan(0);
      // 管理者用の Cookie の名前は orbit-admin で始まる (利用者のものと取り違えない)。
      for (const name of Object.keys(state)) {
        expect(name.startsWith("orbit-admin")).toBe(true);
      }
      expect(login.response.headers.get("set-cookie")).toBeNull();

      // 状態を返さないコードの確認は通らない。
      const withoutState = await json(
        "POST",
        "/v1/admin/auth/two-factor/verify-totp",
        {
          code: totp(secret as string),
        },
      );
      expect(withoutState.status).toBeGreaterThanOrEqual(400);
      expect(withoutState.headers.get("set-auth-token")).toBeNull();

      // 状態を返し、正しいコードを入れるとログインできる。
      const second = await json(
        "POST",
        "/v1/admin/auth/two-factor/verify-totp",
        { code: totp(secret as string) },
        { "x-auth-state": authStateRequestHeader(login.response) },
      );
      expect(second.status).toBe(200);
      const secondToken = second.headers.get("set-auth-token");
      expect(secondToken).toBeTruthy();
      const me = await json(
        "GET",
        "/v1/admin/me",
        undefined,
        bearer(secondToken as string),
      );
      expect(me.status).toBe(200);
    });
  });
});
