import {
  type Brand,
  BUILTIN_BRAND_LIST,
  DEFAULT_SENDER_BRAND_LIST_URL,
  parseBrandListText,
  storedBrands,
} from "@orbit/core";
import { eq, ne, sql } from "drizzle-orm";
import type { Database } from "./index.js";
import { fetchListText } from "./list-fetch.js";
import { senderBrandLists, senderBrandState } from "./schema.js";

/**
 * なりすましの判定に使う組織の一覧 (@orbit/core の sender-brands.json) の更新
 * (docs/sender-auth.md の「組織の一覧の更新」)。
 *
 * - worker が取得元 (環境変数 SENDER_BRAND_LIST_URL、標準はリポジトリの main にある同じファイル)
 *   から 1 日 1 回取得し、確かめて整えた一覧を DB に置く (refreshDueSenderBrandList)。
 * - 取得できない・読めない内容だったときは、前回取得できた一覧をそのまま使い、1 時間後にやり直す。
 *   一度も取得できていなければ、アプリに組み込んだ一覧を使う (loadActiveBrandList)。
 */

/** 取得の間隔 (1 日)。 */
export const SENDER_BRAND_REFRESH_SECONDS = 24 * 60 * 60;
/** 取得できなかったときに、やり直すまでの間隔 (1 時間)。 */
export const SENDER_BRAND_RETRY_SECONDS = 60 * 60;
/** 取得する大きさの上限。 */
export const SENDER_BRAND_MAX_BYTES = 2 * 1024 * 1024;
/** 取得を待つ長さ。 */
export const SENDER_BRAND_TIMEOUT_MS = 30_000;

/**
 * 環境変数 SENDER_BRAND_LIST_URL を読む。未設定なら標準の取得元、空なら取得しない (null)。
 * http(s) の URL でなければ止める。
 */
export function loadSenderBrandListUrl(
  env: Record<string, string | undefined>,
): string | null {
  const raw = env.SENDER_BRAND_LIST_URL;
  if (raw === undefined) return DEFAULT_SENDER_BRAND_LIST_URL;
  const url = raw.trim();
  if (!url) return null;
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {}
  if (parsed?.protocol !== "https:" && parsed?.protocol !== "http:") {
    throw new Error(
      `SENDER_BRAND_LIST_URL の「${url}」は http(s) の URL ではありません。`,
    );
  }
  return url;
}

export type SenderBrandRefreshOptions = {
  /** 取得元。null なら取得せず、取得済みの一覧も消す (組み込みの一覧を使う)。 */
  url: string | null;
  now?: Date;
  /** 取得の方法 (テストで差し替える)。 */
  fetchImpl?: typeof fetch;
};

const after = (now: Date, seconds: number) =>
  new Date(now.getTime() + seconds * 1000);

/**
 * 取得元の行をそろえ、確認の時期が来ていれば取得し直す (前回の取得から 1 日、取得できなかった
 * ときは 1 時間後)。変わっていなければ (304) 確認した日時だけを進める。取得できない・読めない
 * 内容だったときは、前回の一覧を残して理由を記録する。確認したら true。
 */
