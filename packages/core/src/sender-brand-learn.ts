import {
  bareDisplayName,
  normalizeDisplayName,
  organizationalDomain,
} from "./sender-auth.js";
import type { Brand } from "./sender-brands.js";

/**
 * 届いたメールから、なりすましの判定に使う組織を自動で足す (docs/sender-auth.md の
 * 「届いたメールから学ぶ」)。
 *
 * 根拠は BIMI のロゴの証明書 (VMC)。認証局が、商標とその持ち主の組織を確かめて発行するので、
 * 「この組織のドメインはここ」と信頼できる。ただし証明書に書かれているのは正式な社名で、
 * メールの表示名とは限らない。そこで、そのドメインから実際に届いた (DMARC に合格した) メールの
 * 表示名のうち、社名かドメインの名前を含むものだけを、その組織の名前として覚える。
 * 自動で足した組織は、表示名の全体が一致したときだけ当てる (match: "exact")。
 */

/** 証明書で確かめた、ロゴの持ち主の組織とドメイン。 */
export type VerifiedMark = {
  /** BIMI のレコードを置いたドメイン。 */
  domain: string;
  /** 証明書の組織名 (subject の O)。 */
  organization: string;
};

/** あるドメインから届いた、確認済みのメールの表示名と通数。 */
export type ObservedName = { domain: string; name: string; count: number };

/** 自動で足した組織。organization (証明書の組織名) ごとに 1 つ。 */
export type LearnedBrand = Brand & { organization: string };

/** 表示名として覚えるのに必要な通数。 */
export const LEARN_MIN_COUNT = 2;
/** 1 つの組織に覚える名前の数。 */
export const LEARN_MAX_NAMES = 12;
const MAX_NAME_LENGTH = 60;

/** 社名の前後に付く、会社の種類の語。 */
const LEGAL_FORMS = [
  "株式会社",
  "有限会社",
  "合同会社",
  "合資会社",
  "合名会社",
  "一般社団法人",
  "一般財団法人",
  "公益社団法人",
  "公益財団法人",
  "独立行政法人",
  "国立研究開発法人",
  "(株)",
  "co., ltd.",
  "co.,ltd.",
  "co. ltd.",
  "co ltd",
  "corporation",
  "incorporated",
  "limited",
  "company",
  "inc.",
  "inc",
  "corp.",
  "corp",
  "ltd.",
  "ltd",
  "llc",
  "l.l.c.",
  "k.k.",
  "kk",
  "gmbh",
  "plc",
  "ag",
  "s.a.",
  "b.v.",
  "pte.",
];

/** 短すぎる名前は、関係のない表示名にも当たるので使わない (英数字だけなら 3 文字から)。 */
function longEnough(value: string): boolean {
  return value.length >= (/^[\x20-\x7e]+$/.test(value) ? 3 : 2);
}

/**
 * 証明書の組織名から、会社の種類の語を除いた名前 (判定と同じ形)。
 * 「株式会社SBI証券」は「sbi証券」、「Amazon.com, Inc.」は「amazon.com」。短すぎれば null。
 */
export function organizationCore(organization: string): string | null {
  let name = normalizeDisplayName(organization).replace(/\s+/g, " ").trim();
  for (let step = 0; step < 4; step++) {
    const before = name;
    for (const form of LEGAL_FORMS) {
      const ascii = /^[\x20-\x7e]+$/.test(form);
      if (name.startsWith(form) && !ascii) name = name.slice(form.length);
      if (name.endsWith(form)) {
        // 英字の語は、前が区切り (空白やコンマ) のときだけ除く (「…ag」で終わる社名を削らない)。
        const head = name.slice(0, -form.length);
        if (!ascii || form.startsWith("(") || /[\s,.]$/.test(head)) name = head;
      }
      name = name.replace(/^[\s,.、・]+|[\s,、・]+$/g, "");
    }
    if (name === before) break;
  }
  return longEnough(name) ? name : null;
}

/** 登録ドメインの先頭の名前 (「sbisec.co.jp」なら「sbisec」)。短すぎれば null。 */
function domainLabel(domain: string): string | null {
  const label = domain.split(".")[0] ?? "";
  return label.length >= 3 ? label : null;
}

/**
 * 証明書で確かめた組織と、そのドメインから届いたメールの表示名から、自動で足す組織を決める。
 * - 手で管理する一覧 (curated) にあるドメインの組織と、そこにある語・名前は足さない (一覧が優先)。
 * - 表示名は、社名かドメインの名前を含むものだけを覚える (「お知らせ」「サポート」などの
 *   どの会社も使う名前を覚えないため)。
 * - すでに覚えた組織 (existing) は消さず、名前とドメインを足すだけ (しばらくメールが来なくても、
 *   過去のメールに付けた警告が消えないように)。
 */
