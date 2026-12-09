import { getDomain, parse } from "tldts";
import { activeBrands } from "./sender-brands.js";

/**
 * 送信元の認証 (SPF・DKIM・DMARC) の結果と、なりすましの疑いの判定。
 *
 * 結果は、つなぎ先のメールサーバー (Gmail なら mx.google.com) がメールに付けた
 * Authentication-Results ヘッダー (RFC 8601) を読むだけで、Orbit 自身は検証しない。
 * 差出人もこのヘッダーを書けるので、アカウントごとに「信頼する判定サーバーの名前 (authserv-id)」
 * を決め (authTrustRules)、その名前のヘッダーだけを使う (selectAuthResults)。
 */

/** 認証の 1 つの方式 (SPF など) の結果。 */
export type AuthMethodResult = {
  /** pass / fail / softfail / neutral / none / temperror / permerror など (小文字)。 */
  result: string;
  /** 確認したドメイン (SPF は smtp.mailfrom、DKIM は header.d、DMARC は header.from)。 */
  domain: string | null;
};

/** メールサーバーが付けた認証結果。 */
export type AuthResults = {
  /** 判定したサーバー (Authentication-Results の先頭の名前)。省かれていれば空。 */
  authservId: string;
  spf: AuthMethodResult | null;
  /** DKIM の署名ごとの結果 (署名が複数あれば複数)。 */
  dkim: AuthMethodResult[];
  dmarc: AuthMethodResult | null;
  /** Microsoft 365 / Outlook.com の総合判定 (compauth)。無ければ null。 */
  compauth: AuthMethodResult | null;
};

/** 差出人について画面に出す注意。 */
export type SenderWarning =
  /** DMARC に不合格 (送信元のドメインが認めていない送り方)。 */
  | "dmarc_fail"
  /** DMARC の結果は無いが、SPF に失敗し DKIM にも合格していない。 */
  | "auth_fail"
  /**
   * 判定サーバーの結果はあるが、どの認証 (DMARC・SPF・DKIM・Microsoft の総合判定) にも
   * 合格していない (送信元を示す認証が無い)。不合格 (dmarc_fail・auth_fail) のときは付けない。
   */
  | "no_auth"
  /** 表示名に書かれた会社名やアドレスと、実際のアドレスのドメインが違う。 */
  | "name_mismatch";

/** 一覧と詳細で使う、差出人の確認結果。 */
export type SenderCheck = {
  /** DMARC に合格し、合格したドメインが差出人のアドレスのドメインと一致している。 */
  verified: boolean;
  warnings: SenderWarning[];
  /** name_mismatch のとき、表示名から読み取った相手 (「Amazon」や「example.com」)。 */
  claimed: string | null;
  /**
   * claimed が会社やサービスの名前のとき、判定に使った公式のドメイン (先頭のいくつか)。
   * 一覧はサーバーが更新するので、画面の説明には、アプリに組み込んだ一覧ではなくこれを使う。
   * これを記録する前に判定したメールと、アドレスやドメインを名乗っていたときには無い。
   */
  claimedDomains?: string[];
  /**
   * 判定の決まりの版 (SENDER_CHECK_VERSION)。信頼する判定サーバーとの照合を入れる前に
   * 保存した結果には無い。版が古い結果は使わず、まだ確認していないもの (null) として扱う。
   */
  version?: number;
  /**
   * 信頼する判定サーバーの結果が無く、信頼しない判定サーバーの結果 (いちばん上の
   * Authentication-Results) だけがあったときの、その判定サーバーの名前 (authserv-id。
   * 名前の無いヘッダーなら空文字)。判定結果が無いときは、ヘッダー自体が無ければ null。
   * 画面で「なぜ判定結果が無いか」を示すのに使う。これを記録する前に判定したメールには無い
   * (authExplanationMissing)。
   */
  ignoredAuthservId?: string | null;
  /**
   * 組織内のメールか (isInternalSender)。同じ Microsoft 365 の組織の中で送られたメールは、
   * 外から届くメール向けの認証 (SPF・DKIM・DMARC) を通らないので、認証が無くても注意
   * (no_auth) を付けない。調べる対象 (internalCheckApplies) のメールにだけ true / false を
   * 記録する。対象でないメールと、これを記録する前に判定したメールには無い。
   */
  internal?: boolean;
};

