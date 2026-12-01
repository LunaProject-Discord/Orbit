import { BUILTIN_BRAND_LIST, type SenderBrandListStatus } from "@orbit/core";
import { senderBrandLists, senderBrandState } from "@orbit/db";
import { Hono } from "hono";
import type { AppEnv, RouteDeps } from "../context.js";

/**
 * なりすましの判定に使う組織の一覧の状態 (docs/sender-auth.md の「組織の一覧の更新」)。
 * 一覧の取得と当てはめは worker が行い、ここは設定画面に出す状態だけを返す (一覧の中身は返さない)。
 */
export function senderBrandRoutes({ db }: Pick<RouteDeps, "db">) {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const [[state], [list]] = await Promise.all([
      db
        .select({
          source: senderBrandState.source,
          brandCount: senderBrandState.brandCount,
          learnedCount: senderBrandState.learnedCount,
        })
        .from(senderBrandState),
      // 行は、いま設定されている取得元の 1 つだけ (取得しない設定なら無い)。
      db
        .select({
          fetchedAt: senderBrandLists.fetchedAt,
          checkedAt: senderBrandLists.checkedAt,
          lastError: senderBrandLists.lastError,
        })
        .from(senderBrandLists)
        .limit(1),
    ]);
    return c.json({
      // worker がまだ記録していなければ、組み込みの一覧を使っている。
      source: state?.source ?? "builtin",
      count: state?.brandCount ?? BUILTIN_BRAND_LIST.brands.length,
      learned: state?.learnedCount ?? 0,
      updates: list !== undefined,
      fetchedAt: list?.fetchedAt?.toISOString() ?? null,
      checkedAt: list?.checkedAt?.toISOString() ?? null,
      lastError: list?.lastError ?? null,
    } satisfies SenderBrandListStatus);
  });

  return app;
}
