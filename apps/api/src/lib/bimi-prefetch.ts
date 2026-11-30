import { SENDER_CHECK_VERSION } from "@orbit/core";
import { type Database, messages, senderIcons } from "@orbit/db";
import { sql } from "drizzle-orm";
import type { SenderIconService } from "./sender-icons.js";

/** 先読みする間隔。 */
export const BIMI_PREFETCH_INTERVAL_MS = 5 * 60 * 1000;
/** 覚えている期限がこれより近づいたら、表示される前に取り直す。 */
export const BIMI_PREFETCH_LEAD_MS = 2 * 60 * 60 * 1000;
/** この期間に届いたメールの差出人を対象にする (よくメールが来る相手ほど先に取り直す)。 */
export const BIMI_PREFETCH_RECENT_MS = 30 * 24 * 60 * 60 * 1000;
/** 1 回に取りに行くドメインの数 (DNS や相手のサーバーに一度に問い合わせすぎない)。 */
export const BIMI_PREFETCH_PER_RUN = 20;

/**
 * BIMI のロゴを先に取りに行くドメイン。最近届いた、差出人が確かめられた (DMARC に合格し、
 * 注意が無い) メールの差出人のドメインのうち、まだ覚えていないものと、覚えている期限が
 * lead 以内に切れるもの。まだ覚えていないもの (新しく届いた相手) を先に、次に届いた数の多い順。
 *
 * 証明書付きのロゴ (bimi-mark) が無かったドメインは、表示するときに証明書の無いロゴ (bimi-logo)
 * も探すので、そちらの期限も見る。
 */
export async function bimiPrefetchDomains(
  db: Database,
  options: { now: number; lead?: number; recent?: number; limit?: number },
): Promise<string[]> {
  const {
    now,
    lead = BIMI_PREFETCH_LEAD_MS,
    recent = BIMI_PREFETCH_RECENT_MS,
    limit = BIMI_PREFETCH_PER_RUN,
  } = options;
  const since = new Date(now - recent);
  const soon = new Date(now + lead);
  const version = sql.raw(`'${SENDER_CHECK_VERSION}'`);
  const result = await db.execute<{ domain: string }>(sql`
    with recent as (
      select lower(split_part(${messages.from}->0->>'address', '@', 2)) as domain,
        count(*) as received
      from ${messages}
      where ${messages.receivedAt} >= ${since.toISOString()}
        and ${messages.senderCheck}->>'version' = ${version}
        and ${messages.senderCheck}->>'verified' = 'true'
        and jsonb_array_length(coalesce(${messages.senderCheck}->'warnings', '[]'::jsonb)) = 0
      group by 1
    )
    select recent.domain
    from recent
    left join ${senderIcons} mark on mark.key = 'bimi-mark:' || recent.domain
    left join ${senderIcons} logo on logo.key = 'bimi-logo:' || recent.domain
    where recent.domain <> ''
      and (
        mark.key is null
        or mark.expires_at < ${soon.toISOString()}
        or (
          mark.data is null
          and (logo.key is null or logo.expires_at < ${soon.toISOString()})
        )
      )
    order by (mark.key is null) desc, recent.received desc, recent.domain
    limit ${limit}
  `);
  return result.rows.map((row) => row.domain);
}

/** 1 回分の先読み。取りに行ったドメインの数を返す。 */
export async function prefetchBimiOnce(
  db: Database,
  icons: Pick<SenderIconService, "prefetchBimi">,
  now: number = Date.now(),
): Promise<number> {
  const domains = await bimiPrefetchDomains(db, { now });
  // 1 つずつ順に取りに行く (同時に問い合わせすぎない)。失敗しても次のドメインへ進む。
  for (const domain of domains) {
    try {
      await icons.prefetchBimi(domain);
    } catch (error) {
      console.warn(
        `BIMI のロゴを先に取得できませんでした (${domain}):`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return domains.length;
}

/**
 * 差出人が確かめられたメールのドメインの BIMI のロゴを、一定の間隔で裏で取りに行き、
 * 差出人のアイコンのキャッシュ (sender_icons) に入れておく。新しく届いた相手のロゴは
 * 表示する前に、よくメールが来る相手のロゴは期限が切れる前に取り直すので、
 * メールを開いたときに待たずに出せる。返す関数で止められる (終了時用)。
 */
export function watchBimiPrefetch(
  db: Database,
  icons: Pick<SenderIconService, "prefetchBimi">,
  intervalMs = BIMI_PREFETCH_INTERVAL_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = async () => {
    try {
      await prefetchBimiOnce(db, icons);
    } catch (error) {
      console.warn(
        "BIMI のロゴの先読みに失敗しました:",
        error instanceof Error ? error.message : error,
      );
    }
    if (!stopped) timer = setTimeout(run, intervalMs);
  };
  // 起動直後は他の準備を優先し、少し待ってから始める。
  timer = setTimeout(run, 30_000);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
