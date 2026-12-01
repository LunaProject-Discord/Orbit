import { DEFAULT_IMAGE_FILTER_LISTS } from "@orbit/core";
import { asc, eq, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "./index.js";
import { imageFilterLists } from "./schema.js";

/**
 * メール本文の外部の画像の判定に使うフィルタリングリスト (EasyPrivacy など)。
 *
 * - worker が設定された URL (環境変数 IMAGE_FILTER_LISTS) の行をそろえ、1 日 1 回取得して
 *   本文を DB に置く (refreshDueImageFilterLists)。取得できなければ前回の内容をそのまま残し、
 *   1 時間後にやり直す。
 * - API は DB の本文から照合の仕組みを作る (apps/api/src/lib/image-filter.ts)。
 * - リストのライセンス (GPLv3 / CC BY-SA 3.0) の都合で、リポジトリやアプリには同梱しない。
 */

/** 取得の間隔 (1 日)。 */
export const IMAGE_FILTER_REFRESH_SECONDS = 24 * 60 * 60;
/** 取得できなかったときに、やり直すまでの間隔 (1 時間)。 */
export const IMAGE_FILTER_RETRY_SECONDS = 60 * 60;
/** 取得する大きさの上限 (EasyPrivacy は 2026 年時点で 2 MB ほど)。 */
export const IMAGE_FILTER_MAX_BYTES = 20 * 1024 * 1024;
/** 取得を待つ長さ。 */
export const IMAGE_FILTER_TIMEOUT_MS = 60_000;

/**
 * 環境変数 IMAGE_FILTER_LISTS (カンマ区切りの URL) を読む。未設定なら標準のリスト
 * (DEFAULT_IMAGE_FILTER_LISTS)、空なら取得しない ([])。http(s) の URL でないものがあれば止める。
 */
export function loadImageFilterListUrls(
  env: Record<string, string | undefined>,
): string[] {
  const raw = env.IMAGE_FILTER_LISTS;
  if (raw === undefined) return [...DEFAULT_IMAGE_FILTER_LISTS];
  const urls = raw
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  for (const url of urls) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {}
    if (parsed?.protocol !== "https:" && parsed?.protocol !== "http:") {
      throw new Error(
        `IMAGE_FILTER_LISTS の「${url}」は http(s) の URL ではありません。`,
      );
    }
  }
  return [...new Set(urls)];
}

export type ImageFilterRefreshOptions = {
  /** 使うリストの URL。ここに無い URL の行は消す。空なら取得せず、すべて消す。 */
  urls: readonly string[];
  now?: Date;
  /** 取得の方法 (テストで差し替える)。 */
  fetchImpl?: typeof fetch;
  log?: (message: string, error?: unknown) => void;
};

type FetchResult =
  | {
      status: "ok";
      content: string;
      etag: string | null;
      lastModified: string | null;
    }
  | { status: "not_modified" }
  | { status: "error"; message: string };

/** リストの規則の数 (空行・注釈 (!)・見出し ([Adblock ...]) を除いた行)。 */
export function countFilterRules(content: string): number {
  let rules = 0;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || line.startsWith("[")) continue;
    rules++;
  }
  return rules;
}

/** リストの見出し (`! Title: ...`) から読んだ名前。無ければ null。 */
export function filterListTitle(content: string): string | null {
  // 見出しは先頭の注釈の中にある。本文全体を探さない。
  const head = content.slice(0, 8192);
  const match = head.match(/^\s*!\s*Title\s*:\s*(.+?)\s*$/im);
  return match?.[1] ? match[1].slice(0, 200) : null;
}

/**
 * Adblock 形式のリストらしいか。HTML のエラーページや空の応答などを保存しないための、
 * 軽い確認 (先頭が `[Adblock` か、先頭の方に `!` で始まる注釈の行があり、規則が 1 つ以上ある)。
 */
export function looksLikeFilterList(content: string): boolean {
  const text = content.replace(/^﻿/, "");
  const lines = text
    .slice(0, 16_384)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const first = lines[0];
  if (!first || first.startsWith("<")) return false;
  const header =
    /^\[adblock/i.test(first) ||
    lines.slice(0, 50).some((line) => line.startsWith("!"));
  return header && countFilterRules(text) > 0;
}

/** リストを 1 つ取得する。前回の ETag / Last-Modified があれば、変わったときだけ受け取る。 */
async function fetchFilterList(
  url: string,
  validators: { etag: string | null; lastModified: string | null } | null,
  fetchImpl: typeof fetch,
): Promise<FetchResult> {
  const headers: Record<string, string> = {
    accept: "text/plain, */*;q=0.5",
    "user-agent": "Orbit/1.0 (filter list updater)",
  };
  if (validators?.etag) headers["if-none-match"] = validators.etag;
  if (validators?.lastModified) {
    headers["if-modified-since"] = validators.lastModified;
  }
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(IMAGE_FILTER_TIMEOUT_MS),
    });
  } catch {
    return { status: "error", message: "接続できませんでした。" };
  }
  try {
    if (response.status === 304) {
      await response.body?.cancel();
      return { status: "not_modified" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return {
        status: "error",
        message: `取得できませんでした (HTTP ${response.status})。`,
      };
    }
    const tooLarge = {
      status: "error",
      message: `リストが大きすぎます (${IMAGE_FILTER_MAX_BYTES / 1024 / 1024} MB まで)。`,
    } as const;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > IMAGE_FILTER_MAX_BYTES) {
      await response.body?.cancel();
      return tooLarge;
    }
    const reader = response.body?.getReader();
    if (!reader) return { status: "error", message: "応答が空でした。" };
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > IMAGE_FILTER_MAX_BYTES) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
    const content = new TextDecoder().decode(Buffer.concat(chunks));
    if (!looksLikeFilterList(content)) {
      return {
        status: "error",
        message: "フィルタリングリストの形式ではありません。",
      };
    }
    return {
      status: "ok",
      content,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
    };
  } catch {
    return { status: "error", message: "受信の途中で接続が切れました。" };
  }
}

