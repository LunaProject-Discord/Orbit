import {
  type Brand,
  type LearnedBrand,
  learnBrands,
  type ObservedName,
  SENDER_CHECK_VERSION,
  type VerifiedMark,
} from "@orbit/core";
import { asc, gte, inArray, sql } from "drizzle-orm";
import type { Database } from "./index.js";
import { messages, senderBrandLearned, senderMarks } from "./schema.js";

/**
 * 届いたメールから、なりすましの判定に使う組織を自動で足す (docs/sender-auth.md の
 * 「届いたメールから学ぶ」、決め方は @orbit/core の sender-brand-learn.ts)。
 *
 * - API が BIMI のロゴの証明書を確かめるたびに、組織名とドメインを sender_marks に書く
 *   (recordSenderMark)。
 * - worker が 1 時間に 1 回、商標を確かめた証明書 (LEARNABLE_MARK_TYPES) のドメインから最近
 *   届いた確認済みのメールの表示名を数え、覚える組織を sender_brand_learned に足す
 *   (learnSenderBrands)。
 */

/**
 * 学ぶのに使う、証明書のロゴの種類。認証局が商標の登録 (または官公庁の標章) を確かめたものだけ。
 * 使ってきた実績だけで発行されるもの (Prior Use Mark) などの CMC は、組織の確認が弱いので使わない。
 */
export const LEARNABLE_MARK_TYPES = [
  "registered mark",
  "government mark",
] as const;

/** 証明書を確かめてからこの日数を過ぎたドメインは、学ぶのに使わない。 */
export const MARK_FRESH_DAYS = 30;
/** 表示名を数える期間 (日)。 */
export const LEARN_RECENT_DAYS = 30;
/** 学ぶ間隔 (1 時間)。 */
export const LEARN_INTERVAL_MS = 60 * 60_000;

/** 環境変数 SENDER_BRAND_LEARNING。false / 0 / off なら学ばない (既定は学ぶ)。 */
export function loadSenderBrandLearning(
  env: Record<string, string | undefined>,
): boolean {
  const raw = env.SENDER_BRAND_LEARNING?.trim().toLowerCase();
  return !(raw === "false" || raw === "0" || raw === "off" || raw === "no");
}

/** 証明書で確かめた組織とドメインを記録する (API が、証明書を確かめられたときに呼ぶ)。 */
export async function recordSenderMark(
  db: Database,
  mark: { domain: string; organization: string; markType: string },
  now = new Date(),
): Promise<void> {
  const domain = mark.domain.trim().toLowerCase();
  const organization = mark.organization.trim().slice(0, 200);
  const markType = mark.markType.trim().slice(0, 100);
  if (!domain || !organization || !markType) return;
  await db
    .insert(senderMarks)
    .values({ domain, organization, markType, verifiedAt: now })
    .onConflictDoUpdate({
      target: senderMarks.domain,
      set: { organization, markType, verifiedAt: now },
    });
}

/** 自動で足した組織。 */
export async function loadLearnedBrands(db: Database): Promise<LearnedBrand[]> {
  const rows = await db
    .select()
    .from(senderBrandLearned)
    .orderBy(asc(senderBrandLearned.organization));
  return rows.map((row) => ({
    organization: row.organization,
    label: row.label,
    names: row.names,
    domains: row.domains,
    match: "exact" as const,
  }));
}

/**
 * 証明書で確かめたドメインから最近届いたメールの表示名を数え、覚える組織を足す。
 * curated は手で管理する一覧 (そこにある組織は足さない)。返すのは、覚えている組織のすべて。
 */
export async function learnSenderBrands(
  db: Database,
  curated: readonly Brand[],
  now = new Date(),
): Promise<LearnedBrand[]> {
  const existing = await loadLearnedBrands(db);
  const fresh = new Date(now.getTime() - MARK_FRESH_DAYS * 86_400_000);
  const marks: VerifiedMark[] = await db
    .select({
      domain: senderMarks.domain,
      organization: senderMarks.organization,
    })
    .from(senderMarks)
    .where(
      sql`${gte(senderMarks.verifiedAt, fresh)} and ${inArray(sql`lower(${senderMarks.markType})`, [...LEARNABLE_MARK_TYPES])}`,
    );
  let observed: ObservedName[] = [];
  if (marks.length > 0) {
    const since = new Date(now.getTime() - LEARN_RECENT_DAYS * 86_400_000);
    const version = sql.raw(`'${SENDER_CHECK_VERSION}'`);
    // 確認済み (DMARC に合格し、差出人のドメインと一致) で注意の無いメールだけを数える。
    // ドメインは、証明書のドメインそのものか、その下のもの。
    const result = await db.execute<{
      domain: string;
      name: string;
      count: string;
    }>(sql`
      with recent as (
        select lower(split_part(${messages.from}->0->>'address', '@', 2)) as domain,
          btrim(${messages.from}->0->>'name') as name
        from ${messages}
        where ${messages.receivedAt} >= ${since.toISOString()}
          and ${messages.senderCheck}->>'version' = ${version}
          and ${messages.senderCheck}->>'verified' = 'true'
          and jsonb_array_length(coalesce(${messages.senderCheck}->'warnings', '[]'::jsonb)) = 0
      )
      select recent.domain, recent.name, count(*) as count
      from recent
      where recent.name <> ''
        and exists (
          select 1 from ${senderMarks} mark
          where recent.domain = mark.domain
            or recent.domain like '%.' || mark.domain
        )
      group by 1, 2
      order by count(*) desc
      limit 5000
    `);
    observed = result.rows.map((row) => ({
      domain: row.domain,
      name: row.name,
      count: Number(row.count),
    }));
  }
  const learned = learnBrands(marks, observed, curated, existing);
  const before = new Map(existing.map((brand) => [brand.organization, brand]));
  const kept = new Set(learned.map((brand) => brand.organization));
  // 手で管理する一覧に入った組織は外す。
  const dropped = existing
    .map((brand) => brand.organization)
    .filter((organization) => !kept.has(organization));
  if (dropped.length > 0) {
    await db
      .delete(senderBrandLearned)
      .where(inArray(senderBrandLearned.organization, dropped));
  }
  for (const brand of learned) {
    const old = before.get(brand.organization);
    if (
      old &&
      JSON.stringify([old.label, old.names, old.domains]) ===
        JSON.stringify([brand.label, brand.names, brand.domains])
    ) {
      continue;
    }
    const values = {
      label: brand.label,
      names: brand.names,
      domains: brand.domains,
      updatedAt: now,
    };
    await db
      .insert(senderBrandLearned)
      .values({ organization: brand.organization, ...values })
      .onConflictDoUpdate({
        target: senderBrandLearned.organization,
        set: values,
      });
  }
  return learned;
}
