import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context.js";
import type { MapTileService } from "../lib/map-tiles.js";
import { matchLocation, type PlaceSearchService } from "../lib/place-search.js";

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
}: {
  /** 場所の候補を探す地図サービス (API キーがあれば Google Places、無ければ Photon)。 */
  places: PlaceSearchService;
  /**
   * 地図の位置を求める地図サービス。地図は OpenStreetMap なので、Google Places の内容は使えない
   * (Google の利用規約で、Google 以外の地図との組み合わせが禁止されている)。常に Photon を渡す。
   */
  geocoder?: PlaceSearchService;
  tiles: MapTileService;
}) {
  const app = new Hono<AppEnv>();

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
    });
  });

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
