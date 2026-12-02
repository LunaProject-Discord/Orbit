/**
 * なりすましの判定に使う組織の一覧の更新 (取得、使う一覧の決め方、保存済みのメールへの当てはめ) を、
 * 実際の PostgreSQL で確かめる。DATABASE_URL が無い環境では実行しない。
 * 取得は fetch を差し替えて行う (取得元へは接続しない)。
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  activeBrands,
  type Brand,
  BUILTIN_BRAND_LIST,
  checkSender,
  DEFAULT_SENDER_BRAND_LIST_URL,
  SENDER_BRAND_LIST_FORMAT,
  type SenderCheck,
  setActiveBrands,
} from "@orbit/core";
import {
  accounts,
  changes,
  createDb,
  type Database,
  loadActiveBrandList,
  loadSenderBrandLearning,
  loadSenderBrandListUrl,
  messages,
  recordSenderMark,
  SENDER_BRAND_REFRESH_SECONDS,
  SENDER_BRAND_RETRY_SECONDS,
  senderBrandLearned,
  senderBrandLists,
  senderBrandState,
  senderMarks,
  users,
} from "@orbit/db";
import { asc, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { syncSenderBrands } from "./sender-brands.js";

const adminUrl = process.env.DATABASE_URL;

const URL_A = "https://lists.example/brands.json";

const shop: Brand = {
  label: "Example Shop",
  names: ["example shop", "イグザンプル"],
  domains: ["shop.example.com"],
};
const body = (brands: Brand[], revision = 1) =>
  JSON.stringify({ format: SENDER_BRAND_LIST_FORMAT, revision, brands });

describe("SENDER_BRAND_LIST_URL", () => {
  it("未設定なら標準の取得元、空なら取得しない", () => {
    expect(loadSenderBrandListUrl({})).toBe(DEFAULT_SENDER_BRAND_LIST_URL);
    expect(loadSenderBrandListUrl({ SENDER_BRAND_LIST_URL: " " })).toBeNull();
    expect(
      loadSenderBrandListUrl({ SENDER_BRAND_LIST_URL: ` ${URL_A} ` }),
    ).toBe(URL_A);
    expect(() =>
      loadSenderBrandListUrl({ SENDER_BRAND_LIST_URL: "ftp://x.example/a" }),
    ).toThrow(/SENDER_BRAND_LIST_URL/);
    expect(() =>
      loadSenderBrandListUrl({ SENDER_BRAND_LIST_URL: "not a url" }),
    ).toThrow(/SENDER_BRAND_LIST_URL/);
  });
});

describe.skipIf(!adminUrl)("組織の一覧の更新", () => {
  const dbName = `orbit_brands_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let db: Database;
  let userId: string;
  let accountId: string;

  /** URL ごとの応答を返す関数。無い URL は 404。 */
  const responders = new Map<string, (headers: Headers) => Response>();
  const requests: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    requests.push({ url, headers });
    const respond = responders.get(url);
    if (!respond) return new Response("not found", { status: 404 });
    return respond(headers);
  }) as typeof fetch;

  const logs: string[] = [];
  const sync = (now: Date, url: string | null = URL_A, batch?: number) =>
    syncSenderBrands(db, {
      url,
      now,
      fetchImpl,
      batch,
      learning: false,
      pause: async () => {},
      log: (message) => logs.push(message),
    });
  /** 届いたメールから学ぶ設定で、いま学ぶ。 */
  const learn = (now: Date) =>
    syncSenderBrands(db, {
      url: null,
      now,
      learning: true,
      learnDue: () => true,
      pause: async () => {},
      log: (message) => logs.push(message),
    });
  const listRow = async () => (await db.select().from(senderBrandLists))[0];
  const stateRow = async () => (await db.select().from(senderBrandState))[0];

  let serial = 0;
  /** いまの一覧 (activeBrands) で判定した結果を付けて、メールを 1 通入れる。 */
  const addMessage = async (
    name: string,
    address: string,
    check?: SenderCheck | null,
  ) => {
    const from = [{ name, address }];
    const [row] = await db
      .insert(messages)
      .values({
        accountId,
        threadKey: "t",
        receivedAt: new Date(),
        messageIdHeader: `<${++serial}@example.com>`,
        from,
        senderCheck: check === undefined ? checkSender(from[0], null) : check,
      })
      .returning({ id: messages.id });
    return row?.id as string;
  };
  const checkOf = async (id: string) =>
    (
      await db
        .select({ senderCheck: messages.senderCheck })
        .from(messages)
        .where(eq(messages.id, id))
    )[0]?.senderCheck;
  const changedIds = async () =>
    (
      await db
        .select({ entityId: changes.entityId })
        .from(changes)
        .orderBy(asc(changes.seq))
    ).map((row) => row.entityId);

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
      .values({ email: "owner@example.com", name: "owner" })
      .returning({ id: users.id });
    userId = user?.id as string;
    const [account] = await db
      .insert(accounts)
      .values({
        userId,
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
    accountId = account?.id as string;
  }, 120_000);

  beforeEach(async () => {
    responders.clear();
    requests.length = 0;
    logs.length = 0;
    setActiveBrands(null);
    await db.delete(messages);
    await db.delete(changes);
    await db.delete(senderBrandLists);
    await db.delete(senderBrandState);
    await db.delete(senderMarks);
    await db.delete(senderBrandLearned);
  });

  afterEach(() => setActiveBrands(null));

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

  it("取得した一覧を使い、1 日後まで取り直さない。304 なら確認日時だけ進める", async () => {
    const first = new Date("2026-12-01T00:00:00Z");
    responders.set(URL_A, (headers) =>
      headers.get("if-none-match") === '"v1"'
        ? new Response(null, { status: 304 })
        : new Response(body([shop], 4), { headers: { etag: '"v1"' } }),
    );
    const active = await sync(first);
    expect(active).toEqual({ source: "fetched", revision: 4, brands: [shop] });
    expect(activeBrands()).toEqual([shop]);
    expect(await listRow()).toMatchObject({
      url: URL_A,
      brands: [shop],
      revision: 4,
      etag: '"v1"',
      fetchedAt: first,
      checkedAt: first,
      nextCheckAt: new Date(
        first.getTime() + SENDER_BRAND_REFRESH_SECONDS * 1000,
      ),
      lastError: null,
    });
    expect(await stateRow()).toMatchObject({
      source: "fetched",
      revision: 4,
      brandCount: 1,
      appliedBrands: [shop],
    });

    // 時期が来るまでは取得しない。
    await sync(new Date("2026-12-01T12:00:00Z"));
    expect(requests).toHaveLength(1);

    const second = new Date("2026-12-02T00:00:01Z");
    await sync(second);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.headers.get("if-none-match")).toBe('"v1"');
    expect(await listRow()).toMatchObject({
      brands: [shop],
      fetchedAt: first,
      checkedAt: second,
    });
    expect(activeBrands()).toEqual([shop]);
  });

  it("一度も取得できていなければ、組み込みの一覧を使う。1 時間後にやり直す", async () => {
    const first = new Date("2026-12-01T00:00:00Z");
    const active = await sync(first);
    expect(active.source).toBe("builtin");
    expect(activeBrands()).toBe(BUILTIN_BRAND_LIST.brands);
    expect(await listRow()).toMatchObject({
      brands: null,
      fetchedAt: null,
      checkedAt: first,
      nextCheckAt: new Date(
        first.getTime() + SENDER_BRAND_RETRY_SECONDS * 1000,
      ),
      failingSince: first,
      lastError: "取得できませんでした (HTTP 404)。",
    });
    expect(await stateRow()).toMatchObject({
      source: "builtin",
      revision: BUILTIN_BRAND_LIST.revision,
      brandCount: BUILTIN_BRAND_LIST.brands.length,
    });

    await sync(new Date("2026-12-01T00:30:00Z"));
    expect(requests).toHaveLength(1);
    responders.set(URL_A, () => new Response(body([shop])));
    const later = new Date("2026-12-01T01:00:01Z");
    expect((await sync(later)).source).toBe("fetched");
    expect(await listRow()).toMatchObject({
      failingSince: null,
      lastError: null,
      fetchedAt: later,
    });
  });

  it("取得できない・読めない内容のときは、前回取得できた一覧を使い続ける", async () => {
    responders.set(URL_A, () => new Response(body([shop], 2)));
    await sync(new Date("2026-12-01T00:00:00Z"));

    // 読めない内容 (末尾そのもののドメイン)。丸ごと断る。
    responders.set(
      URL_A,
      () =>
        new Response(
          body([shop, { label: "Bad", names: ["bad"], domains: ["co.jp"] }], 3),
        ),
    );
    const second = new Date("2026-12-02T00:00:01Z");
    expect(await sync(second)).toEqual({
      source: "fetched",
      revision: 2,
      brands: [shop],
    });
    expect(await listRow()).toMatchObject({
      brands: [shop],
      revision: 2,
      failingSince: second,
      lastError: "「Bad」のドメイン「co.jp」は使えません。",
    });

    // 取得できない (HTML のエラーページ、接続の失敗)。
    responders.set(URL_A, () => new Response("<html>oops</html>"));
    const third = new Date("2026-12-02T01:00:02Z");
    expect((await sync(third)).brands).toEqual([shop]);
    expect(await listRow()).toMatchObject({
      failingSince: second,
      lastError: "JSON として読めません。",
    });
    responders.set(URL_A, () => {
      throw new Error("network");
    });
    expect((await sync(new Date("2026-12-02T02:00:03Z"))).brands).toEqual([
      shop,
    ]);
    expect((await listRow())?.lastError).toBe("接続できませんでした。");
    expect(activeBrands()).toEqual([shop]);
  });

  it("取得しない設定なら、取得済みの一覧を消して組み込みの一覧に戻す", async () => {
    responders.set(URL_A, () => new Response(body([shop])));
    await sync(new Date("2026-12-01T00:00:00Z"));
    expect(activeBrands()).toEqual([shop]);
    const active = await sync(new Date("2026-12-01T00:01:00Z"), null);
    expect(active.source).toBe("builtin");
    expect(activeBrands()).toBe(BUILTIN_BRAND_LIST.brands);
    expect(await listRow()).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it("標準の取得元では、組み込みの一覧の方が版が新しければ組み込みを使う", async () => {
    const older = BUILTIN_BRAND_LIST.revision - 1;
    await db.insert(senderBrandLists).values([
      { url: DEFAULT_SENDER_BRAND_LIST_URL, brands: [shop], revision: older },
      { url: URL_A, brands: [shop], revision: older },
    ]);
    expect(
      (await loadActiveBrandList(db, DEFAULT_SENDER_BRAND_LIST_URL)).source,
    ).toBe("builtin");
    // 取得元を変えているときは、版の付け方が別なので、取得した一覧を使う。
    expect((await loadActiveBrandList(db, URL_A)).source).toBe("fetched");
    await db
      .update(senderBrandLists)
      .set({ revision: BUILTIN_BRAND_LIST.revision });
    expect(
      (await loadActiveBrandList(db, DEFAULT_SENDER_BRAND_LIST_URL)).source,
    ).toBe("fetched");
  });

  it("一覧が変わったら、変わった組織に関わる保存済みのメールだけ判定を直し、端末へ知らせる", async () => {
    // 組み込みの一覧で判定したメール。
    const fake = await addMessage("Example Shop", "info@evil.example.net");
    const wide = await addMessage(
      "【ＥＸＡＭＰＬＥ ＳＨＯＰ】お知らせ",
      "a@evil.example.net",
    );
    const real = await addMessage("Example Shop", "news@shop.example.com");
    const amazonFake = await addMessage("Amazon", "info@evil.example.net");
    const unrelated = await addMessage("Someone", "a@evil.example.net");
    // 版の古い結果と、まだ結果の無いメールには触らない (ヘッダーの取り直しのときに判定される)。
    const stale = await addMessage("Example Shop", "b@evil.example.net", {
      verified: false,
      warnings: [],
      claimed: null,
      version: 1,
    });
    const pending = await addMessage(
      "Example Shop",
      "c@evil.example.net",
      null,
    );
    expect((await checkOf(fake))?.warnings).toEqual([]);
    expect((await checkOf(amazonFake))?.claimed).toBe("Amazon");

    // 組織が 1 つ足された一覧を取得する。
    responders.set(
      URL_A,
      () => new Response(body([...BUILTIN_BRAND_LIST.brands, shop], 2)),
    );
    await sync(new Date("2026-12-01T00:00:00Z"), URL_A, 2);
    expect(await checkOf(fake)).toMatchObject({
      warnings: ["name_mismatch"],
      claimed: "Example Shop",
      claimedDomains: ["shop.example.com"],
    });
    expect((await checkOf(wide))?.claimed).toBe("Example Shop");
    expect((await checkOf(real))?.warnings).toEqual([]);
    expect((await checkOf(stale))?.warnings).toEqual([]);
    expect(await checkOf(pending)).toBeNull();
    // 変わっていない組織のメールは書き換えない (公式のドメインの記録も足さない)。
    expect((await changedIds()).sort()).toEqual([fake, wide].sort());
    expect(await checkOf(unrelated)).toEqual(
      checkSender({ name: "Someone", address: "a@evil.example.net" }, null),
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("2 通");

    // 変わっていなければ、何もしない。
    await sync(new Date("2026-12-01T00:01:00Z"));
    expect(await changedIds()).toHaveLength(2);
    expect(logs).toHaveLength(1);

    // 公式のドメインが足され、Amazon が一覧から消えた。警告を外す。
    await db.delete(changes);
    responders.set(
      URL_A,
      () =>
        new Response(
          body(
            [
              ...BUILTIN_BRAND_LIST.brands.filter(
                (brand) => brand.label !== "Amazon",
              ),
              { ...shop, domains: [...shop.domains, "evil.example.net"] },
            ],
            3,
          ),
        ),
    );
    await sync(new Date("2026-12-02T00:00:01Z"), URL_A, 2);
    expect(await checkOf(fake)).toMatchObject({
      warnings: [],
      claimed: null,
    });
    expect("claimedDomains" in ((await checkOf(fake)) ?? {})).toBe(false);
    expect(await checkOf(amazonFake)).toMatchObject({
      warnings: [],
      claimed: null,
    });
    expect((await changedIds()).sort()).toEqual(
      [fake, wide, amazonFake].sort(),
    );
    expect((await stateRow())?.revision).toBe(3);
  });

  it("サーバーの更新で組み込みの一覧が変わったときも、保存済みのメールに当てはめる", async () => {
    // 前の版の組み込みの一覧 (Amazon が無かった) を当てはめ終えた状態。
    const before = BUILTIN_BRAND_LIST.brands.filter(
      (brand) => brand.label !== "Amazon",
    );
    setActiveBrands(before);
    const id = await addMessage("Amazon", "info@evil.example.net");
    await db.insert(senderBrandState).values({
      source: "builtin",
      revision: 1,
      brandCount: before.length,
      appliedBrands: before,
    });
    expect((await checkOf(id))?.warnings).toEqual([]);
    await sync(new Date("2026-12-01T00:00:00Z"), null);
    expect((await checkOf(id))?.claimed).toBe("Amazon");
    expect(await changedIds()).toEqual([id]);
  });

  it("証明書で確かめた送信元の表示名を覚え、同じ名前を名乗る別のドメインのメールに警告を付ける", async () => {
    const now = new Date();
    const verified: SenderCheck = {
      verified: true,
      warnings: [],
      claimed: null,
      version: 2,
    };
    // 本物 (確認済み) のメールが 2 通。証明書は商標を確かめたもの。
    const real1 = await addMessage(
      "イグザンプル商店",
      "news@mail.shop.example.com",
      verified,
    );
    await addMessage("イグザンプル商店", "info@shop.example.com", verified);
    await addMessage("お知らせ", "info@shop.example.com", verified);
    await addMessage("お知らせ", "info@shop.example.com", verified);
    // 同じ名前を名乗る、別のドメインのメール (届いたときは一覧に無いので警告なし)。
    const fake = await addMessage(
      "【重要】イグザンプル商店",
      "a@evil.example.net",
    );
    const similar = await addMessage(
      "イグザンプル商店街",
      "a@evil.example.net",
    );
    const notice = await addMessage("お知らせ", "a@evil.example.net");
    await recordSenderMark(db, {
      domain: "shop.example.com",
      organization: "株式会社イグザンプル商店",
      markType: "Registered Mark",
    });

    const active = await learn(now);
    expect(active.learned).toBe(1);
    expect(active.brands.at(-1)).toEqual({
      label: "イグザンプル商店",
      names: ["イグザンプル商店"],
      domains: ["example.com"],
      match: "exact",
    });
    expect(await db.select().from(senderBrandLearned)).toMatchObject([
      {
        organization: "株式会社イグザンプル商店",
        label: "イグザンプル商店",
        names: ["イグザンプル商店"],
        domains: ["example.com"],
      },
    ]);
    expect(await checkOf(fake)).toMatchObject({
      warnings: ["name_mismatch"],
      claimed: "イグザンプル商店",
      claimedDomains: ["example.com"],
    });
    // 本物、名前を含むだけの別の名前、どの会社も使う名前には付けない。
    expect((await checkOf(real1))?.warnings).toEqual([]);
    expect((await checkOf(similar))?.warnings).toEqual([]);
    expect((await checkOf(notice))?.warnings).toEqual([]);
    expect(await changedIds()).toEqual([fake]);
    expect(await stateRow()).toMatchObject({
      learnedCount: 1,
      brandCount: BUILTIN_BRAND_LIST.brands.length + 1,
    });

    // 学ばない設定にすると、自動で足した組織を使わず、警告も外れる。
    await sync(now, null);
    expect((await checkOf(fake))?.warnings).toEqual([]);
    expect((await stateRow())?.learnedCount).toBe(0);
  });

  it("商標を確かめていない証明書、古い証明書、通数の足りない名前からは学ばない", async () => {
    const now = new Date();
    const verified: SenderCheck = {
      verified: true,
      warnings: [],
      claimed: null,
      version: 2,
    };
    for (const domain of [
      "prior.example.com",
      "old.example.org",
      "once.example.jp",
    ]) {
      await addMessage("イグザンプル商店", `a@${domain}`, verified);
    }
    await addMessage("イグザンプル商店", "b@prior.example.com", verified);
    await addMessage("イグザンプル商店", "b@old.example.org", verified);
    // 確認済みでないメールは数えない。
    await addMessage("イグザンプル商店", "b@once.example.jp");
    await recordSenderMark(db, {
      domain: "prior.example.com",
      organization: "株式会社イグザンプル商店",
      markType: "Prior Use Mark",
    });
    await recordSenderMark(
      db,
      {
        domain: "old.example.org",
        organization: "株式会社イグザンプル商店",
        markType: "Registered Mark",
      },
      new Date(now.getTime() - 40 * 86_400_000),
    );
    await recordSenderMark(db, {
      domain: "once.example.jp",
      organization: "株式会社イグザンプル商店",
      markType: "Registered Mark",
    });
    expect((await learn(now)).learned).toBe(0);
    expect(await db.select().from(senderBrandLearned)).toEqual([]);
  });

  it("SENDER_BRAND_LEARNING を読む (既定は学ぶ)", () => {
    expect(loadSenderBrandLearning({})).toBe(true);
    expect(loadSenderBrandLearning({ SENDER_BRAND_LEARNING: "true" })).toBe(
      true,
    );
    expect(loadSenderBrandLearning({ SENDER_BRAND_LEARNING: " False " })).toBe(
      false,
    );
    expect(loadSenderBrandLearning({ SENDER_BRAND_LEARNING: "0" })).toBe(false);
  });

  it("変わった組織が多いときは、語で絞らずに確かめる", async () => {
    const many: Brand[] = Array.from({ length: 120 }, (_, at) => ({
      label: `Brand ${at}`,
      names: [`brandword${at}`],
      domains: [`brand${at}.example.com`],
    }));
    const hit = await addMessage("BrandWord77 Support", "x@evil.example.net");
    const miss = await addMessage("Someone", "x@evil.example.net");
    responders.set(URL_A, () => new Response(body(many, 9)));
    await sync(new Date("2026-12-01T00:00:00Z"), URL_A, 1);
    expect((await checkOf(hit))?.claimed).toBe("Brand 77");
    expect((await checkOf(miss))?.warnings).toEqual([]);
    expect(await changedIds()).toEqual([hit]);
  });
});
