import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context.js";
import type { MapTileService } from "../lib/map-tiles.js";
import { matchLocation, type PlaceSearchService } from "../lib/place-search.js";

/** Google マップの埋め込みの URL。キーは画面 (iframe) に見えるので、リファラと API で制限したキーを使う。 */
export function embedUrl(apiKey: string, q: string, lang?: string): string {
  const url = new URL("https://www.google.com/maps/embed/v1/place");
  url.searchParams.set("key", apiKey);
  url.searchParams.set("q", q);
  // 中国語は地域で字が変わるので zh-TW などのまま、それ以外は ja-JP → ja のように言語だけにする。
  if (lang) {
    url.searchParams.set(
      "language",
      /^zh-/i.test(lang) ? lang : (lang.split("-")[0] ?? lang),
    );
  }
  return url.toString();
}

const searchQuery = z.object({
  q: z.string().trim().min(1).max(200),
  /** 結果の言語 (ja、en など)。 */
  lang: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/)
    .max(35)
    .optional(),
  /** 利用者のタイムゾーン (IANA 名)。近い結果を前に出すのに使う。 */
  tz: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_+\-/]+$/)
    .max(64)
    .optional(),
});

/**
 * 施設・住所の検索 (予定の「場所」の候補)。外部の地図サービスへは、このサーバーから問い合わせる。
 * - 止めているとき: { enabled: false }
 * - 回数の上限: 429 { enabled: true, error: "rate_limited" }
 * - 相手に届かない: 502 { enabled: true, error: "unavailable" }
 */
export function placeRoutes({
  places,
  geocoder = places,
  tiles,
  embed = null,
}: {
  /** 場所の候補を探す地図サービス (API キーがあれば Google Places、無ければ Photon)。 */
  places: PlaceSearchService;
  /**
   * 地図の位置を求める地図サービス。地図は OpenStreetMap なので、Google Places の内容は使えない
   * (Google の利用規約で、Google 以外の地図との組み合わせが禁止されている)。常に Photon を渡す。
   */
  geocoder?: PlaceSearchService;
  tiles: MapTileService;
  /**
   * Google マップの埋め込み (Maps Embed API)。キーがあるときだけ、予定の地図を OpenStreetMap の代わりに
   * Google マップにする。googlePlaces もあれば、場所の判定を Google Places で行い、place_id で地図を出す。
   */
  embed?: { apiKey: string; googlePlaces: PlaceSearchService | null } | null;
}) {
  const app = new Hono<AppEnv>();
  // 場所の文字 → Google の place_id (見つからなければ null)。place_id は利用規約で保存してよいとされている。
  const googleIds = new Map<string, string | null>();

  app.get("/search", zValidator("query", searchQuery), async (c) => {
    const { q, lang, tz } = c.req.valid("query");
    const result = await places.search(c.var.user.id, q, {
      lang,
      timeZone: tz,
    });
    if ("error" in result) {
      return c.json(result, result.error === "rate_limited" ? 429 : 502);
    }
    return c.json(result);
  });

  /**
   * 予定の「場所」の文字を地図の位置にする。地図で表せる場所と言い切れなければ place: null。
   * 地図の表示に使う。止めているときは { enabled: false }。
   */
  app.get("/geocode", zValidator("query", searchQuery), async (c) => {
    const { q, lang, tz } = c.req.valid("query");
    if (embed) {
      const target = await embedTarget(c.var.user.id, q, {
        lang,
        timeZone: tz,
      });
      if (target && "error" in target) {
        return c.json(target, target.error === "rate_limited" ? 429 : 502);
      }
      return c.json({
        enabled: true,
        place: null,
        attribution: "Google Maps",
        tiles: null,
        embed: target ? { url: embedUrl(embed.apiKey, target.q, lang) } : null,
      });
    }
    const result = await geocoder.search(c.var.user.id, q, {
      lang,
      timeZone: tz,
    });
    if ("error" in result) {
      return c.json(result, result.error === "rate_limited" ? 429 : 502);
    }
    if (!result.enabled) return c.json(result);
    const place = matchLocation(q, result.places);
    return c.json({
      enabled: true,
      place,
      attribution: result.attribution,
      // 地図の画像。止めているときは null で、端末は地図を出さずに地図アプリへのリンクだけを出す。
      tiles: tiles.config.enabled
        ? {
            attribution: tiles.config.attribution,
            maxZoom: tiles.config.maxZoom,
          }
        : null,
      embed: null,
    });
  });

  /**
   * Google マップに出す場所 (埋め込みの q)。地図で表せると言い切れなければ null。
   * Google Places があればその結果から選んで place_id で出し、無ければ Photon で判定して場所の文字で出す。
   */
  async function embedTarget(
    userId: string,
    q: string,
    options: { lang?: string; timeZone?: string },
  ): Promise<{ q: string } | { error: "rate_limited" | "unavailable" } | null> {
    const google = embed?.googlePlaces;
    if (google) {
      const key = q.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
      if (googleIds.has(key)) {
        const id = googleIds.get(key);
        return id ? { q: `place_id:${id}` } : null;
      }
      const result = await google.search(userId, q, options);
      if ("error" in result) return result;
      if (!result.enabled) return null;
      const place = matchLocation(q, result.places);
      const id = place?.id.startsWith("google:")
        ? place.id.slice("google:".length)
        : null;
      googleIds.set(key, id);
      if (googleIds.size > 5000) {
        const oldest = googleIds.keys().next().value;
        if (oldest !== undefined) googleIds.delete(oldest);
      }
      return id ? { q: `place_id:${id}` } : null;
    }
    const result = await geocoder.search(userId, q, options);
    if ("error" in result) return result;
    if (!result.enabled) return null;
    return matchLocation(q, result.places) ? { q } : null;
  }

  /** 地図の画像 (タイル)。端末から直接ではなく、このサーバーが取得して覚えておく。 */
  app.get(
    "/tiles/:z/:x/:y",
    zValidator(
      "param",
      z.object({
        z: z.coerce.number().int().min(0).max(19),
        x: z.coerce.number().int().min(0),
        y: z.coerce.number().int().min(0),
      }),
    ),
    async (c) => {
      const { z: zoom, x, y } = c.req.valid("param");
      const tile = await tiles.get(c.var.user.id, zoom, x, y);
      if ("error" in tile) {
        return c.json(
          tile,
          tile.error === "disabled"
            ? 404
            : tile.error === "rate_limited"
              ? 429
              : tile.error === "bad_request"
                ? 400
                : 502,
        );
      }
      return c.body(new Uint8Array(tile.body), 200, {
        "Content-Type": tile.contentType,
        "Cache-Control": "private, max-age=604800",
      });
    },
  );

  return app;
}
