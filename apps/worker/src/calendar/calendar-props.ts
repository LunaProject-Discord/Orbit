import {
  CALENDAR_PENDING_PROPS,
  CALENDAR_REMOTE_PROPS,
  CALENDAR_SYNCED_PROPS,
  type CalendarPropValues,
  calendars,
  type Database,
  pendingCalendarProps,
} from "@orbit/db";
import { and, eq } from "drizzle-orm";
import { recordChanges } from "../changes.js";
import { lockCalendarAccount } from "./ingest.js";
import {
  type AccountRow,
  CalendarAuthError,
  type CalendarPropsResult,
  type CalendarProvider,
  type ProviderContext,
} from "./provider.js";

/**
 * Orbit で変えたカレンダーの名前・説明・色を同期先へ書き戻す。
 * 書けた項目は「最後に見た同期先の値」を書いた値にし (次の一覧の取り込みで変更と見なさない)、
 * 同期先が受け付けない項目は Orbit だけの値として残す。どちらも書き戻し待ちから外す。
 * 一時的な失敗は書き戻し待ちのまま次の同期でやり直す (認証の失敗と停止は投げる)。
 */
export async function writeCalendarProps(deps: {
  db: Database;
  account: AccountRow;
  provider: CalendarProvider;
  ctx: ProviderContext;
  log: (message: string) => void;
}): Promise<{ done: number }> {
  const { db, account, provider, ctx, log } = deps;
  if (!provider.updateCalendar) return { done: 0 };
  const rows = await db
    .select()
    .from(calendars)
    .where(
      and(
        eq(calendars.accountId, account.id),
        eq(calendars.source, provider.source),
      ),
    );
  let done = 0;
  for (const row of rows) {
    if (ctx.signal.aborted) break;
    const asked = pendingCalendarProps(row.providerState);
    if (!asked) continue;
    let result: CalendarPropsResult;
    try {
      result = await provider.updateCalendar(ctx, row, asked);
    } catch (error) {
      if (error instanceof CalendarAuthError || ctx.signal.aborted) throw error;
      log(
        `「${row.name}」の名前や色を書き戻せませんでした。次の同期でやり直します: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }
    await db.transaction(async (tx) => {
      await lockCalendarAccount(tx, account.id);
      const [fresh] = await tx
        .select()
        .from(calendars)
        .where(eq(calendars.id, row.id));
      if (!fresh) return;
      const state = { ...(fresh.providerState ?? {}) };
      const pending: CalendarPropValues = {
        ...(pendingCalendarProps(state) ?? {}),
      };
      const remote: CalendarPropValues = {
        ...((state[CALENDAR_REMOTE_PROPS] as CalendarPropValues | undefined) ??
          {}),
      };
      for (const field of CALENDAR_SYNCED_PROPS) {
        if (!(field in asked)) continue;
        if (field in result.written) {
          Object.assign(remote, { [field]: result.written[field] });
        }
        // 書いている間に Orbit でまた変えた項目は、次の回に書く。
        if (field in pending && pending[field] === asked[field]) {
          delete pending[field];
        }
      }
      state[CALENDAR_REMOTE_PROPS] = remote;
      if (Object.keys(pending).length > 0) {
        state[CALENDAR_PENDING_PROPS] = pending;
      } else {
        delete state[CALENDAR_PENDING_PROPS];
      }
      await tx
        .update(calendars)
        .set({ providerState: state })
        .where(eq(calendars.id, row.id));
      await recordChanges(tx, account.userId, "calendar", "upsert", [row.id]);
    });
    if (result.skipped.length > 0) {
      log(
        `「${row.name}」の ${result.skipped.join(", ")} は同期先で変えられないので、Orbit だけで使います`,
      );
    }
    done += 1;
  }
  return { done };
}