/**
 * 判定の決まりの版。2 = 信頼する判定サーバー (authserv-id) のヘッダーだけを使う。
 * これより古い保存済みの結果 (差出人が書いた偽のヘッダーを拾っていたかもしれない) は、
 * 画面・招待の判定では「確認中」として扱い、開いたときや一覧に見えたときに取り直す。
 */
export const SENDER_CHECK_VERSION = 2;

/**
 * 判定結果が無いメールのうち、理由 (ignoredAuthservId) を記録する前に判定したもの。
 * 開いたときや一覧に見えたときに一度だけヘッダーを取り直して、理由を残す。
 */
export function authExplanationMissing(
  check: SenderCheck | null | undefined,
  auth: AuthResults | null | undefined,
): boolean {
  return (
    isCurrentSenderCheck(check) && !auth && !("ignoredAuthservId" in check)
  );
}

/**
 * 判定結果が無いメールのうち、取り直しを頼む候補 (理由をまだ記録していない、または
 * 信頼しない判定サーバーの結果だけがあった)。信頼する判定サーバーを後から足したときに
 * 取り直せるようにする。実際に取り直すかは、アカウントごとに authRecheckNeeded で決める。
 */
export function authRecheckCandidate(
  check: SenderCheck | null | undefined,
  auth: AuthResults | null | undefined,
): boolean {
  return (
    authExplanationMissing(check, auth) ||
    (isCurrentSenderCheck(check) &&
      !auth &&
      typeof check.ignoredAuthservId === "string")
  );
}

/**
 * 判定結果が無いメールを取り直すか。理由をまだ記録していないか、信頼しなかった判定サーバーを
 * いまは信頼するようになったとき (信頼する名前を後から足したとき)。
 */
export function authRecheckNeeded(
  check: SenderCheck | null | undefined,
  auth: AuthResults | null | undefined,
  trust: AuthTrust | null | undefined,
  from?: { address: string } | null,
): boolean {
  if (authExplanationMissing(check, auth)) return true;
  if (internalRecheckNeeded(check, trust, from)) return true;
  return (
    isCurrentSenderCheck(check) &&
    !auth &&
    typeof check.ignoredAuthservId === "string" &&
    isTrustedAuthservId(trust, check.ignoredAuthservId)
  );
}

/** 保存済みの確認結果が、いまの決まりで作ったものか。 */
export function isCurrentSenderCheck(
  check: SenderCheck | null | undefined,
): check is SenderCheck {
  return !!check && check.version === SENDER_CHECK_VERSION;
}

const MAX_HEADER = 8000;
const MAX_TOKEN = 255;

