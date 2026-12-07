/**
 * アカウントのプロフィール写真 (account_photos、@orbit/db の account-photos.ts) を、
 * 実際の PostgreSQL で確かめる。DATABASE_URL が無い環境では実行しない。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  accountPhotoDue,
  accountPhotos,
  accounts,
  changes,
  createDb,
  type Database,
  refreshAccountPhoto,
  removeUploadedAccountPhoto,
  saveAccountPhoto,
  users,
} from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const adminUrl = process.env.DATABASE_URL;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const OTHER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
const PICTURE = "https://lh3.googleusercontent.com/a/me=s96-c";

function image(body: Buffer) {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: { "Content-Type": "image/jpeg" },
  });
}

describe.skipIf(!adminUrl)("アカウントのプロフィール写真", () => {
  const dbName = `mail_account_photos_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client | undefined;
  let db: Database;
  let pool: pg.Pool | undefined;
  let userId: string;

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
      .values({ name: "a", email: `${randomUUID()}@example.com` })
      .returning({ id: users.id });
    if (!user) throw new Error("利用者を作れませんでした。");
    userId = user.id;
  });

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

  async function addAccount() {
    const [row] = await db
      .insert(accounts)
      .values({
        userId,
        email: `${randomUUID()}@example.com`,
        provider: "gmail",
        authType: "oauth2",
        username: "x",
        credentialsEncrypted: "x",
        status: "disabled",
      })
      .returning({ id: accounts.id });
    if (!row) throw new Error("アカウントを作れませんでした。");
    return { id: row.id, userId };
  }

  async function state(accountId: string) {
    const [account] = await db
      .select({ photoHash: accounts.photoHash })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    const [photo] = await db
      .select()
      .from(accountPhotos)
      .where(eq(accountPhotos.accountId, accountId));
    const recorded = await db
      .select({ entityId: changes.entityId })
      .from(changes)
      .where(eq(changes.entityId, accountId));
    return {
      hash: account?.photoHash ?? null,
      photo,
      changes: recorded.length,
    };
  }

  it("Google の写真を保存し、picture の URL が同じなら画像を取り直さない", async () => {
    const account = await addAccount();
    expect(await accountPhotoDue(db, account.id)).toBe(true);
    const fetchFn = vi.fn<typeof fetch>(async (input) =>
      String(input).includes("userinfo")
        ? Response.json({ picture: PICTURE })
        : image(JPEG),
    );
    const source = { kind: "google", accessToken: "t" } as const;
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(true);
    const first = await state(account.id);
    expect(first.hash).toHaveLength(16);
    expect(first.photo?.data).toEqual(JPEG);
    expect(first.photo?.hash).toBe(first.hash);
    expect(first.photo?.remoteTag).toBe(PICTURE);
    expect(first.changes).toBe(1);
    expect(await accountPhotoDue(db, account.id)).toBe(false);
    expect(
      await accountPhotoDue(db, account.id, Date.now() + 25 * 60 * 60 * 1000),
    ).toBe(true);

    fetchFn.mockClear();
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(false);
    // userinfo だけ問い合わせ、画像は取りに行かない。
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect((await state(account.id)).changes).toBe(1);
  });

  it("写真が変わったら hash を変えて知らせ、無くなったら null にする", async () => {
    const account = await addAccount();
    let body = JPEG;
    let found = true;
    const fetchFn = vi.fn<typeof fetch>(async () =>
      found ? image(body) : new Response(null, { status: 404 }),
    );
    const source = { kind: "microsoft", accessToken: "t" } as const;
    await refreshAccountPhoto(db, account, source, fetchFn);
    const first = await state(account.id);

    // 同じ写真なら変えない。
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(false);
    expect((await state(account.id)).changes).toBe(first.changes);

    body = OTHER;
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(true);
    const second = await state(account.id);
    expect(second.hash).not.toBe(first.hash);
    expect(second.changes).toBe(first.changes + 1);

    found = false;
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(true);
    const third = await state(account.id);
    expect(third.hash).toBeNull();
    expect(third.photo?.data).toBeNull();
    // 写真が無かったことも覚え、しばらく取りに行かない。
    expect(await accountPhotoDue(db, account.id)).toBe(false);
  });

  it("取得に失敗したら投げ、保存してあった写真は残す", async () => {
    const account = await addAccount();
    const source = { kind: "microsoft", accessToken: "t" } as const;
    await refreshAccountPhoto(db, account, source, async () => image(JPEG));
    const before = await state(account.id);
    await expect(
      refreshAccountPhoto(
        db,
        account,
        source,
        async () => new Response(null, { status: 503 }),
      ),
    ).rejects.toThrow();
    const after = await state(account.id);
    expect(after.hash).toBe(before.hash);
    expect(after.photo?.data).toEqual(JPEG);
  });

  it("アカウントを消したら写真も消える", async () => {
    const account = await addAccount();
    await refreshAccountPhoto(
      db,
      account,
      { kind: "microsoft", accessToken: "t" },
      async () => image(JPEG),
    );
    await db.delete(accounts).where(eq(accounts.id, account.id));
    const rows = await db
      .select()
      .from(accountPhotos)
      .where(eq(accountPhotos.accountId, account.id));
    expect(rows).toEqual([]);
  });

  it("載せた画像は、Google / Microsoft の写真で上書きしない。外すと取得元の写真に戻せる", async () => {
    const account = await addAccount();
    await saveAccountPhoto(db, account, {
      source: "upload",
      image: { contentType: "image/jpeg", data: OTHER },
      remoteTag: null,
    });
    const uploaded = await state(account.id);
    const [row] = await db
      .select({ photoSource: accounts.photoSource })
      .from(accounts)
      .where(eq(accounts.id, account.id));
    expect(row?.photoSource).toBe("upload");
    // 確かめ直す頃にならず、取りに行っても上書きしない。
    expect(
      await accountPhotoDue(db, account.id, Date.now() + 48 * 60 * 60 * 1000),
    ).toBe(false);
    const fetchFn = vi.fn(async () => image(JPEG));
    const source = { kind: "microsoft", accessToken: "t" } as const;
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await state(account.id)).hash).toBe(uploaded.hash);

    expect(await removeUploadedAccountPhoto(db, account)).toBe(true);
    const removed = await state(account.id);
    expect(removed.hash).toBeNull();
    expect(removed.photo).toBeUndefined();
    expect(removed.changes).toBe(uploaded.changes + 1);
    expect(await accountPhotoDue(db, account.id)).toBe(true);
    expect(await refreshAccountPhoto(db, account, source, fetchFn)).toBe(true);
    const [after] = await db
      .select({ photoSource: accounts.photoSource })
      .from(accounts)
      .where(eq(accounts.id, account.id));
    expect(after?.photoSource).toBe("microsoft");
    // 載せた画像が無ければ、外すものは無い。
    expect(await removeUploadedAccountPhoto(db, account)).toBe(false);
  });
});
