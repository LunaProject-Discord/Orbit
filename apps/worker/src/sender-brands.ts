import {
  type BrandChanges,
  brandChanges,
  learnBrands,
  reapplyNameMismatch,
  SENDER_CHECK_VERSION,
  setActiveBrands,
  storedBrands,
  withLearnedBrands,
} from "@orbit/core";
import {
  type ActiveBrandList,
  accounts,
  type Database,
  LEARN_INTERVAL_MS,
  learnSenderBrands,
  loadActiveBrandList,
  loadAppliedBrands,
  loadLearnedBrands,
  messages,
  refreshDueSenderBrandList,
  saveAppliedBrands,
} from "@orbit/db";
import { and, asc, eq, gt, inArray, or, type SQL, sql } from "drizzle-orm";
import { recordChanges } from "./changes.js";

/**
 * なりすましの判定に使う組織の一覧の更新 (docs/sender-auth.md の「組織の一覧の更新」)。
 *
 * 1. 時期が来ていれば取得元から取得し直す (packages/db の sender-brand-lists.ts)。
 * 2. 使う一覧 (取得した一覧、無ければ組み込みの一覧) を決め、このプロセスの判定に入れる。
 * 3. 一覧が、保存済みのメールに当てはめ終えたものから変わっていたら、変わった組織に関わる
 *    メールだけ「名前の食い違い」を決め直し、端末へ変更を知らせる。
 */

/** 判定し直すときに、1 回に読むメールの数。 */
export const BRAND_RECHECK_BATCH = 500;
/** 書き換えた 1 回分のあとに空ける間 (検索用の列と索引の作り直しで DB が重くならないように)。 */
export const BRAND_RECHECK_PAUSE_MS = 2_000;
/**
 * 変わった組織の語がこれより多いときは、語で絞らずに名前のあるメールをすべて確かめる
 * (条件が長くなりすぎないように)。
 */
const NAME_FILTER_LIMIT = 100;

/** LIKE の中で、そのままの文字として扱う。 */
const likeText = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** 差出人 (From の先頭) の表示名を、判定と同じ形 (NFKC の小文字) にそろえた式。 */
const fromName = sql`lower(normalize(coalesce(${messages.from}->0->>'name', ''), NFKC))`;

/** 一覧の変更で結果が変わりうるメールの条件。 */
function affected(changes: BrandChanges): SQL | undefined {
  const byName =
    changes.names.length > NAME_FILTER_LIMIT
      ? sql`${fromName} <> ''`
      : or(
          ...changes.names.map(
            (name) => sql`${fromName} like ${`%${likeText(name)}%`}`,
          ),
        );
  return or(
    // 変わった組織を名乗っていると判定したメール (組織が一覧から消えたときなど)。
    inArray(sql`${messages.senderCheck}->>'claimed'`, changes.labels),
    byName,
  );
}

export type BrandRecheckOptions = {
  batch?: number;
  /** 書き換えた 1 回分のあとに待つ (テストでは待たない)。 */
  pause?: () => Promise<void>;
  /** 終了の途中なら true (途中でやめる。次に起動したときに最初からやり直す)。 */
  stopped?: () => boolean;
};

/**
 * 変わった組織に関わる保存済みのメールの「名前の食い違い」を、いまの一覧 (setActiveBrands で
 * 入れたもの) で決め直す。結果が変わったメールだけを書き換える。最後まで進めたら書き換えた数、
 * 途中でやめたら null。
 */
export async function recheckSenderBrands(
  db: Database,
  changes: BrandChanges,
  {
    batch = BRAND_RECHECK_BATCH,
    pause = () =>
      new Promise((resolve) => setTimeout(resolve, BRAND_RECHECK_PAUSE_MS)),
    stopped = () => false,
  }: BrandRecheckOptions = {},
): Promise<number | null> {
  if (changes.labels.length === 0) return 0;
  const condition = affected(changes);
  let cursor: string | null = null;
  let updated = 0;
  for (;;) {
    if (stopped()) return null;
    const rows = await db
      .select({
        id: messages.id,
        userId: accounts.userId,
        from: messages.from,
        senderCheck: messages.senderCheck,
      })
      .from(messages)
      .innerJoin(accounts, eq(accounts.id, messages.accountId))
      .where(
        and(
          cursor === null ? undefined : gt(messages.id, cursor),
          // 版の古い結果は、ヘッダーの取り直しのときにいまの一覧で判定される。
          sql`${messages.senderCheck}->>'version' = ${String(SENDER_CHECK_VERSION)}`,
          condition,
        ),
      )
      .orderBy(asc(messages.id))
      .limit(batch);
    const changed = new Map<string, string[]>();
    await db.transaction(async (tx) => {
      for (const row of rows) {
        if (!row.senderCheck) continue;
        const next = reapplyNameMismatch(row.senderCheck, row.from[0]);
        if (!next) continue;
        await tx
          .update(messages)
          .set({ senderCheck: next })
          .where(eq(messages.id, row.id));
        changed.set(row.userId, [...(changed.get(row.userId) ?? []), row.id]);
      }
      for (const [userId, ids] of changed) {
        await recordChanges(tx, userId, "message", "upsert", ids);
        updated += ids.length;
      }
    });
    if (rows.length < batch) return updated;
    cursor = rows.at(-1)?.id ?? null;
    if (changed.size > 0) await pause();
  }
}

