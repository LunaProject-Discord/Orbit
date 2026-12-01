import { FiltersEngine, Request } from "@ghostery/adblocker";
import { extractImageUrls, type ImageCheck } from "@orbit/core";
import { type Database, imageFilterLists } from "@orbit/db";
import { asc, isNotNull } from "drizzle-orm";

/**
 * メール本文の外部の画像を、フィルタリングリスト (EasyPrivacy など) と照合する
 * (docs/remote-images.md)。リストは worker が取得して DB に置く (packages/db の
 * image-filter-lists.ts)。ここでは DB の本文から照合の仕組み (@ghostery/adblocker の
 * FiltersEngine) を作ってプロセス内に持ち、数分に 1 回だけ DB の取得日時を見て、
 * 変わっていれば作り直す。
 */

/** DB のリストが変わったかを確かめる間隔。 */
const RECHECK_MS = 5 * 60_000;

/**
 * 照合のときの、画像を読み込むページの URL。メールとは無関係な第三者の https の URL にして、
 * どの画像も「第三者からの読み込み」として扱われるようにする ($third-party の規則が当たるように)。
 */
const SOURCE_URL = "https://mail-viewer.orbit.invalid/";

const EMPTY: ImageCheck = { listAt: null, blocked: [] };

export type ImageFilter = {
  /** 本文の HTML の画像の URL をリストと照合する。失敗しても例外は投げず、照合なしの結果を返す。 */
  checkImages(html: string): Promise<ImageCheck>;
};

type Loaded = {
  engine: FiltersEngine;
  /** 照合に使ったリストの取得日時 (いちばん新しいもの)。 */
  listAt: Date;
  /** 読み込んだリストの URL と取得日時 (変わったかを比べる)。 */
  key: string;
} | null;

export type ImageFilterOptions = {
  /** DB のリストが変わったかを確かめる間隔 (ミリ秒)。 */
  recheckMs?: number;
  log?: (message: string, error?: unknown) => void;
};

/** 照合の仕組みを作る。ネットワークの規則だけを読み、見た目を隠す規則 (cosmetic) は読まない。 */
export function buildFilterEngine(content: string): FiltersEngine {
  return FiltersEngine.parse(content, {
    loadNetworkFilters: true,
    loadExceptionFilters: true,
    loadCosmeticFilters: false,
    loadGenericCosmeticsFilters: false,
    loadCSPFilters: false,
    enableHtmlFiltering: false,
  });
}

/** 画像の URL が、リストの (例外の規則に当たらない) 規則に当たるか。 */
export function isBlockedImage(engine: FiltersEngine, url: string): boolean {
  const { match } = engine.match(
    Request.fromRawDetails({ type: "image", url, sourceUrl: SOURCE_URL }),
  );
  return match;
}

export function createImageFilter(
  db: Database,
  { recheckMs = RECHECK_MS, log = console.warn }: ImageFilterOptions = {},
): ImageFilter {
  let loaded: Loaded = null;
  let checkedAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<void> | null = null;

  const keyOf = (rows: { url: string; fetchedAt: Date | null }[]) =>
    rows
      .map((row) => `${row.url}\u0000${row.fetchedAt?.toISOString() ?? ""}`)
      .join("\u0000");

  const reload = async () => {
    // まず取得日時だけを見る (本文は大きいので、変わったときだけ読む)。
    const rows = await db
      .select({
        url: imageFilterLists.url,
        fetchedAt: imageFilterLists.fetchedAt,
      })
      .from(imageFilterLists)
      .where(isNotNull(imageFilterLists.content))
      .orderBy(asc(imageFilterLists.url));
    if (rows.length === 0) {
      loaded = null;
      return;
    }
    if (loaded?.key === keyOf(rows)) return;
    const lists = await db
      .select({
        url: imageFilterLists.url,
        content: imageFilterLists.content,
        fetchedAt: imageFilterLists.fetchedAt,
      })
      .from(imageFilterLists)
      .where(isNotNull(imageFilterLists.content))
      .orderBy(asc(imageFilterLists.url));
    if (lists.length === 0) {
      loaded = null;
      return;
    }
    const engine = buildFilterEngine(
      lists.map((list) => list.content ?? "").join("\n"),
    );
    const listAt = lists.reduce(
      (latest, list) =>
        list.fetchedAt && list.fetchedAt > latest ? list.fetchedAt : latest,
      new Date(0),
    );
    loaded = { engine, listAt, key: keyOf(lists) };
  };

  /** 確かめる時期が来ていれば、DB のリストを見て作り直す (同時に呼ばれても 1 回だけ)。 */
  const ensure = async () => {
    if (Date.now() - checkedAt < recheckMs) return;
    if (!pending) {
      pending = reload()
        .catch((error) => {
          // 読めなければ前の仕組みを使い続け、次の時期に確かめ直す。
          log("フィルタリングリストを読み込めませんでした。", error);
        })
        .finally(() => {
          checkedAt = Date.now();
          pending = null;
        });
    }
    await pending;
  };

  return {
    async checkImages(html) {
      try {
        await ensure();
        const current = loaded;
        if (!current) return EMPTY;
        const blocked: string[] = [];
        for (const url of extractImageUrls(html)) {
          try {
            if (isBlockedImage(current.engine, url)) blocked.push(url);
          } catch {
            // 照合できない URL は、当たらなかったものとして扱う。
          }
        }
        return { listAt: current.listAt.toISOString(), blocked };
      } catch (error) {
        log("画像の URL をフィルタリングリストと照合できませんでした。", error);
        return EMPTY;
      }
    },
  };
}

const shared = new WeakMap<Database, ImageFilter>();

/** DB ごとに 1 つの照合の仕組み (プロセス内で使い回す)。 */
export function imageFilterFor(db: Database): ImageFilter {
  let filter = shared.get(db);
  if (!filter) {
    filter = createImageFilter(db);
    shared.set(db, filter);
  }
  return filter;
}
