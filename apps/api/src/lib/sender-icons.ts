import { createHash } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import {
  addressDomain,
  organizationalDomain,
  pinnedDispatcher,
  resolvesToPrivateAddress,
} from "@orbit/core";
import { type Database, senderIcons } from "@orbit/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import {
  type MarkOwner,
  markOwner,
  verifyMarkCertificate,
} from "./mark-certificate.js";

/**
 * 差出人のアイコンを、サーバーが外部から取得してキャッシュする。
 *
 * 端末から直接取りに行くと、メールを開いたことが相手 (やドメインの持ち主) に伝わるので、
 * 取得はすべてサーバーで行い、結果 (見つからなかったことも含む) を sender_icons に覚える。
 * 探す順は、BIMI のロゴ → Gravatar → ドメインのファビコン。連絡先の写真は、連絡先の機能が
 * できたときに BIMI より前に足す。
 */

/** 探す取得元。端末が、差出人の確認結果と設定から選んで渡す。 */
/**
 * bimi: 証明書 (VMC・CMC) を確かめた BIMI のロゴ。bimi-logo: 証明書の無い BIMI のレコードの
 * l= のロゴ (送信元の確認が取れたメールだけに使う。確認済みの印は出さない)。
 */
export type IconSource = "bimi" | "bimi-logo" | "gravatar" | "favicon";

export const ICON_SOURCES: IconSource[] = [
  "bimi",
  "bimi-logo",
  "gravatar",
  "favicon",
];

export type IconImage = { contentType: string; data: Buffer };

/** 見つかった画像と、その取得元。 */
export type FoundIcon = IconImage & { source: IconSource };

/** 見つかったものを覚えておく期間。 */
const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** BIMI のロゴを覚えておく期間。証明書の失効を確かめ直す間隔でもある。 */
const BIMI_FOUND_TTL_MS = 24 * 60 * 60 * 1000;
/** 失効リストの大きさの上限。 */
const MAX_CRL_BYTES = 2 * 1024 * 1024;

/** キャッシュの扱い。 */
type LookupOptions = {
  /** 見つかったものを覚えておく期間。 */
  foundTtl?: number;
  /** 取得に失敗したとき、前に取れていた画像を使い続けるか (標準は使う)。 */
  keepOnError?: boolean;
  /** 利用者が更新した。REFRESH_MIN_AGE_MS より古ければ、期限内でも取り直す。 */
  refresh?: boolean;
};
/** 見つからなかったことを覚えておく期間。 */
const MISSING_TTL_MS = 3 * 24 * 60 * 60 * 1000;
/** 通信の失敗などで分からなかったときに、取り直すまでの期間。 */
const ERROR_TTL_MS = 6 * 60 * 60 * 1000;
/**
 * 利用者が更新したとき (refresh) に、期限内でも取り直す古さ。これより新しいものは取り直さない
 * (更新を続けて押されても、相手のサーバーへ何度も問い合わせないため)。
 */
export const REFRESH_MIN_AGE_MS = 60 * 60 * 1000;

/** BIMI の証明書 (PEM、中にロゴを含む) の大きさの上限。 */
const MAX_MARK_CERTIFICATE_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 256 * 1024;
/** BIMI の l= のロゴの大きさの上限 (BIMI では 32KB 以下が推奨)。 */
const MAX_BIMI_LOGO_BYTES = 64 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 6_000;

/**
 * 個人向けのメールサービスのドメイン。これらのファビコン (Gmail のロゴなど) は、
 * 差出人が誰かを表さないので使わない。
 */
const PERSONAL_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "outlook.jp",
  "hotmail.com",
  "hotmail.co.jp",
  "live.com",
  "live.jp",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "yahoo.com",
  "yahoo.co.jp",
  "ymail.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "qq.com",
  "163.com",
  "126.com",
  "naver.com",
  "docomo.ne.jp",
  "ezweb.ne.jp",
  "au.com",
  "softbank.ne.jp",
  "i.softbank.jp",
  "ymobile.ne.jp",
  "y-mobile.ne.jp",
  "rakumail.jp",
  "uqmobile.jp",
  "nifty.com",
  "biglobe.ne.jp",
  "so-net.ne.jp",
  "ocn.ne.jp",
  "plala.or.jp",
  "dion.ne.jp",
  "infoseek.jp",
  "excite.co.jp",
]);

