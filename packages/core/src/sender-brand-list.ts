import { parse } from "tldts";
import type { Brand, BrandList } from "./sender-brands.js";

/**
 * なりすましの判定に使う組織の一覧 (sender-brands.json) を、取得した内容から読む。
 *
 * サーバーは、リポジトリの main にある一覧を取得して使う。古い版のサーバーも同じ URL を
 * 読むので、書式 (format) を変えるときは同じファイルを書き換えず、別の名前のファイルを足すこと。
 * 読めない内容は丸ごと断り (一部だけを使わない)、それまでの一覧を使い続ける。
 */

/** このサーバーが読める一覧の書式。 */
export const SENDER_BRAND_LIST_FORMAT = 1;

/**
 * 標準の取得元 (公開リポジトリの main にある、アプリに組み込むのと同じファイル)。
 * 配布済みのサーバーがここを読むので、ファイルの場所と名前は変えない。
 */
export const DEFAULT_SENDER_BRAND_LIST_URL =
  "https://raw.githubusercontent.com/LunaProject-Discord/Orbit/main/packages/core/src/sender-brands.json";

/** 一覧に書ける組織の数。 */
export const MAX_BRANDS = 5000;
const MAX_NAMES = 50;
const MAX_DOMAINS = 200;
const MAX_TEXT = 100;
const MAX_DOMAIN_LENGTH = 253;

export type BrandListResult =
  | { ok: true; list: BrandList }
  | { ok: false; error: string };

const fail = (error: string): BrandListResult => ({ ok: false, error });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 判定のときと同じ形 (NFKC の小文字) にそろえた名前。 */
function cleanName(value: string): string {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

/**
 * 公式のドメインとして書けるか。知られた末尾 (.com や .co.jp など) の下の名前だけを認める。
 * 末尾そのもの (「co.jp」) を認めると、その下のどのドメインも本物とみなしてしまう。
 */
function cleanDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/\.$/, "");
  if (!domain || domain.length > MAX_DOMAIN_LENGTH) return null;
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) return null;
  const parsed = parse(domain, { allowPrivateDomains: false });
  if (parsed.isIcann !== true || parsed.domain === null) return null;
  return domain;
}

function cleanBrand(value: unknown, at: number): Brand | string {
  const where = `${at + 1} 番目の組織`;
  if (!isRecord(value)) return `${where}の形が違います。`;
  const { label, names, domains, match } = value;
  if (match !== undefined && match !== "exact") {
    return `${where}の当て方 (match) が違います。`;
  }
  if (typeof label !== "string" || !label.trim() || label.length > MAX_TEXT) {
    return `${where}の名前 (label) がありません。`;
  }
  const name = label.trim();
  if (!Array.isArray(names) || names.length === 0 || names.length > MAX_NAMES) {
    return `「${name}」の探す語 (names) は 1〜${MAX_NAMES} 個にしてください。`;
  }
  const words: string[] = [];
  for (const raw of names) {
    const word = typeof raw === "string" ? cleanName(raw) : "";
    // 1 文字の語は、関係のない表示名にも当たってしまう。
    if (word.length < 2 || word.length > MAX_TEXT) {
      return `「${name}」の探す語は 2〜${MAX_TEXT} 文字にしてください。`;
    }
    if (!words.includes(word)) words.push(word);
  }
  if (
    !Array.isArray(domains) ||
    domains.length === 0 ||
    domains.length > MAX_DOMAINS
  ) {
    return `「${name}」のドメイン (domains) は 1〜${MAX_DOMAINS} 個にしてください。`;
  }
  const hosts: string[] = [];
  for (const raw of domains) {
    const host = typeof raw === "string" ? cleanDomain(raw) : null;
    if (!host) {
      return `「${name}」のドメイン「${String(raw).slice(0, MAX_TEXT)}」は使えません。`;
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  return {
    label: name,
    names: words,
    domains: hosts,
    ...(match === "exact" ? { match } : {}),
  };
}

/**
 * JSON を読んだ値から一覧を作る。書式が違う・読めない組織が 1 つでもあれば、丸ごと断る
 * (壊れた一覧で警告が消えたり、関係のないメールに警告が付いたりしないように)。
 */
export function parseBrandList(value: unknown): BrandListResult {
  if (!isRecord(value)) return fail("一覧の形が違います。");
  if (value.format !== SENDER_BRAND_LIST_FORMAT) {
    return fail(
      `一覧の書式 (${String(value.format).slice(0, 20)}) を、このサーバーは読めません。`,
    );
  }
  const { revision, brands } = value;
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    return fail("一覧の版 (revision) がありません。");
  }
  if (!Array.isArray(brands) || brands.length === 0) {
    return fail("一覧に組織がありません。");
  }
  if (brands.length > MAX_BRANDS) {
    return fail(`一覧の組織が多すぎます (${MAX_BRANDS} まで)。`);
  }
  const list: Brand[] = [];
  const labels = new Set<string>();
  for (const [at, raw] of brands.entries()) {
    const brand = cleanBrand(raw, at);
    if (typeof brand === "string") return fail(brand);
    if (labels.has(brand.label)) {
      return fail(`「${brand.label}」が 2 回書かれています。`);
    }
    labels.add(brand.label);
    list.push(brand);
  }
  return { ok: true, list: { revision, brands: list } };
}

/** 取得した本文 (JSON の文字) から一覧を作る。 */
export function parseBrandListText(text: string): BrandListResult {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return fail("JSON として読めません。");
  }
  return parseBrandList(value);
}

/** 保存した一覧 (DB の jsonb) を読む。形が違えば null。 */
export function storedBrands(value: unknown): Brand[] | null {
  const result = parseBrandList({
    format: SENDER_BRAND_LIST_FORMAT,
    revision: 1,
    brands: value,
  });
  return result.ok ? result.list.brands : null;
}

/** 2 つの一覧のあいだで変わった組織 (足した・消した・語やドメインを変えたもの)。 */
export type BrandChanges = {
  /** 変わった組織の名前 (前後どちらかにあるもの)。 */
  labels: string[];
  /** 変わった組織の探す語 (前後どちらかにあるもの)。 */
  names: string[];
};

/**
 * 一覧が変わったとき、保存済みのメールのうち判定し直すものを絞るための違い。
 * 変わった組織の語を表示名に含むメールと、変わった組織を名乗っていると判定したメールだけが
 * 結果の変わりうるメール。
 */
export function brandChanges(before: Brand[], after: Brand[]): BrandChanges {
  const key = (brand: Brand) =>
    JSON.stringify([
      [...brand.names].sort(),
      [...brand.domains].sort(),
      brand.match ?? "word",
    ]);
  const old = new Map(before.map((brand) => [brand.label, brand]));
  const next = new Map(after.map((brand) => [brand.label, brand]));
  const labels = new Set<string>();
  const names = new Set<string>();
  const add = (brand: Brand) => {
    labels.add(brand.label);
    for (const name of brand.names) names.add(name);
  };
  for (const brand of after) {
    const same = old.get(brand.label);
    if (same && key(same) === key(brand)) continue;
    add(brand);
    if (same) add(same);
  }
  for (const brand of before) {
    if (!next.has(brand.label)) add(brand);
  }
  return { labels: [...labels], names: [...names] };
}
