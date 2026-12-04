import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context.js";
import type { PlaceSearchService } from "../lib/place-search.js";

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
export function placeRoutes({ places }: { places: PlaceSearchService }) {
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

  return app;
}