/** 個人向けのメールサービスのアドレスか (ファビコンを使わない)。 */
export function isPersonalMailDomain(domain: string): boolean {
  return (
    PERSONAL_MAIL_DOMAINS.has(domain) ||
    PERSONAL_MAIL_DOMAINS.has(organizationalDomain(domain))
  );
}

// ---------------------------------------------------------------------------
// 取得
// ---------------------------------------------------------------------------

export type FetchResult = {
  contentType: string;
  body: Buffer;
  /** 転送後の URL。 */
  url: string;
};

/**
 * HTTPS で取得する。見つからない、大きすぎる、内部ネットワークを指すなどの場合は null。
 * allowHttp なら http (ポート 80) も使う (中身が署名で守られている失効リスト用)。
 */
export type FetchBytes = (
  url: string,
  options: { maxBytes: number; accept: string; allowHttp?: boolean },
) => Promise<FetchResult | null>;

export type IconDeps = {
  fetchBytes: FetchBytes;
  resolveTxt: (name: string) => Promise<string[][]>;
  /**
   * BIMI の証明書を確かめ、中のロゴを返す (テストで差し替える)。省略時は verifyMarkCertificate
   * (失効リストは fetchBytes で取得する)。
   */
  verifyMark?: (
    pem: string,
    domain: string,
  ) => Promise<string | null | "error">;
  /**
   * 証明書を確かめられたとき、ロゴの持ち主の組織とドメインを記録する (届いたメールから
   * なりすましの判定の組織を学ぶのに使う。docs/sender-auth.md)。失敗しても取得は続ける。
   */
  recordMark?: (mark: MarkOwner & { domain: string }) => Promise<void>;
};

export function createFetchBytes({
  allowPrivate,
  fetchImpl = fetch,
}: {
  allowPrivate: boolean;
  fetchImpl?: typeof fetch;
}): FetchBytes {
  return async (url, { maxBytes, accept, allowHttp = false }) => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let target = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = new URL(target);
      const http = allowHttp && parsed.protocol === "http:";
      if (parsed.protocol !== "https:" && !http) return null;
      if (parsed.port && parsed.port !== (http ? "80" : "443")) return null;
      if (!allowPrivate) {
        const isPrivate = await resolvesToPrivateAddress(parsed.hostname).catch(
          () => null,
        );
        if (isPrivate !== false) return null;
      }
      const response = await fetchImpl(target, {
        headers: { accept, "user-agent": "Orbit-Mail-IconFetcher/1.0" },
        redirect: "manual",
        signal,
        // 確かめたあとで名前の指す先を変えられないよう、接続時にも確かめる。
        ...(allowPrivate ? {} : { dispatcher: pinnedDispatcher() }),
      } as RequestInit);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) return null;
        target = new URL(location, target).toString();
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > maxBytes) {
        await response.body?.cancel();
        return null;
      }
      const reader = response.body?.getReader();
      if (!reader) return null;
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
      return {
        contentType:
          (response.headers.get("content-type") ?? "")
            .split(";")[0]
            ?.trim()
            .toLowerCase() ?? "",
        body: Buffer.concat(chunks),
        url: target,
      };
    }
    return null;
  };
}

export function defaultIconDeps(allowPrivate: boolean): IconDeps {
  return {
    fetchBytes: createFetchBytes({ allowPrivate }),
    resolveTxt: (name) => resolveTxt(name),
  };
}

// ---------------------------------------------------------------------------
// 画像の確認と SVG の無害化
// ---------------------------------------------------------------------------

/** 中身から画像の種類を決める (サーバーが返す Content-Type は信用しない)。画像でなければ null。 */
export function sniffImage(data: Buffer): string | null {
  if (data.length < 4) return null;
  if (data[0] === 0x89 && data.subarray(1, 4).toString("latin1") === "PNG")
    return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return "image/jpeg";
  if (data.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("latin1") === "RIFF" &&
    data.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  if (data[0] === 0 && data[1] === 0 && data[2] === 1 && data[3] === 0)
    return "image/x-icon";
  const head = data
    .subarray(0, 512)
    .toString("utf8")
    .replace(/^﻿/, "")
    .trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head))
    return "image/svg+xml";
  return null;
}