/** ( ) で囲んだコメントを取り除く (入れ子と、引用符の中のかっこに対応)。 */
function stripComments(value: string): string {
  let out = "";
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && i + 1 < value.length) {
      if (depth === 0) out += ch + value[i + 1];
      i++;
      continue;
    }
    if (depth === 0 && ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") {
      depth++;
      continue;
    }
    if (!quoted && ch === ")" && depth > 0) {
      depth--;
      // コメントは区切りとして扱う (前後の語がくっつかないように)。
      if (depth === 0) out += " ";
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

/** 引用符の外にある ; で区切る。 */
function splitStatements(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const ch of value) {
    if (ch === '"') quoted = !quoted;
    if (ch === ";" && !quoted) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return trimmed;
}

/** ドメインらしい値だけを小文字で返す (アドレスなら @ の後ろ)。 */
function domainOf(value: string | undefined): string | null {
  if (!value) return null;
  const raw = unquote(value).toLowerCase();
  const host = raw.includes("@") ? raw.slice(raw.lastIndexOf("@") + 1) : raw;
  const cleaned = host.replace(/\.$/, "");
  if (!cleaned || cleaned.length > MAX_TOKEN) return null;
  if (!/^[a-z0-9.-]+$/.test(cleaned) || !cleaned.includes(".")) return null;
  return cleaned;
}

type Statement = { method: string; result: string; props: Map<string, string> };

/** 「dkim=pass header.d=example.com header.s=sel」の形の 1 文を読む。 */
function parseStatement(text: string): Statement | null {
  const tokens = text.match(/(?:[^\s"]+|"(?:[^"\\]|\\.)*")+/g) ?? [];
  const head = tokens[0];
  if (!head) return null;
  const eq = head.indexOf("=");
  if (eq <= 0) return null;
  // 「dkim/1=pass」のように版が付くことがある。
  const method = head.slice(0, eq).split("/")[0]?.toLowerCase() ?? "";
  const result = head
    .slice(eq + 1)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (!method || !result) return null;
  const props = new Map<string, string>();
  for (const token of tokens.slice(1)) {
    const at = token.indexOf("=");
    if (at <= 0) continue;
    const key = token.slice(0, at).toLowerCase();
    if (!props.has(key)) props.set(key, token.slice(at + 1));
  }
  return { method, result, props };
}

/**
 * Authentication-Results ヘッダーの値を読む。読めなければ null。
 * 同じヘッダーが複数あるときは、いちばん上 (最後に受け取ったサーバーが付けたもの) を渡す。
 */
export function parseAuthenticationResults(
  value: string | null | undefined,
): AuthResults | null {
  if (!value) return null;
  const text = stripComments(value.slice(0, MAX_HEADER).replace(/\s+/g, " "));
  const statements = splitStatements(text);
  const first = statements[0];
  if (!first) return null;
  // 先頭は「判定したサーバー [版]」。Microsoft 365 / Outlook.com はこれを省き、
  // いきなり「spf=pass ...」で始めるので、その場合は判定したサーバーを空にする。
  const head = unquote(first.split(" ")[0] ?? "").toLowerCase();
  const omitted = /^[a-z][a-z0-9-]*(\/\d+)?=/.test(head);
  const authservId = omitted ? "" : head;
  if ((!omitted && !authservId) || authservId.length > MAX_TOKEN) return null;
  const rest = omitted ? statements : statements.slice(1);
  const results: AuthResults = {
    authservId,
    spf: null,
    dkim: [],
    dmarc: null,
    compauth: null,
  };
  for (const part of rest) {
    const statement = parseStatement(part);
    if (!statement) continue;
    const { method, result, props } = statement;
    if (method === "spf" && !results.spf) {
      results.spf = {
        result,
        domain:
          domainOf(props.get("smtp.mailfrom")) ??
          domainOf(props.get("smtp.helo")),
      };
    } else if (method === "dkim" && results.dkim.length < 8) {
      results.dkim.push({
        result,
        domain:
          domainOf(props.get("header.d")) ?? domainOf(props.get("header.i")),
      });
    } else if (method === "dmarc" && !results.dmarc) {
      results.dmarc = { result, domain: domainOf(props.get("header.from")) };
    } else if (method === "compauth" && !results.compauth) {
      results.compauth = { result, domain: null };
    }
  }
  return results;
}

/** 組織のドメイン (「mail.example.co.jp」なら「example.co.jp」)。判断できなければそのまま。 */
export function organizationalDomain(domain: string): string {
  const lower = domain.toLowerCase().replace(/\.$/, "");
  return getDomain(lower, { allowPrivateDomains: false }) ?? lower;
}

/**
 * 登録できるドメイン。organizationalDomain と違い、利用者に下の名前を貸し出すサービスの末尾
 * (github.io など、公開サフィックスの一覧の私的な部分) も末尾として扱うので、
 * 「someone.github.io」はそのまま返る。別の持ち主のものを同じ組織とみなしては困る照合
 * (BIMI の証明書の名前など) に使う。判断できなければそのまま。
 */
export function registrableDomain(domain: string): string {
  const lower = domain.toLowerCase().replace(/\.$/, "");
  return getDomain(lower, { allowPrivateDomains: true }) ?? lower;
}

/** アドレスのドメイン部分 (小文字)。無ければ null。 */
export function addressDomain(
  address: string | null | undefined,
): string | null {
  if (!address) return null;
  const at = address.lastIndexOf("@");
  if (at < 0) return null;
  return domainOf(address.slice(at + 1));
}

function normalizeName(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

/** 英字の名前が、単語 (前後が英数字でない) として含まれているか。日本語はそのまま含むか。 */
function containsName(name: string, word: string): boolean {
  if (!/^[a-z0-9 .!-]+$/.test(word)) return name.includes(word);
  let from = 0;
  while (true) {
    const at = name.indexOf(word, from);
    if (at < 0) return false;
    const before = name[at - 1];
    const after = name[at + word.length];
    if (
      (before === undefined || !/[a-z0-9]/.test(before)) &&
      (after === undefined || !/[a-z0-9]/.test(after))
    ) {
      return true;
    }
    from = at + 1;
  }
}

/**
 * 表示名 (normalizeName でそろえたもの) から、先頭や末尾の飾りを除いた名前。
 * 「【重要】SBI証券」「"SBI証券"」「[SBI証券]」は「sbi証券」。全体が一致するかを比べるのに使う。
 */
export function bareDisplayName(normalized: string): string {
  let name = normalized.trim();
  for (let step = 0; step < 4; step++) {
    const before = name;
    name = name
      // 先頭の「【重要】」「[お知らせ]」「(公式)」などの飾り。
      .replace(/^(?:【[^】]*】|\[[^\]]*\]|\([^)]*\)|<[^>]*>)\s*(?=\S)/u, "")
      // 全体を囲むかっこや引用符。
      .replace(/^["'「『【[(<]\s*(.+?)\s*["'」』】\])>]$/u, "$1")
      .trim();
    if (name === before) break;
  }
  return name.replace(/\s+/g, " ");
}

/** 判定と同じ形 (NFKC の小文字) にそろえた表示名。 */
export function normalizeDisplayName(value: string): string {
  return normalizeName(value);
}

/** 知られた末尾 (.com や .co.jp など、ICANN の一覧にあるもの) を持つドメインか。 */
function isKnownDomain(value: string): boolean {
  const parsed = parse(value, { allowPrivateDomains: false });
  return parsed.isIcann === true && parsed.domain !== null;
}

function sameOrganization(a: string, b: string): boolean {
  return organizationalDomain(a) === organizationalDomain(b);
}

/** 結果に残す公式のドメインの数 (画面の説明には先頭だけを使う)。 */
const CLAIMED_DOMAINS_LIMIT = 5;

/** 表示名が名乗っている相手と、会社やサービスならその公式のドメイン。 */
export type NameMismatch = {
  /** 表示名から読み取った相手 (「Amazon」や「example.com」)。 */
  claimed: string;
  /** 会社やサービスの名前なら、公式のドメイン (先頭のいくつか)。アドレスやドメインなら null。 */
  domains: string[] | null;
};

/**
 * 表示名が名乗っている相手が、実際のアドレスのドメインと食い違っていれば、その相手を返す。
 * 会社やサービスの名前は、いま使っている一覧 (sender-brands の activeBrands) から探す。
 */
export function nameMismatch(
  displayName: string | null | undefined,
  address: string | null | undefined,
): NameMismatch | null {
  const domain = addressDomain(address);
  const name = displayName?.trim();
  if (!domain || !name) return null;
  const normalized = normalizeName(name);

  // 表示名の中のメールアドレスやドメイン (「support@example.com」「example.com」)。
  const tokens =
    normalized.match(/[a-z0-9._%+-]*@?[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? [];
  for (const token of tokens) {
    const claimed = token.includes("@")
      ? addressDomain(token)
      : domainOf(token);
    // ドメインとして成り立つもの (知られた末尾を持つもの) だけを比べる。
    // アドレスの形ならそのまま比べ、ドメインだけのものは、知られた末尾を持つものだけを比べる
    // (「Next.js」「v1.2」などの語を、ドメインと取り違えないように)。
    if (!claimed || (!token.includes("@") && !isKnownDomain(claimed))) continue;
    if (!sameOrganization(claimed, domain)) {
      return { claimed: token, domains: null };
    }
  }

  const whole = bareDisplayName(normalized);
  for (const brand of activeBrands()) {
    const named =
      brand.match === "exact"
        ? brand.names.includes(whole)
        : brand.names.some((word) => containsName(normalized, word));
    if (!named) continue;
    const own = brand.domains.some((item) => sameOrganization(item, domain));
    if (!own) {
      return {
        claimed: brand.label,
        domains: brand.domains.slice(0, CLAIMED_DOMAINS_LIMIT),
      };
    }
  }
  return null;
}

/**
 * 表示名が名乗っている相手が、実際のアドレスのドメインと食い違っていれば、その相手を返す。
 * 例: 「Amazon <info@amaz0n-security.example>」なら「Amazon」。
 */
export function displayNameMismatch(
  displayName: string | null | undefined,
  address: string | null | undefined,
): string | null {
  return nameMismatch(displayName, address)?.claimed ?? null;
}

/**
 * DMARC の合格が、差出人のアドレスのドメインについてのものか。ドメインが書かれていなければ一致とみなさない。
 * Gmail はサブドメインの差出人 (updates@e.stripe.com) でも、組織のドメインの方針で判定したときは
 * header.from に組織のドメイン (stripe.com) を書くので、差出人の組織のドメインと同じなら一致とみなす。
 */
function dmarcAligned(dmarc: AuthMethodResult, fromDomain: string): boolean {
  if (!dmarc.domain) return false;
  return (
    dmarc.domain === fromDomain ||
    dmarc.domain === organizationalDomain(fromDomain)
  );
}

/** いずれかの認証に合格しているか (どのドメインについてかは問わない)。 */
function anyAuthPass(auth: AuthResults): boolean {
  return (
    auth.dmarc?.result === "pass" ||
    auth.spf?.result === "pass" ||
    auth.compauth?.result === "pass" ||
    auth.dkim.some((item) => item.result === "pass")
  );
}

/**
 * 差出人 (From の先頭) と認証結果から、画面に出す確認結果を決める。
 * internal は、組織内のメールかを調べた結果 (isInternalSender)。調べる対象でなければ渡さない。
 * 組織内のメールでも、認証に不合格 (dmarc_fail・auth_fail) なら組織内として扱わない。
 */
export function checkSender(
  from: { name?: string | null; address: string } | null | undefined,
  auth: AuthResults | null,
  internal?: boolean,
): SenderCheck {
  const warnings: SenderWarning[] = [];
  const fromDomain = addressDomain(from?.address);
  let verified = false;
  let trustedInternal = internal === true;
  if (auth && fromDomain) {
    const dmarc = auth.dmarc;
    if (dmarc?.result === "pass" && dmarcAligned(dmarc, fromDomain)) {
      verified = true;
    } else if (dmarc?.result === "fail") {
      warnings.push("dmarc_fail");
      trustedInternal = false;
    } else if (auth.compauth?.result === "fail") {
      // Microsoft は DMARC の記録が無いドメインでも、独自の総合判定で失敗を付ける。
      warnings.push("auth_fail");
      trustedInternal = false;
    } else if (
      auth.spf?.result === "fail" &&
      !auth.dkim.some((item) => item.result === "pass")
    ) {
      warnings.push("auth_fail");
      trustedInternal = false;
    } else if (!anyAuthPass(auth) && !trustedInternal) {
      // 組織内のメールは外向けの認証を通らないので、認証が無くても注意にしない。
      warnings.push("no_auth");
    }
  }
  const mismatch = nameMismatch(from?.name, from?.address);
  if (mismatch) warnings.push("name_mismatch");
  return {
    verified,
    warnings,
    claimed: mismatch?.claimed ?? null,
    // 会社やサービスの名前のときだけ、判定に使った公式のドメインを残す。
    ...(mismatch?.domains ? { claimedDomains: mismatch.domains } : {}),
    version: SENDER_CHECK_VERSION,
    ...(internal === undefined ? {} : { internal: trustedInternal }),
  };
}

/**
 * 組織の一覧が変わったとき、保存済みの確認結果の「名前の食い違い」だけを、いまの一覧で決め直す
 * (認証の結果は変えない)。結果が変わらなければ null。
 */
export function reapplyNameMismatch(
  check: SenderCheck,
  from: { name?: string | null; address: string } | null | undefined,
): SenderCheck | null {
  const mismatch = nameMismatch(from?.name, from?.address);
  const { claimedDomains: before, ...rest } = check;
  const warnings: SenderWarning[] = rest.warnings.filter(
    (item) => item !== "name_mismatch",
  );
  if (mismatch) warnings.push("name_mismatch");
  const next: SenderCheck = {
    ...rest,
    warnings,
    claimed: mismatch?.claimed ?? null,
    ...(mismatch?.domains ? { claimedDomains: mismatch.domains } : {}),
  };
  const same =
    next.claimed === check.claimed &&
    warnings.length === check.warnings.length &&
    JSON.stringify(next.claimedDomains ?? null) ===
      JSON.stringify(before ?? null);
  return same ? null : next;
}

/* ------------------------------------------------------------------ */
/* 信頼する判定サーバー (authserv-id)                                    */
/* ------------------------------------------------------------------ */

/** アカウントの種類と受信サーバー。どのヘッダーを信頼するかを決める。 */
export type AuthTrust = {
  provider: "gmail" | "microsoft" | "icloud" | "generic";
  /** 受信 (IMAP / POP3) のホスト名。Microsoft Graph など、無ければ null。 */
  host: string | null;
  /** アカウントのメールアドレス。組織内のメールかを調べるのに使う。分からなければ省く。 */
  address?: string | null;
};

type TrustRule =
  | { kind: "gmail" }
  | { kind: "microsoft" }
  | { kind: "icloud" }
  /** 一般のサーバー: 受信ホストと組織のドメイン (登録ドメイン) が同じ名前。 */
  | { kind: "domain"; domains: readonly string[] }
  | { kind: "none" };

/** 受信ホストの組織のドメインから、大手のサービスかを見分ける (一般の設定で足したアカウント)。 */
const HOST_PROVIDERS: Record<string, "gmail" | "microsoft" | "icloud"> = {
  "gmail.com": "gmail",
  "googlemail.com": "gmail",
  "office365.com": "microsoft",
  "outlook.com": "microsoft",
  "hotmail.com": "microsoft",
  "live.com": "microsoft",
  "me.com": "icloud",
  "icloud.com": "icloud",
};

/**
 * 受信ホストの組織のドメインと、判定サーバーの名前の組織のドメインが違うサービス。
 * ドコモメールは受信が *.spmode.ne.jp、判定サーバーの名前が docomo.ne.jp
 * (2026-12-01 あおいさんの実際のメールで確認)。
 */
const HOST_AUTHSERV_DOMAINS: Record<string, readonly string[]> = {
  "spmode.ne.jp": ["docomo.ne.jp"],
};

function hostDomain(host: string | null): string | null {
  if (!host) return null;
  const lower = host.trim().toLowerCase().replace(/\.$/, "");
  // IP アドレスや、公開サフィックスの下に無い名前 (localhost など) は比べられない。
  if (/^[0-9.]+$/.test(lower) || lower.includes(":")) return null;
  const parsed = parse(lower, { allowPrivateDomains: false });
  if (parsed.isIcann !== true || !parsed.domain) return null;
  return parsed.domain;
}

function trustRule(trust: AuthTrust | null | undefined): TrustRule {
  if (!trust) return { kind: "none" };
  if (trust.provider !== "generic") return { kind: trust.provider };
  const domain = hostDomain(trust.host);
  if (!domain) return { kind: "none" };
  const known = HOST_PROVIDERS[domain];
  if (known) return { kind: known };
  return {
    kind: "domain",
    domains: [domain, ...(HOST_AUTHSERV_DOMAINS[domain] ?? [])],
  };
}

/**
 * その判定サーバーの名前 (authserv-id、小文字) を信頼するか。
 * - Gmail: mx.google.com だけ (Gmail が受け取ったメールに付ける名前)。
 * - Microsoft (Graph、Outlook.com / Exchange Online の IMAP・POP3): 名前を省いた形 (空) か、
 *   .outlook.com で終わる名前。Exchange Online は名前を省いて付ける (公開資料のヘッダーの例)。
 *   .outlook.com は推測 (保護のサーバー *.protection.outlook.com が付けることがある)。
 *   mx.microsoft.com は Outlook.com が付ける名前 (2026-12-01 あおいさんの実際のメールで確認)。
 * - iCloud: .icloud.com で終わる名前。iCloud は dmarc.icloud.com / dkim-verifier.icloud.com /
 *   spf.icloud.com / bimi.icloud.com のように方式ごとに分けて付ける (レビューの記憶と、
 *   公開されているヘッダーの例による。推測を含む)。
 * - 一般の IMAP / POP3: 受信ホストと組織のドメイン (登録ドメイン) が同じ名前だけ。
 *   例: imap.example.net なら mx.example.net を信頼し、mx.small.example は信頼しない。
 *   受信ホストと判定サーバーのドメインが違うサービスは HOST_AUTHSERV_DOMAINS で足す。
 */
export function isTrustedAuthservId(
  trust: AuthTrust | null | undefined,
  authservId: string,
): boolean {
  const id = authservId.toLowerCase();
  const rule = trustRule(trust);
  switch (rule.kind) {
    case "gmail":
      return id === "mx.google.com";
    case "microsoft":
      return (
        id === "" || id === "mx.microsoft.com" || id.endsWith(".outlook.com")
      );
    case "icloud":
      return id.endsWith(".icloud.com");
    case "domain": {
      const domain = domainOf(id);
      return (
        domain !== null && rule.domains.includes(organizationalDomain(domain))
      );
    }
    default:
      return false;
  }
}

/** 画面に出す、信頼しない判定サーバーの名前の長さの上限。 */
const MAX_IGNORED_AUTHSERV_ID = 100;

/**
 * 信頼する判定サーバーの結果が無いときに、いちばん上の Authentication-Results を付けた
 * (信頼しない) 判定サーバーの名前を返す。信頼する結果がある、ヘッダーが無い、読めないときは null。
 * 差出人が書いたヘッダーの可能性もあるので、判定には使わず、画面の説明にだけ使う。
 */
export function ignoredAuthservId(
  values: readonly string[],
  trust: AuthTrust | null | undefined,
): string | null {
  if (selectAuthResults(values, trust)) return null;
  const parsed = parseAuthenticationResults(values[0]);
  if (!parsed || isTrustedAuthservId(trust, parsed.authservId)) return null;
  return parsed.authservId.slice(0, MAX_IGNORED_AUTHSERV_ID);
}

/** 読むヘッダーの数の上限 (中継が多いメールでも、上の数本だけを見る)。 */
const MAX_AUTH_HEADERS = 16;

/**
 * 同じメールの Authentication-Results (上から順) のうち、信頼する判定サーバーが付けたものだけを
 * まとめて返す。使うのは、いちばん上から続く信頼するヘッダーで、信頼しない名前・読めない
 * ヘッダー・同じ名前の 2 本目に当たったらそこでやめる (それより下は差出人が書いた可能性がある)。
 * iCloud のように方式ごとに分かれていれば、方式ごとに上のものを使う。
 * 信頼するヘッダーが無ければ null (認証の結果は無いものとして扱う = unknown)。
 */
export function selectAuthResults(
  values: readonly string[],
  trust: AuthTrust | null | undefined,
): AuthResults | null {
  const picked: AuthResults[] = [];
  const seen = new Set<string>();
  for (const value of values.slice(0, MAX_AUTH_HEADERS)) {
    const parsed = parseAuthenticationResults(value);
    if (!parsed) break;
    if (!isTrustedAuthservId(trust, parsed.authservId)) break;
    if (seen.has(parsed.authservId)) break;
    seen.add(parsed.authservId);
    picked.push(parsed);
  }
  const head = picked[0];
  if (!head) return null;
  return {
    authservId: head.authservId,
    spf: picked.find((item) => item.spf)?.spf ?? null,
    dkim: picked.flatMap((item) => item.dkim).slice(0, 8),
    dmarc: picked.find((item) => item.dmarc)?.dmarc ?? null,
    compauth: picked.find((item) => item.compauth)?.compauth ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* 組織内のメール (同じ Microsoft 365 の組織の中で送られたメール)          */
/* ------------------------------------------------------------------ */

/**
 * Exchange が、メールを受け付けたときの送り主の扱いを書くヘッダー (小文字)。
 * 値は Internal (認証して送った = 組織内) か Anonymous (認証なし = 外から)。
 */
export const ORG_AUTH_AS_HEADER = "x-ms-exchange-organization-authas";

/**
 * 個人向けの Microsoft のメール (Outlook.com) のドメインの先頭の名前。outlook.jp や
 * hotmail.co.jp など国ごとの末尾があるので、組織のドメインの先頭の名前で見分ける。
 * 個人向けは全利用者が 1 つの組織に入っていて、Internal が「同じ会社の人」を意味しない。
 */
const MICROSOFT_CONSUMER_LABELS = new Set([
  "outlook",
  "hotmail",
  "live",
  "msn",
  "windowslive",
  "passport",
]);

function isMicrosoftConsumerDomain(domain: string): boolean {
  const label = organizationalDomain(domain).split(".")[0] ?? "";
  return MICROSOFT_CONSUMER_LABELS.has(label);
}

/**
 * 組織内のメールかを調べる対象か。Microsoft のアカウント (Graph、Exchange Online の IMAP・POP3)
 * で、差出人のアドレスのドメインがアカウントのアドレスのドメインと同じ (完全に一致) とき。
 * 対象のメールには、調べた結果を sender_check.internal に記録する。
 */
export function internalCheckApplies(
  from: { address: string } | null | undefined,
  trust: AuthTrust | null | undefined,
): boolean {
  if (trustRule(trust).kind !== "microsoft") return false;
  const fromDomain = addressDomain(from?.address);
  const ownDomain = addressDomain(trust?.address);
  return fromDomain !== null && fromDomain === ownDomain;
}

/**
 * 組織内のメール (同じ Microsoft 365 の組織の中で、認証して送られたメール) か。
 * 次のすべてを満たすときだけ:
 * - Microsoft のアカウントで受け取った (ヘッダーを付けたのが Exchange Online だと言える)。
 * - 差出人のドメインが、アカウントのアドレスのドメインと同じ。別のドメインを名乗るメールは、
 *   組織内から送られていても「その差出人から」とは言えないので対象にしない。
 * - アカウントが個人向け (Outlook.com) のドメインでない。
 * - X-MS-Exchange-Organization-AuthAs があり、すべて Internal。
 *
 * このヘッダーは差出人も書けるが、Exchange は組織の外から届いたメールの
 * X-MS-Exchange-Organization-* を取り除いてから自分で付け直す (ヘッダーファイアウォール) ので、
 * Exchange Online の受信トレイにあるメールの Internal は Exchange が付けたものと言える。
 * 外からなりすましたメールは Anonymous になる。詳しくは docs/sender-auth.md。
 */
export function isInternalSender(
  from: { address: string } | null | undefined,
  trust: AuthTrust | null | undefined,
  authAs: readonly string[],
): boolean {
  if (!internalCheckApplies(from, trust)) return false;
  const ownDomain = addressDomain(trust?.address);
  if (!ownDomain || isMicrosoftConsumerDomain(ownDomain)) return false;
  return (
    authAs.length > 0 &&
    authAs.every((value) => value.trim().toLowerCase() === "internal")
  );
}

/**
 * 組織内のメールかをまだ調べていないメールで、調べると表示が変わりうるもの
 * (確認済みでも不合格でもない)。開いたときや一覧に見えたときに一度だけヘッダーを取り直す。
 */
export function internalRecheckNeeded(
  check: SenderCheck | null | undefined,
  trust: AuthTrust | null | undefined,
  from: { address: string } | null | undefined,
): boolean {
  return (
    isCurrentSenderCheck(check) &&
    !("internal" in check) &&
    !check.verified &&
    !check.warnings.includes("dmarc_fail") &&
    !check.warnings.includes("auth_fail") &&
    internalCheckApplies(from, trust)
  );
}
