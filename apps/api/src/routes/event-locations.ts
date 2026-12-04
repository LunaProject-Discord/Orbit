import { zValidator } from "@hono/zod-validator";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";

const locationsQuery = z.object({
  /** 場所の一部。省略すると上位から返す。 */
  q: z.string().trim().max(200).default(""),
  /** 返す件数。端末が全件を手元に持つときは大きな値を指定する。 */
  limit: z.coerce.number().int().min(1).max(2000).default(20),
});

/** 予定 1 件の重みが半分になるまでの日数。最近 (と近いうち) の予定で使った場所ほど前に出す。 */
const HALF_LIFE_DAYS = 180;

export type EventLocationRow = {
  /** 場所の文字列 (前後の空白を除いたもの)。大文字・小文字だけ違うものは 1 つにまとめる。 */
  location: string;
  /** その場所を使った予定の数 (繰り返しの予定は 1 件と数える)。 */
  count: number;
  /** その場所を使ったいちばん新しい予定の開始 (ISO 8601)。 */
  lastAt: string | null;
  score: number;
};

/**
 * 予定の「場所」の候補にする、過去の予定で使った場所の一覧。
 * - 取り消された予定、購読 (ICS)・祝日・誕生日のカレンダーの予定は除く (自分で入れた場所ではない)。
 * - URL だけの場所 (オンライン会議の URL など) は毎回違うので除く。
 * 並びは、使った回数を予定の日付の近さで重み付けした値の大きい順。
 */
export function eventLocationRoutes({ db }: Pick<RouteDeps, "db">) {
  const app = new Hono<AppEnv>();

  app.get("/", zValidator("query", locationsQuery), async (c) => {
    const { q, limit } = c.req.valid("query");
    const userId = c.var.user.id;
    const pattern = `%${q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;

    const result = await db.execute<{
      location: string;
      count: string;
      last_at: Date | null;
      score: number;
    }>(sql`
      with e as (
        select
          trim(e.location) as location,
          coalesce(e.start_at, e.start_date::timestamptz) as at,
          e.updated_at
        from events e
        join calendars c on c.id = e.calendar_id
        where e.user_id = ${userId}
          and c.user_id = ${userId}
          and c.source not in ('ics', 'holidays', 'birthdays')
          and e.status <> 'cancelled'
          and e.location is not null
          and trim(e.location) <> ''
          and trim(e.location) !~* '^[a-z][a-z0-9+.-]*://\\S*$'
          and lower(e.location) like ${pattern}
          -- 繰り返しの予定の例外は、原本と同じ場所なら数えない (原本で 1 件と数える)。
          and (e.parent_id is null or e.location is distinct from (
            select p.location from events p where p.id = e.parent_id
          ))
      ),
      g as (
        select
          lower(location) as key,
          -- 書き方 (大文字・小文字) は、いちばん最近書き換えた予定のものを使う。
          (array_agg(location order by updated_at desc, at desc nulls last))[1] as location,
          count(*) as count,
          max(at) as last_at,
          sum(power(0.5,
            abs(extract(epoch from (now() - coalesce(at, updated_at)))) / 86400.0
              / ${HALF_LIFE_DAYS}
          )) as score
        from e
        group by lower(location)
      )
      select location, count, last_at, score::float8 as score
      from g
      order by score desc, last_at desc nulls last, location
      limit ${limit}
    `);

    const locations: EventLocationRow[] = result.rows.map((row) => ({
      location: row.location,
      count: Number(row.count),
      lastAt: row.last_at ? new Date(row.last_at).toISOString() : null,
      score: Number(row.score),
    }));
    return c.json({ locations });
  });

  return app;
}