/** SVG で残す要素 (BIMI が使う SVG Tiny PS の範囲)。これ以外は中身ごと捨てる。 */
const SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "title",
  "desc",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "use",
  "clippath",
  "mask",
  "pattern",
  "symbol",
  "solidcolor",
]);

/** 属性の値に、外部の資源やスクリプトを指すものが含まれているか。 */
function unsafeValue(value: string): boolean {
  const lower = value.toLowerCase().replace(/\s+/g, "");
  if (/(javascript|vbscript|data):/.test(lower)) return true;
  if (lower.includes("@import") || lower.includes("expression(")) return true;
  // url(#id) だけを許す。正規表現で探すと、閉じない "url(" が大量に並んだ値で
  // 入力の長さの 2 乗の時間がかかるので、位置を順に進めながら読む。
  let from = 0;
  for (;;) {
    const start = lower.indexOf("url(", from);
    if (start === -1) return false;
    const end = lower.indexOf(")", start + 4);
    // 閉じていない url( は、以降もすべて閉じていない。外部を指すものとして扱う。
    if (end === -1) return true;
    const inner = lower.slice(start + 4, end).replace(/^['"]|['"]$/g, "");
    if (!inner.startsWith("#")) return true;
    from = end + 1;
  }
}

type XmlNode = Record<string, unknown>;

function cleanAttributes(
  attrs: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!attrs) return undefined;
  const kept: Record<string, string> = {};
  for (const [key, raw] of Object.entries(attrs)) {
    const name = key.slice(2); // "@_" を外す
    const lower = name.toLowerCase();
    const value = String(raw);
    if (lower.startsWith("on")) continue;
    if (lower === "href" || lower === "xlink:href") {
      if (!value.trim().startsWith("#")) continue;
    } else if (
      lower.includes(":") &&
      !["xmlns:xlink", "xml:space", "xml:lang"].includes(lower)
    ) {
      continue;
    }
    if (unsafeValue(value)) continue;
    kept[key] = value;
  }
  return kept;
}

function cleanNodes(nodes: XmlNode[]): XmlNode[] {
  const out: XmlNode[] = [];
  for (const node of nodes) {
    if ("#text" in node) {
      out.push(node);
      continue;
    }
    const tag = Object.keys(node).find((key) => key !== ":@");
    if (!tag || !SVG_ELEMENTS.has(tag.toLowerCase())) continue;
    const children = Array.isArray(node[tag]) ? (node[tag] as XmlNode[]) : [];
    const cleaned: XmlNode = { [tag]: cleanNodes(children) };
    const attrs = cleanAttributes(
      node[":@"] as Record<string, string> | undefined,
    );
    if (attrs) cleaned[":@"] = attrs;
    out.push(cleaned);
  }
  return out;
}

const svgParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

const svgBuilder = new XMLBuilder({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  suppressEmptyNode: true,
  processEntities: false,
});

/**
 * SVG から、スクリプト、外部の資源への参照、イベントの属性、知らない要素を取り除く。
 * 画像は <img> で出すのでスクリプトは元々動かないが、念のため無害化してから保存する。
 * 読めない、または <svg> で始まらないものは null。
 */
export function sanitizeSvg(text: string): string | null {
  // 実体の定義 (大量展開や外部ファイルの読み込みに使われる) を含むものは受け付けない。
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return null;
  let parsed: XmlNode[];
  try {
    parsed = svgParser.parse(text) as XmlNode[];
  } catch {
    return null;
  }
  const roots = cleanNodes(parsed).filter((node) => !("#text" in node));
  const root = roots[0];
  if (roots.length !== 1 || !root || !("svg" in root)) return null;
  const attrs = (root[":@"] ?? {}) as Record<string, string>;
  if (!attrs["@_xmlns"]) attrs["@_xmlns"] = "http://www.w3.org/2000/svg";
  root[":@"] = attrs;
  return svgBuilder.build([root]) as string;
}

/** 取得した画像を確かめ、保存する形にする。画像でなければ null。 */
export function acceptImage(data: Buffer): IconImage | null {
  const type = sniffImage(data);
  if (!type) return null;
  if (type === "image/svg+xml") {
    const svg = sanitizeSvg(data.toString("utf8"));
    return svg ? { contentType: type, data: Buffer.from(svg, "utf8") } : null;
  }
  return { contentType: type, data };
}

// ---------------------------------------------------------------------------
// 取得元ごとの処理
// ---------------------------------------------------------------------------

/** BIMI のレコードの中身。 */
export type BimiRecord = {
  /** l= のロゴの URL (https)。 */
  logo: string | null;
  /** a= の証明書 (VMC・CMC) の URL (https)。 */
  authority: string | null;
};

function httpsUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * BIMI の DNS レコード (「v=BIMI1; l=https://...; a=https://...」) を読む。
 * BIMI のレコードでなければ null。
 */
export function parseBimiRecord(records: string[][]): BimiRecord | null {
  for (const chunks of records) {
    const record = chunks.join("");
    if (!/^v\s*=\s*BIMI1\s*(;|$)/i.test(record.trim())) continue;
    const tags = new Map<string, string>();
    for (const part of record.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      tags.set(
        part.slice(0, eq).trim().toLowerCase(),
        part.slice(eq + 1).trim(),
      );
    }
    return {
      logo: httpsUrl(tags.get("l")),
      authority: httpsUrl(tags.get("a")),
    };
  }
  return null;
}

/** 取得結果。error は通信の失敗などで分からなかったこと (短い間だけ覚える)。 */
type Lookup = IconImage | null | "error";

async function lookupBimiRecord(
  deps: IconDeps,
  domain: string,
): Promise<BimiRecord | null | "missing"> {
  try {
    const records = await deps.resolveTxt(`default._bimi.${domain}`);
    const hasRecord = records.some((chunks) =>
      /^v\s*=\s*BIMI1/i.test(chunks.join("").trim()),
    );
    return hasRecord ? parseBimiRecord(records) : "missing";
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ENOTFOUND" || code === "ENODATA") return "missing";
    throw error;
  }
}

/**
 * BIMI のロゴ。ドメインに無ければ、組織のドメインのものを使う。
 * 証明書 (VMC・CMC、レコードの a=) を確かめられたときだけ、証明書に入っているロゴを使う
 * (l= のロゴは使わない)。証明書が無いと、似せたドメインに他社のロゴを置かれても
 * 見分けられないため。
 */
/** BIMI のレコード。ドメインに無ければ組織のドメインのもの。無ければ null。 */
async function findBimiRecord(
  deps: IconDeps,
  domain: string,
): Promise<{ record: BimiRecord | null; recordDomain: string } | null> {
  let recordDomain = domain;
  let record = await lookupBimiRecord(deps, domain);
  const org = organizationalDomain(domain);
  if (record === "missing" && org !== domain) {
    recordDomain = org;
    record = await lookupBimiRecord(deps, org);
  }
  return record === "missing" ? null : { record, recordDomain };
}

export async function fetchBimi(
  deps: IconDeps,
  domain: string,
): Promise<Lookup> {
  try {
    const found = await findBimiRecord(deps, domain);
    const record = found?.record;
    if (!found || !record?.authority) return null;
    const recordDomain = found.recordDomain;
    const result = await deps.fetchBytes(record.authority, {
      maxBytes: MAX_MARK_CERTIFICATE_BYTES,
      accept: "application/pem-certificate-chain, application/x-pem-file, */*",
    });
    if (!result) {
      warnBimi(domain, recordDomain, "証明書を取得できませんでした");
      return null;
    }
    const pem = result.body.toString("latin1");
    const svg = deps.verifyMark
      ? await deps.verifyMark(pem, recordDomain)
      : await verifyMarkCertificate(pem, recordDomain, {
          fetchCrl: async (url) =>
            (
              await deps.fetchBytes(url, {
                maxBytes: MAX_CRL_BYTES,
                accept: "application/pkix-crl, */*",
                // 失効リストは署名付きなので、http で配られるものも使う (多くは http)。
                allowHttp: true,
              })
            )?.body ?? null,
        });
    if (svg === "error") {
      warnBimi(domain, recordDomain, "失効リストで確かめられませんでした");
      return "error";
    }
    if (!svg) {
      warnBimi(
        domain,
        recordDomain,
        "証明書が条件 (名前・用途・期限・発行元・失効) に合いません",
      );
      return null;
    }
    if (deps.recordMark) {
      const owner = markOwner(pem);
      if (owner) {
        await deps
          .recordMark({ ...owner, domain: recordDomain })
          .catch(() => {});
      }
    }
    const image = acceptImage(Buffer.from(svg, "utf8"));
    // BIMI のロゴは SVG だけ。
    if (image?.contentType === "image/svg+xml") return image;
    warnBimi(domain, recordDomain, "証明書の中のロゴを SVG として読めません");
    return null;
  } catch (error) {
    warnBimi(domain, domain, `取得中に失敗しました (${String(error)})`);
    return "error";
  }
}

/**
 * 証明書 (a=) のあるレコードなのに、ロゴを出せなかった理由をログに残す (結果は覚えるので、
 * 同じドメインで出るのは覚えている期間に 1 回)。確認済みの印が出ない原因を調べるのに使う。
 */
function warnBimi(domain: string, recordDomain: string, reason: string) {
  console.warn(
    `BIMI のロゴを出せません: ${domain} (レコード: default._bimi.${recordDomain}) ${reason}`,
  );
}

/**
 * 証明書の無い BIMI のレコード (l= だけ) のロゴ。証明書 (a=) があるレコードは fetchBimi で
 * 確かめるので、ここでは使わない (証明書を確かめられなかったロゴを、l= から出さないため)。
 * ロゴは https で取得し (内部ネットワークは fetchBytes が拒む)、SVG だけを無害化して使う。
 * 誰でも置けるロゴなので、送信元の確認が取れたメールだけに使う (端末が bimi-logo を頼む条件)。
 */
export async function fetchBimiLogo(
  deps: IconDeps,
  domain: string,
): Promise<Lookup> {
  try {
    const found = await findBimiRecord(deps, domain);
    const record = found?.record;
    if (!record?.logo || record.authority) return null;
    const result = await deps.fetchBytes(record.logo, {
      maxBytes: MAX_BIMI_LOGO_BYTES,
      accept: "image/svg+xml",
    });
    if (!result) return null;
    const image = acceptImage(result.body);
    // BIMI のロゴは SVG だけ。
    return image?.contentType === "image/svg+xml" ? image : null;
  } catch {
    return "error";
  }
}

export function gravatarHash(address: string): string {
  return createHash("sha256")
    .update(address.trim().toLowerCase())
    .digest("hex");
}

export async function fetchGravatar(
  deps: IconDeps,
  hash: string,
): Promise<Lookup> {
  try {
    const result = await deps.fetchBytes(
      `https://gravatar.com/avatar/${hash}?s=128&d=404&r=g`,
      { maxBytes: MAX_IMAGE_BYTES, accept: "image/*" },
    );
    return result ? acceptImage(result.body) : null;
  } catch {
    return "error";
  }
}

type IconLink = { href: string; score: number };

/** <link> のタグ 1 つとして読む長さの上限。これより長いものは読まない。 */
const MAX_LINK_TAG = 4096;
/** 1 ページから読む <link> の数の上限。 */
const MAX_LINK_TAGS = 200;

/**
 * HTML から <link ...> のタグを順に取り出す。
 * 正規表現で探すと、閉じない "<link" が大量に並んだページで入力の長さの 2 乗の時間が
 * かかるので、位置を順に進めながら読み、1 つの長さと数に上限を置く。
 */
function linkTags(html: string): string[] {
  const lower = html.toLowerCase();
  const tags: string[] = [];
  let from = 0;
  while (tags.length < MAX_LINK_TAGS) {
    const start = lower.indexOf("<link", from);
    if (start === -1) break;
    from = start + 5;
    // "<linker" のような別の名前は飛ばす。
    if (/[a-z0-9_:-]/.test(lower.charAt(from))) continue;
    const end = lower.indexOf(">", from);
    if (end === -1) break;
    if (end - start <= MAX_LINK_TAG) tags.push(html.slice(start, end + 1));
    from = end + 1;
  }
  return tags;
}

/** HTML の <link rel="icon"> などから、アイコンの候補を良い順に並べる。 */
export function findIconLinks(html: string, base: string): string[] {
  const head = html.slice(0, MAX_HTML_BYTES);
  const links: IconLink[] = [];
  for (const tag of linkTags(head)) {
    const attr = (name: string) =>
      new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
        .exec(tag)
        ?.slice(1)
        .find((value) => value !== undefined);
    const rel = (attr("rel") ?? "").toLowerCase().split(/\s+/);
    const href = attr("href");
    if (!href) continue;
    let score: number;
    if (
      rel.includes("apple-touch-icon") ||
      rel.includes("apple-touch-icon-precomposed")
    ) {
      score = 180;
    } else if (rel.includes("icon")) {
      const type = (attr("type") ?? "").toLowerCase();
      const sizes = (attr("sizes") ?? "").toLowerCase();
      if (
        type.includes("svg") ||
        href.toLowerCase().split("?")[0]?.endsWith(".svg")
      ) {
        score = 200;
      } else if (sizes === "any") {
        score = 190;
      } else {
        const largest = Math.max(
          0,
          ...sizes
            .split(/\s+/)
            .map((size) => Number(size.split("x")[0]))
            .filter((size) => Number.isFinite(size)),
        );
        score = largest || 32;
      }
      // 大きすぎる画像は、小さく出すと潰れるわけではないが、取得の上限に掛かりやすい。
      if (score > 512) score = 100;
    } else continue;
    try {
      const url = new URL(href.replace(/&amp;/g, "&"), base);
      if (url.protocol !== "https:") continue;
      links.push({ href: url.toString(), score });
    } catch {}
  }
  links.sort((a, b) => b.score - a.score);
  return [...new Set(links.map((link) => link.href))];
}

/**
 * ドメインのサイトのアイコン。トップページの <link> を見て、無ければ /favicon.ico。
 * 「example.jp」には https でつながらず (接続を切られる、証明書が合わないなど)、
 * 「www.example.jp」だけが応えるサイトがあるので、1 つの取得の失敗では止めずに次を試す
 * (jrepoint.jp がこの形で、アイコンが出なかった)。どれも取れず、途中に通信の失敗が
 * あったときだけ "error" (しばらくしてから取り直す)。
 */
export async function fetchFavicon(
  deps: IconDeps,
  domain: string,
): Promise<Lookup> {
  let failed = false;
  const get = async (url: string, maxBytes: number, accept: string) => {
    try {
      return await deps.fetchBytes(url, { maxBytes, accept });
    } catch {
      failed = true;
      return null;
    }
  };
  for (const host of [domain, `www.${domain}`]) {
    const page = await get(`https://${host}/`, MAX_HTML_BYTES, "text/html");
    const candidates = page
      ? findIconLinks(page.body.toString("utf8"), page.url).slice(0, 3)
      : [];
    const origin = page ? new URL(page.url).origin : `https://${host}`;
    candidates.push(`${origin}/favicon.ico`);
    for (const url of candidates) {
      const result = await get(url, MAX_IMAGE_BYTES, "image/*");
      const image = result ? acceptImage(result.body) : null;
      if (image) return image;
    }
    if (page) return null;
  }
  return failed ? "error" : null;
}

// ---------------------------------------------------------------------------
// キャッシュ付きの取得
// ---------------------------------------------------------------------------

/** キャッシュ (sender_icons) に、どの版のサーバーで作ったかを覚えておく行のキー。 */
const BUILD_MARKER_KEY = "meta:build";

/**
 * アイコンのキャッシュの版 (サーバーの版とコミット)。手元の開発 (版を埋め込まないビルド) では
 * null で、起動のたびに取り直すことはしない。
 */
export function iconCacheBuild(build: {
  version: string;
  commit: string | null;
}): string | null {
  if (build.commit) return `${build.version}+${build.commit}`;
  return build.version === "0.0.0-dev" ? null : build.version;
}

/**
 * デプロイしたとき (サーバーの版が前回と違うとき) に、覚えているアイコンをすべて期限切れにする。
 * 消さずに期限切れにするので、取り直せなかったときは前の画像を使い続ける (BIMI のロゴを除く)。
 * 取り直すのは、次に表示されたときに 1 つずつ (一度に相手のサーバーへ問い合わせない)。
 * 期限切れにしたら true。
 */
export async function expireIconsOnNewBuild(
  db: Database,
  build: string | null,
  now: () => number = Date.now,
): Promise<boolean> {
  if (!build) return false;
  const [marker] = await db
    .select({ data: senderIcons.data })
    .from(senderIcons)
    .where(eq(senderIcons.key, BUILD_MARKER_KEY));
  if (marker?.data?.toString("utf8") === build) return false;
  const at = new Date(now());
  await db.transaction(async (tx) => {
    await tx
      .update(senderIcons)
      .set({ expiresAt: at })
      .where(
        and(
          ne(senderIcons.key, BUILD_MARKER_KEY),
          sql`${senderIcons.expiresAt} > ${at}`,
        ),
      );
    const values = {
      contentType: null,
      data: Buffer.from(build, "utf8"),
      fetchedAt: at,
      // 版の印は期限切れにしない。
      expiresAt: new Date("9999-12-31T00:00:00Z"),
    };
    await tx
      .insert(senderIcons)
      .values({ key: BUILD_MARKER_KEY, ...values })
      .onConflictDoUpdate({ target: senderIcons.key, set: values });
  });
  return true;
}

export type SenderIconService = {
  /**
   * 差出人のアドレスについて、sources の順に探し、最初に見つかったものを返す。
   * refresh は利用者が更新したときで、覚えているものが REFRESH_MIN_AGE_MS より古ければ取り直す。
   */
  find(
    address: string,
    sources: IconSource[],
    options?: { refresh?: boolean },
  ): Promise<FoundIcon | null>;
  /**
   * ドメインの BIMI (証明書付きのロゴ、無ければ証明書の無いロゴ) を先に取りに行き、覚えておく。
   * 確かめられた差出人のメールを表示するときと同じ順に探す (bimi-prefetch.ts から呼ぶ)。
   * 覚えているものが REFRESH_MIN_AGE_MS より古ければ取り直す。
   */
  prefetchBimi(domain: string): Promise<IconSource | null>;
  /**
   * 覚えているものだけから、まとめて探す (外部へは取りに行かない)。items と同じ順に返す。
   * 見つかればその画像、どの取得元にも無いと分かっていれば null、期限切れや未取得の取得元に
   * 行き当たって分からなければ "unknown" (端末は 1 件ずつ find で取りに行く)。
   */
  findCached(
    items: { address: string; sources: IconSource[] }[],
  ): Promise<(FoundIcon | null | "unknown")[]>;
};

/**
 * 取得元ごとに sender_icons のキー。探さない取得元 (個人向けメールのドメインのファビコン) や、
 * ドメインが読めないアドレスは null。
 */
function iconCacheKey(address: string, source: IconSource): string | null {
  const domain = addressDomain(address);
  if (!domain) return null;
  switch (source) {
    case "bimi":
      // 証明書を確かめるようにする前のキャッシュ (bimi:) は使わない。
      return `bimi-mark:${domain}`;
    case "bimi-logo":
      return `bimi-logo:${domain}`;
    case "gravatar":
      return `gravatar:${gravatarHash(address)}`;
    case "favicon":
      return isPersonalMailDomain(domain)
        ? null
        : `favicon:${organizationalDomain(domain)}`;
  }
}

export function createSenderIconService(
  db: Database,
  deps: IconDeps,
  now: () => number = Date.now,
): SenderIconService {
  const inflight = new Map<string, Promise<IconImage | null>>();

  const load = async (
    key: string,
    fetcher: () => Promise<Lookup>,
    options: LookupOptions,
  ): Promise<IconImage | null> => {
    const [cached] = await db
      .select()
      .from(senderIcons)
      .where(eq(senderIcons.key, key));
    const fresh =
      cached &&
      cached.expiresAt.getTime() > now() &&
      !(
        options.refresh &&
        now() - cached.fetchedAt.getTime() >= REFRESH_MIN_AGE_MS
      );
    if (cached && fresh) {
      return cached.contentType && cached.data
        ? { contentType: cached.contentType, data: cached.data }
        : null;
    }
    const result = await fetcher();
    const image = result === "error" ? null : result;
    const ttl =
      result === "error"
        ? ERROR_TTL_MS
        : image
          ? (options.foundTtl ?? FOUND_TTL_MS)
          : MISSING_TTL_MS;
    // 通信に失敗したときは、前に取れていた画像があればそれを使い続ける。
    if (
      result === "error" &&
      options.keepOnError !== false &&
      cached?.contentType &&
      cached.data
    ) {
      await db
        .update(senderIcons)
        .set({ fetchedAt: new Date(now()), expiresAt: new Date(now() + ttl) })
        .where(eq(senderIcons.key, key));
      return { contentType: cached.contentType, data: cached.data };
    }
    const values = {
      contentType: image?.contentType ?? null,
      data: image?.data ?? null,
      fetchedAt: new Date(now()),
      expiresAt: new Date(now() + ttl),
    };
    await db
      .insert(senderIcons)
      .values({ key, ...values })
      .onConflictDoUpdate({
        target: senderIcons.key,
        set: {
          contentType: sql`excluded.content_type`,
          data: sql`excluded.data`,
          fetchedAt: sql`excluded.fetched_at`,
          expiresAt: sql`excluded.expires_at`,
        },
      });
    return image;
  };

  const cachedLookup = (
    key: string,
    fetcher: () => Promise<Lookup>,
    options: LookupOptions = {},
  ) => {
    const running = inflight.get(key);
    if (running) return running;
    const promise = load(key, fetcher, options).finally(() =>
      inflight.delete(key),
    );
    inflight.set(key, promise);
    return promise;
  };

  const find: SenderIconService["find"] = async (
    address,
    sources,
    { refresh = false } = {},
  ) => {
    const domain = addressDomain(address);
    if (!domain) return null;
    for (const source of sources) {
      const key = iconCacheKey(address, source);
      if (!key) continue;
      let image: IconImage | null = null;
      if (source === "bimi") {
        // 失効を早めに反映するため、覚える期間を短くし、確かめられないときは前のロゴも使わない。
        image = await cachedLookup(key, () => fetchBimi(deps, domain), {
          foundTtl: BIMI_FOUND_TTL_MS,
          keepOnError: false,
          refresh,
        });
      } else if (source === "bimi-logo") {
        image = await cachedLookup(key, () => fetchBimiLogo(deps, domain), {
          foundTtl: BIMI_FOUND_TTL_MS,
          refresh,
        });
      } else if (source === "gravatar") {
        image = await cachedLookup(
          key,
          () => fetchGravatar(deps, gravatarHash(address)),
          { refresh },
        );
      } else if (source === "favicon") {
        image = await cachedLookup(
          key,
          () => fetchFavicon(deps, organizationalDomain(domain)),
          { refresh },
        );
      }
      if (image) return { ...image, source };
    }
    return null;
  };

  const findCached: SenderIconService["findCached"] = async (items) => {
    const keys = items.map(({ address, sources }) =>
      sources.map((source) => iconCacheKey(address, source)),
    );
    const wanted = [
      ...new Set(keys.flat().filter((key): key is string => key !== null)),
    ];
    const rows =
      wanted.length > 0
        ? await db
            .select()
            .from(senderIcons)
            .where(inArray(senderIcons.key, wanted))
        : [];
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const time = now();
    return items.map(({ sources }, index) => {
      for (const [at, source] of sources.entries()) {
        const key = keys[index]?.[at];
        if (!key) continue;
        const row = byKey.get(key);
        // 覚えていない、または期限切れ。find なら取りに行くところなので、ここでは分からない。
        if (!row || row.expiresAt.getTime() <= time) return "unknown";
        if (row.contentType && row.data) {
          return { contentType: row.contentType, data: row.data, source };
        }
      }
      return null;
    });
  };

  return {
    find,
    findCached,
    async prefetchBimi(domain) {
      // BIMI はドメインごとなので、アドレスの名前の部分は何でもよい。
      const found = await find(`postmaster@${domain}`, ["bimi", "bimi-logo"], {
        refresh: true,
      });
      return found?.source ?? null;
    },
  };
}
