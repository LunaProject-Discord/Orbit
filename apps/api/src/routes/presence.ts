import { zValidator } from "@hono/zod-validator";
import {
  isMobileQuiet,
  MAX_DESKTOP_IDLE_SECONDS,
  readDesktopQuietMinutes,
} from "@orbit/core";
import { userPresence, userSettings } from "@orbit/db";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";

const desktopBody = z.object({
  /** パソコンで最後に操作してからの秒数 (OS の値、取れなければ画面の操作から)。 */
  idleSeconds: z.number().min(0).max(MAX_DESKTOP_IDLE_SECONDS),
});

/**
 * デスクトップ版を使っている間はスマホへ通知を送らないための知らせ (@orbit/core の
 * desktop-presence.ts)。
 */
export function presenceRoutes({
  db,
  now = Date.now,
}: Pick<RouteDeps, "db"> & { now?: () => number }) {
  const app = new Hono<AppEnv>();

  /** デスクトップ版が、最後に操作があった時刻を知らせる。前に知らせた時刻より古ければ変えない。 */
  app.post("/desktop", zValidator("json", desktopBody), async (c) => {
    const { idleSeconds } = c.req.valid("json");
    const activeAt = new Date(now() - Math.round(idleSeconds * 1000));
    await db
      .insert(userPresence)
      .values({ userId: c.var.user.id, desktopActiveAt: activeAt })
      .onConflictDoUpdate({
        target: userPresence.userId,
        set: {
          desktopActiveAt: sql`greatest(${userPresence.desktopActiveAt}, excluded.desktop_active_at)`,
        },
      });
    return c.body(null, 204);
  });

  /**
   * いまスマホへの通知を止めているか。Android アプリが、端末で予約したリマインダーを出す前に聞く
   * (サーバーから送る通知は、サーバーが自分で止める)。
   */
  app.get("/mobile-quiet", async (c) => {
    const [row] = await db
      .select({
        activeAt: userPresence.desktopActiveAt,
        minutes: userSettings.desktopQuietMinutes,
      })
      .from(userPresence)
      .leftJoin(userSettings, eq(userSettings.userId, userPresence.userId))
      .where(eq(userPresence.userId, c.var.user.id));
    const quiet = row
      ? isMobileQuiet({
          activeAt: row.activeAt,
          minutes: readDesktopQuietMinutes(row.minutes),
          now: now(),
        })
      : false;
    return c.json({ quiet });
  });

  return app;
}