export async function refreshDueSenderBrandList(
  db: Database,
  { url, now = new Date(), fetchImpl = fetch }: SenderBrandRefreshOptions,
): Promise<boolean> {
  if (url === null) {
    await db.delete(senderBrandLists);
    return false;
  }
  await db.delete(senderBrandLists).where(ne(senderBrandLists.url, url));
  await db
    .insert(senderBrandLists)
    .values({ url })
    .onConflictDoNothing({ target: senderBrandLists.url });
  const where = eq(senderBrandLists.url, url);
  const [row] = await db
    .select({
      hasBrands: sql<boolean>`${senderBrandLists.brands} is not null`,
      etag: senderBrandLists.etag,
      lastModified: senderBrandLists.lastModified,
      checkedAt: senderBrandLists.checkedAt,
      nextCheckAt: senderBrandLists.nextCheckAt,
    })
    .from(senderBrandLists)
    .where(where);
  if (!row) return false;
  // 一度も確認していない行 (足したばかりの URL) は、すぐに取得する。
  if (row.checkedAt !== null && row.nextCheckAt > now) return false;

  const failed = (message: string) =>
    db
      .update(senderBrandLists)
      .set({
        checkedAt: now,
        nextCheckAt: after(now, SENDER_BRAND_RETRY_SECONDS),
        failingSince: sql`coalesce(${senderBrandLists.failingSince}, ${now})`,
        lastError: message,
      })
      .where(where);

  const result = await fetchListText(url, {
    // 一覧を持っていなければ、条件を付けずに取り直す。
    validators: row.hasBrands
      ? { etag: row.etag, lastModified: row.lastModified }
      : null,
    accept: "application/json, text/plain;q=0.9, */*;q=0.5",
    userAgent: "Orbit/1.0 (sender brand list updater)",
    maxBytes: SENDER_BRAND_MAX_BYTES,
    timeoutMs: SENDER_BRAND_TIMEOUT_MS,
    tooLargeMessage: `一覧が大きすぎます (${SENDER_BRAND_MAX_BYTES / 1024 / 1024} MB まで)。`,
    fetchImpl,
  });
  if (result.status === "error") {
    await failed(result.message);
    return true;
  }
  const checked = {
    checkedAt: now,
    nextCheckAt: after(now, SENDER_BRAND_REFRESH_SECONDS),
    failingSince: null,
    lastError: null,
  };
  if (result.status === "not_modified") {
    await db.update(senderBrandLists).set(checked).where(where);
    return true;
  }
  const parsed = parseBrandListText(result.content);
  if (!parsed.ok) {
    await failed(parsed.error);
    return true;
  }
  await db
    .update(senderBrandLists)
    .set({
      ...checked,
      brands: parsed.list.brands,
      revision: parsed.list.revision,
      etag: result.etag,
      lastModified: result.lastModified,
      fetchedAt: now,
    })
    .where(where);
  return true;
}

/** いま判定に使う一覧と、その出どころ。 */
export type ActiveBrandList = {
  /** fetched = 取得した一覧、builtin = アプリに組み込んだ一覧。 */
  source: "fetched" | "builtin";
  revision: number;
  /** 判定に使う一覧。自動で足した組織 (learned) を含む。 */
  brands: Brand[];
  /** brands のうち、届いたメールから自動で足した組織の数 (末尾に並ぶ)。無ければ 0。 */
  learned?: number;
};

const BUILTIN: ActiveBrandList = { source: "builtin", ...BUILTIN_BRAND_LIST };

/**
 * いま判定に使う一覧を決める。取得した一覧があればそれを、無ければ (取得しない設定、まだ取得
 * できていない、保存した内容を読めない) 組み込みの一覧を使う。
 * 標準の取得元では、組み込みの一覧の方が版が新しければ組み込みを使う (取得できない間に
 * サーバーを更新したとき、古い取得済みの一覧に戻らないように)。取得元を変えているときは、
 * 版の付け方が別なので、取得した一覧を常に使う。
 */
export async function loadActiveBrandList(
  db: Database,
  url: string | null,
): Promise<ActiveBrandList> {
  if (url === null) return BUILTIN;
  const [row] = await db
    .select({
      brands: senderBrandLists.brands,
      revision: senderBrandLists.revision,
    })
    .from(senderBrandLists)
    .where(eq(senderBrandLists.url, url));
  const brands = row?.brands ? storedBrands(row.brands) : null;
  if (!brands || row?.revision == null) return BUILTIN;
  if (
    url === DEFAULT_SENDER_BRAND_LIST_URL &&
    row.revision < BUILTIN.revision
  ) {
    return BUILTIN;
  }
  return { source: "fetched", revision: row.revision, brands };
}

/**
 * 保存済みのメールに当てはめ終えた一覧。まだ記録が無ければ (この仕組みを入れる前に判定した
 * メールしか無い)、組み込みの一覧を当てはめたものとして扱う。
 */
export async function loadAppliedBrands(db: Database): Promise<Brand[]> {
  const [row] = await db
    .select({ appliedBrands: senderBrandState.appliedBrands })
    .from(senderBrandState);
  return (
    (row ? storedBrands(row.appliedBrands) : null) ?? BUILTIN_BRAND_LIST.brands
  );
}

/** いま使っている一覧を、保存済みのメールに当てはめ終えたものとして記録する。 */
export async function saveAppliedBrands(
  db: Database,
  active: ActiveBrandList,
  now = new Date(),
): Promise<void> {
  const values = {
    source: active.source,
    revision: active.revision,
    brandCount: active.brands.length,
    learnedCount: active.learned ?? 0,
    appliedBrands: active.brands,
    appliedAt: now,
  };
  await db
    .insert(senderBrandState)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: senderBrandState.id, set: values });
}
