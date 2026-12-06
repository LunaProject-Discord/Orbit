import { isMobileQuiet, readDesktopQuietMinutes } from "@orbit/core";
import { type Database, userPresence, userSettings } from "@orbit/db";
import { eq } from "drizzle-orm";

/**
 * いまこの利用者のスマホへの通知を止めるか (デスクトップ版を使っている間、@orbit/core の
 * desktop-presence.ts)。読めなければ止めない (通知を落とさない方を選ぶ)。
 */
export async function mobileQuietNow(
  db: Database,
  userId: string,
  now: number = Date.now(),
): Promise<boolean> {
  try {
    const [row] = await db
      .select({
        activeAt: userPresence.desktopActiveAt,
        minutes: userSettings.desktopQuietMinutes,
      })
      .from(userPresence)
      .leftJoin(userSettings, eq(userSettings.userId, userPresence.userId))
      .where(eq(userPresence.userId, userId));
    if (!row) return false;
    return isMobileQuiet({
      activeAt: row.activeAt,
      minutes: readDesktopQuietMinutes(row.minutes),
      now,
    });
  } catch {
    return false;
  }
}