export type SenderBrandSyncOptions = BrandRecheckOptions & {
  /** 取得元 (loadSenderBrandListUrl)。null なら取得しない。 */
  url: string | null;
  /** 届いたメールから組織を自動で足すか (loadSenderBrandLearning)。 */
  learning?: boolean;
  /** 学ぶ時期かどうかを決める (省略時は 1 時間に 1 回。テストで差し替える)。 */
  learnDue?: () => boolean;
  now?: Date;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
};

let lastLearnedAt = Number.NEGATIVE_INFINITY;
/** 前に学んでから 1 時間たったか (たっていれば、いま学んだことにする)。 */
function hourlyLearnDue(): boolean {
  if (Date.now() - lastLearnedAt < LEARN_INTERVAL_MS) return false;
  lastLearnedAt = Date.now();
  return true;
}

/**
 * いま判定に使う一覧。手で管理する一覧 (取得した一覧、無ければ組み込みの一覧) に、届いた
 * メールから自動で足した組織を続ける。learn が true なら、足す組織を決め直してから読む。
 */
export async function loadEffectiveBrands(
  db: Database,
  {
    url,
    learning = true,
    learn = false,
    now,
  }: { url: string | null; learning?: boolean; learn?: boolean; now?: Date },
): Promise<ActiveBrandList> {
  const curated = await loadActiveBrandList(db, url);
  if (!learning) return curated;
  const learned = (
    learn
      ? await learnSenderBrands(db, curated.brands, now)
      : // 手で管理する一覧が変わっているかもしれないので、重なる組織を外してから使う。
        learnBrands([], [], curated.brands, await loadLearnedBrands(db))
  )
    // 一覧として読めない組織 (ドメインの形が違うなど) は使わない。
    .filter((brand) => storedBrands(withLearnedBrands([], [brand])) !== null);
  return {
    ...curated,
    brands: withLearnedBrands(curated.brands, learned),
    learned: learned.length,
  };
}

/**
 * 一覧を確かめ (時期が来ていれば取得し、届いたメールから学び)、このプロセスの判定に使う一覧を
 * 入れ替え、変わっていれば保存済みのメールに当てはめる。worker が 1 分ごとに呼ぶ。
 * 返すのは、いま使っている一覧。
 */
export async function syncSenderBrands(
  db: Database,
  {
    url,
    learning = true,
    learnDue = hourlyLearnDue,
    now,
    fetchImpl,
    log = console.log,
    ...recheck
  }: SenderBrandSyncOptions,
): Promise<ActiveBrandList> {
  try {
    await refreshDueSenderBrandList(db, { url, now, fetchImpl });
  } catch (error) {
    // 取得の記録に失敗しても、いまある一覧で続ける。
    console.warn("組織の一覧を取得し直せませんでした。", error);
  }
  let active: ActiveBrandList;
  try {
    active = await loadEffectiveBrands(db, {
      url,
      learning,
      learn: learning && learnDue(),
      now,
    });
  } catch (error) {
    // 学べなくても、手で管理する一覧だけで続ける。
    console.warn("届いたメールから組織を学べませんでした。", error);
    active = await loadActiveBrandList(db, url);
  }
  setActiveBrands(active.brands);
  const changes = brandChanges(await loadAppliedBrands(db), active.brands);
  const updated = await recheckSenderBrands(db, changes, recheck);
  // 途中でやめたときは記録しない (次に最初からやり直す)。
  if (updated === null) return active;
  await saveAppliedBrands(db, active, now);
  if (changes.labels.length > 0) {
    log(
      `なりすましの判定に使う組織の一覧が変わりました (${changes.labels.length} 組織、版 ${active.revision}、自動で足した組織 ${active.learned ?? 0})。保存済みのメール ${updated} 通の判定を直しました。`,
    );
  }
  return active;
}
