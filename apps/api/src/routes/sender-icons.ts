import { createHash } from "node:crypto";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context.js";
import {
  ICON_SOURCES,
  type IconSource,
  type SenderIconService,
} from "../lib/sender-icons.js";

/** まとめて探すときの一度の件数の上限。 */
export const MAX_BATCH_ITEMS = 200;

const batchBody = z.object({
  items: z
    .array(
      z.object({
        address: z.string().min(3).max(320),
        sources: z.array(z.string().max(16)).max(8),
        /** 端末が覚えている画像の hash (iconHash)。同じなら中身を送らない。 */
        known: z.string().max(64).optional(),
      }),
    )
    .max(MAX_BATCH_ITEMS),
});

/**
 * 画像の中身を表す短い値。端末は控えと一緒に覚え、まとめて探すときに送る
 * (同じなら中身を送り直さない)。見つからなかったことは "none"。
 */
export function iconHash(
  image: { source: string; contentType: string; data: Buffer } | null,
): string {
  if (!image) return "none";
  return createHash("sha256")
    .update(`${image.source}\0${image.contentType}\0`)
    .update(image.data)
    .digest("base64url")
    .slice(0, 22);
}

const iconQuery = z.object({
  address: z.string().min(3).max(320),
  /** 探す取得元を、探す順にカンマ区切りで (bimi,gravatar,favicon)。 */
  sources: z.string().max(64).default(""),
});

/**
 * 利用者が更新したときに端末が付ける見出し (値は 1)。サーバーが覚えているものも、古ければ取り直す。
 * URL を変えないのは、取り直した結果でブラウザーの控え (同じ URL) を置き換えるため。
 */
export const ICON_REFRESH_HEADER = "X-Icon-Refresh";

/**
 * 端末 (ブラウザー) の控えは、使うたびにサーバーへ確かめる (変わっていなければ 304 で中身は送らない)。
 * ETag にサーバーの版を含めるので、デプロイすると端末の控えも取り直す。
 */
const CACHE_CONTROL = "private, no-cache";

/**
 * 差出人のアイコン。見つかれば画像を、無ければ 204 を返す。
 * どの取得元を使うかは端末が決める (BIMI は送信元の確認が取れたメールだけ、
 * ファビコンはなりすましの疑いが無いときだけ)。Gravatar は、利用者の設定 (どの端末でも共通)
 * で許したときだけ使う。端末が頼んできても、設定がオフならサーバーで外す。
 */
export function senderIconRoutes({
  icons,
  allowGravatar,
  cacheTag = "",
}: {
  icons: SenderIconService;
  /** 端末の控えの版 (サーバーの版)。変わると、端末の控えは使われなくなる。 */
  cacheTag?: string;
  /** 利用者が Gravatar を使う設定にしているか。 */
  allowGravatar: (userId: string) => Promise<boolean>;
}) {
  const app = new Hono<AppEnv>();

  /** 頼まれた取得元から、知らないものと重なりを除き、Gravatar は設定で許したときだけ残す。 */
  const pickSources = (sources: string[], gravatar: boolean): IconSource[] =>
    [
      ...new Set(
        sources
          .map((item) => item.trim())
          .filter((item): item is IconSource =>
            ICON_SOURCES.includes(item as IconSource),
          ),
      ),
    ].filter((source) => gravatar || source !== "gravatar");

  /**
   * 一覧に出す差出人のアイコンを、サーバーが覚えているものだけからまとめて返す
   * (1 件ずつ問い合わせると、一覧を開いてからアイコンがそろうまで時間がかかるため)。
   * 外部へは取りに行かず、覚えていないものは "unknown" を返すので、端末はそれだけを GET で取りに行く。
   */
  app.post("/batch", zValidator("json", batchBody), async (c) => {
    const { items } = c.req.valid("json");
    const gravatar =
      items.some((item) => item.sources.includes("gravatar")) &&
      (await allowGravatar(c.var.user.id));
    const picked = items.map((item) => ({
      address: item.address,
      sources: pickSources(item.sources, gravatar),
    }));
    let found: Awaited<ReturnType<SenderIconService["findCached"]>>;
    try {
      found = await icons.findCached(picked);
    } catch (error) {
      console.error("差出人のアイコンをまとめて探せませんでした", error);
      found = picked.map(() => "unknown");
    }
    return c.json(
      {
        icons: found.map((image, index) => {
          if (image === "unknown") return { status: "unknown" as const };
          const hash = iconHash(image);
          if (items[index]?.known === hash) {
            return { status: "same" as const, hash };
          }
          if (!image) return { status: "none" as const, hash };
          return {
            status: "found" as const,
            hash,
            source: image.source,
            contentType: image.contentType,
            data: image.data.toString("base64"),
          };
        }),
      },
      200,
      { "cache-control": "no-store" },
    );
  });

  app.get("/", zValidator("query", iconQuery), async (c) => {
    const { address, sources } = c.req.valid("query");
    const refresh = c.req.header(ICON_REFRESH_HEADER) === "1";
    const requested = sources.split(",");
    const wanted = pickSources(
      requested,
      requested.some((item) => item.trim() === "gravatar") &&
        (await allowGravatar(c.var.user.id)),
    );
    let image: Awaited<ReturnType<SenderIconService["find"]>> = null;
    try {
      image =
        wanted.length > 0
          ? await icons.find(address, wanted, { refresh })
          : null;
    } catch (error) {
      console.error("差出人のアイコンを取得できませんでした", error);
      return c.body(null, 204, { "cache-control": "no-store" });
    }
    const etag = `W/"${createHash("sha256")
      .update(cacheTag)
      .update("\0")
      .update(image ? `${image.source}\0${image.contentType}\0` : "none")
      .update(image ? image.data : Buffer.alloc(0))
      .digest("base64url")
      .slice(0, 22)}"`;
    // 端末が控えと一緒に覚え、次にまとめて探すときに送る (iconHash)。
    const cache = {
      "cache-control": CACHE_CONTROL,
      etag,
      "x-icon-hash": iconHash(image),
    };
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, cache);
    if (!image) return c.body(null, 204, cache);
    return c.body(new Uint8Array(image.data), 200, {
      "content-type": image.contentType,
      ...cache,
      "x-content-type-options": "nosniff",
      // 端末が見せ方 (ファビコンは余白を付けるなど) を変えるのに使う。
      "x-icon-source": image.source,
      // 画像を直接開かれても、SVG の中のスクリプトなどは動かさない。
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
  });

  return app;
}