export function learnBrands(
  marks: readonly VerifiedMark[],
  observed: readonly ObservedName[],
  curated: readonly Brand[],
  existing: readonly LearnedBrand[] = [],
): LearnedBrand[] {
  const curatedDomains = new Set(
    curated.flatMap((brand) => brand.domains.map(organizationalDomain)),
  );
  const curatedNames = new Set(curated.flatMap((brand) => brand.names));
  const curatedLabels = new Set(curated.map((brand) => brand.label));
  const key = (organization: string) =>
    normalizeDisplayName(organization).replace(/\s+/g, " ").trim();

  const learned = new Map<string, LearnedBrand>();
  for (const brand of existing) {
    const domains = brand.domains.filter(
      (domain) => !curatedDomains.has(organizationalDomain(domain)),
    );
    const names = brand.names.filter((name) => !curatedNames.has(name));
    if (domains.length === 0 || names.length === 0) continue;
    if (curatedLabels.has(brand.label)) continue;
    learned.set(key(brand.organization), { ...brand, domains, names });
  }

  const byOrganization = new Map<string, VerifiedMark[]>();
  for (const mark of marks) {
    const id = key(mark.organization);
    if (!id) continue;
    byOrganization.set(id, [...(byOrganization.get(id) ?? []), mark]);
  }

  for (const [id, group] of byOrganization) {
    const organization = group[0]?.organization.trim() ?? "";
    const domains = [
      ...new Set(group.map((mark) => organizationalDomain(mark.domain))),
    ].filter((domain) => !curatedDomains.has(domain));
    if (domains.length === 0) continue;
    const core = organizationCore(organization);
    const hints = [core, ...domains.map(domainLabel)].filter(
      (hint): hint is string => hint !== null,
    );
    if (hints.length === 0) continue;

    // このドメインから届いた表示名のうち、社名かドメインの名前を含むもの。通数の多い順。
    const counts = new Map<string, { count: number; shown: string }>();
    for (const item of observed) {
      if (!domains.includes(organizationalDomain(item.domain))) continue;
      const bare = bareDisplayName(normalizeDisplayName(item.name));
      if (!longEnough(bare) || bare.length > MAX_NAME_LENGTH) continue;
      if (!hints.some((hint) => bare.includes(hint))) continue;
      if (curatedNames.has(bare)) continue;
      const entry = counts.get(bare);
      counts.set(bare, {
        count: (entry?.count ?? 0) + item.count,
        shown: entry?.shown ?? item.name.trim().slice(0, MAX_NAME_LENGTH),
      });
    }
    const seen = [...counts.entries()]
      .filter(([, entry]) => entry.count >= LEARN_MIN_COUNT)
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
    if (seen.length === 0) continue;

    const before = learned.get(id);
    const names = [...(before?.names ?? [])];
    const add = (name: string) => {
      if (names.length < LEARN_MAX_NAMES && !names.includes(name)) {
        names.push(name);
      }
    };
    // 社名そのもの (「SBI証券」) も、表示名に使われていることが分かったので覚える。
    if (
      core &&
      !curatedNames.has(core) &&
      seen.some(([n]) => n.includes(core))
    ) {
      add(core);
    }
    for (const [name] of seen) add(name);
    const label = before?.label ?? seen[0]?.[1].shown ?? organization;
    if (curatedLabels.has(label)) continue;
    learned.set(id, {
      organization: before?.organization ?? organization,
      label,
      names,
      domains: [...new Set([...(before?.domains ?? []), ...domains])],
      match: "exact",
    });
  }

  // 画面に出す名前が重なったら、先のものだけを残す。
  const labels = new Set<string>();
  return [...learned.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, brand]) => brand)
    .filter((brand) => {
      if (labels.has(brand.label)) return false;
      labels.add(brand.label);
      return true;
    });
}

/**
 * 判定に使う一覧。手で管理する一覧に、自動で足した組織を続ける (同じ表示名なら、先にある
 * 手で管理する一覧が当たる)。
 */
export function withLearnedBrands(
  curated: readonly Brand[],
  learned: readonly LearnedBrand[],
): Brand[] {
  return [
    ...curated,
    ...learned.map(({ label, names, domains }) => ({
      label,
      names,
      domains,
      match: "exact" as const,
    })),
  ];
}