const after = (now: Date, seconds: number) =>
  new Date(now.getTime() + seconds * 1000);

/** 設定された URL の行をそろえる (足りなければ作り、外れた URL の行は消す)。 */
export async function syncImageFilterLists(
  db: Database,
  urls: readonly string[],
): Promise<void> {
  const wanted = [...new Set(urls)];
  if (wanted.length === 0) {
    await db.delete(imageFilterLists);
    return;
  }
  await db
    .delete(imageFilterLists)
    .where(notInArray(imageFilterLists.url, wanted));
  await db
    .insert(imageFilterLists)
    .values(wanted.map((url) => ({ url })))
    .onConflictDoNothing({ target: imageFilterLists.url });
}

/**
 * リストを 1 つ取得し直す。変わっていなければ (304) 確認した日時だけを進める。
 * 取得できなければ前回の内容を残して理由を記録し、1 時間後にやり直す。取得できたら true。
 */
export async function refreshImageFilterList(
  db: Database,
  list: Pick<
    typeof imageFilterLists.$inferSelect,
    "url" | "content" | "etag" | "lastModified"
  >,
  {
    now = new Date(),
    fetchImpl = fetch,
  }: Omit<ImageFilterRefreshOptions, "urls">,
): Promise<boolean> {
  // 内容を持っていなければ、条件を付けずに取り直す。
  const validators =
    list.content === null
      ? null
      : { etag: list.etag, lastModified: list.lastModified };
  const result = await fetchFilterList(list.url, validators, fetchImpl);
  const where = eq(imageFilterLists.url, list.url);
  if (result.status === "error") {
    await db
      .update(imageFilterLists)
      .set({
        checkedAt: now,
        nextCheckAt: after(now, IMAGE_FILTER_RETRY_SECONDS),
        failingSince: sql`coalesce(${imageFilterLists.failingSince}, ${now})`,
        lastError: result.message,
      })
      .where(where);
    return false;
  }
  if (result.status === "not_modified") {
    await db
      .update(imageFilterLists)
      .set({
        checkedAt: now,
        nextCheckAt: after(now, IMAGE_FILTER_REFRESH_SECONDS),
        failingSince: null,
        lastError: null,
      })
      .where(where);
    return true;
  }
  await db
    .update(imageFilterLists)
    .set({
      content: result.content,
      title: filterListTitle(result.content),
      rules: countFilterRules(result.content),
      etag: result.etag,
      lastModified: result.lastModified,
      fetchedAt: now,
      checkedAt: now,
      nextCheckAt: after(now, IMAGE_FILTER_REFRESH_SECONDS),
      failingSince: null,
      lastError: null,
    })
    .where(where);
  return true;
}

/**
 * 設定された URL の行をそろえ、確認の時期が来たリストを取得し直す (前回の取得から 1 日、
 * 取得できなかったときは 1 時間後)。返すのは確認した数。
 */
export async function refreshDueImageFilterLists(
  db: Database,
  options: ImageFilterRefreshOptions,
): Promise<number> {
  const now = options.now ?? new Date();
  await syncImageFilterLists(db, options.urls);
  if (options.urls.length === 0) return 0;
  const due = await db
    .select({
      url: imageFilterLists.url,
      content: imageFilterLists.content,
      etag: imageFilterLists.etag,
      lastModified: imageFilterLists.lastModified,
    })
    .from(imageFilterLists)
    // 一度も確認していない行 (足したばかりの URL) は、すぐに取得する。
    .where(
      or(
        isNull(imageFilterLists.checkedAt),
        lte(imageFilterLists.nextCheckAt, now),
      ),
    )
    .orderBy(asc(imageFilterLists.nextCheckAt));
  for (const list of due) {
    try {
      await refreshImageFilterList(db, list, { ...options, now });
    } catch (error) {
      (options.log ?? console.warn)(
        `フィルタリングリスト ${list.url} を取得し直せませんでした。`,
        error,
      );
      await db
        .update(imageFilterLists)
        .set({
          checkedAt: now,
          nextCheckAt: after(now, IMAGE_FILTER_RETRY_SECONDS),
        })
        .where(eq(imageFilterLists.url, list.url));
    }
  }
  return due.length;
}
