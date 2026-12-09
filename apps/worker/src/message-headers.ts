import {
  type AuthResults,
  type AuthTrust,
  checkSender,
  ignoredAuthservId,
  internalCheckApplies,
  isInternalSender,
  ORG_AUTH_AS_HEADER,
  SENDER_CHECK_VERSION,
  type SenderCheck,
  selectAuthResults,
} from "@orbit/core";
import { type Address, type accounts, messages } from "@orbit/db";
import { isNull, or, sql } from "drizzle-orm";
import { clean } from "./message-parse.js";

/**
 * 取り込み時に IMAP へ要求するヘッダー (References はスレッドのまとめに使う)。
 * Authentication-Results は送信元の認証結果 (SPF・DKIM・DMARC)。
 */
export const FETCH_HEADERS = [
  "references",
  "list-id",
  "list-unsubscribe",
  "authentication-results",
  // 組織内のメールかを見分ける (Exchange Online、@orbit/core の isInternalSender)。
  ORG_AUTH_AS_HEADER,
];

/** 後から補うときに IMAP へ要求するヘッダー。 */
export const LIST_HEADERS = [
  "list-id",
  "list-unsubscribe",
  "authentication-results",
  // 組織内のメールかを見分ける (Exchange Online、@orbit/core の isInternalSender)。
  ORG_AUTH_AS_HEADER,
];

/** メーリングリストやメールマガジンの情報。 */
export type ListInfo = {
  /** List-Id ヘッダーの ID。無ければ null。 */
  listId: string | null;
  /** List-Unsubscribe ヘッダーにあった配信停止の宛先 (https / mailto の URL)。 */
  listUnsubscribe: string[];
};

const MAX_LIST_ID = 255;
const MAX_UNSUBSCRIBE_URLS = 4;
const MAX_URL_LENGTH = 2000;

/** 画面にリンクとして出してよい配信停止の URL か (https と mailto だけ)。 */
function isUnsubscribeUrl(value: string): boolean {
  if (value.length > MAX_URL_LENGTH || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
}

/**
 * List-Id の値から ID を取り出す。「説明 <id>」の形なら山かっこの中、
 * 山かっこが無ければ値そのもの。
 */
function parseListId(value: string | undefined): string | null {
  if (!value) return null;
  const bracketed = /<([^<>]*)>\s*$/.exec(value);
  const id = clean(bracketed ? bracketed[1] : value).trim();
  // 山かっこが無いのに空白を含む値は、ID ではなく説明だけなので使わない。
  if (!id || (!bracketed && /\s/.test(id))) return null;
  return id.slice(0, MAX_LIST_ID);
}

/** List-Unsubscribe の値 (「<url>, <url>」) から、使える URL を取り出す。 */
function parseListUnsubscribe(value: string | undefined): string[] {
  const urls: string[] = [];
  for (const match of value?.matchAll(/<([^<>]*)>/g) ?? []) {
    // 長い URL は折り返されて、途中に空白が入っていることがある。
    const url = clean(match[1]).replace(/\s+/g, "");
    if (isUnsubscribeUrl(url) && !urls.includes(url)) urls.push(url);
    if (urls.length >= MAX_UNSUBSCRIBE_URLS) break;
  }
  return urls;
}

/**
 * ヘッダーの補完がまだのメール (項目を足す前に取り込んだもの)。裏で少しずつ補う。
 */
export const headersPending = isNull(messages.headersFetchedAt);

/**
 * 送信元の確認結果がまだ無いメール、または古い決まり (信頼する判定サーバーとの照合の前など) で
 * 作った結果のメール。開いたときや一覧に見えたときにすぐ補い (body-fetch.ts)、残りも裏で少しずつ補う。
 * 部分索引 messages_sender_check_pending_idx (packages/db の schema.ts) の条件と同じ式にするため、
 * 版はパラメーターではなく文字列で埋め込む (パラメーターだと索引が使われないことがある)。
 */
export const senderCheckPending = or(
  isNull(messages.senderCheck),
  sql`(${messages.senderCheck}->>'version') is distinct from ${sql.raw(`'${SENDER_CHECK_VERSION}'`)}`,
);

/**
 * 判定結果が無いメールのうち、取り直しの候補 (@orbit/core の authRecheckCandidate)。
 * 理由 (ignoredAuthservId) を記録する前に判定したものと、信頼しない判定サーバーの結果だけが
 * あったもの。開いたときや一覧に見えたときだけ、authRecheckNeeded で確かめて取り直す
 * (裏の補完の対象にすると、索引を使えず全件を探すことになるため)。
 */
export const authRecheckCandidate = sql`(${messages.authResults} is null and ${messages.senderCheck}->>'version' = ${sql.raw(`'${SENDER_CHECK_VERSION}'`)} and (not (${messages.senderCheck} ? 'ignoredAuthservId') or jsonb_typeof(${messages.senderCheck}->'ignoredAuthservId') = 'string'))`;

/**
 * 裏でヘッダーを取り直すメール。ヘッダーの補完がまだのものと、送信元の確認結果が無い・古いもの。
 * 取り直すとそのたびに検索用の列と索引も作り直されて DB が重くなるため、
 * 呼び出し側は少しずつ (1 回分ごとに headerBackfillPause を挟んで) 進める。
 */
/**
 * 組織内のメールかをまだ調べていないメール (@orbit/core の internalRecheckNeeded の候補)。
 * 取り直すかは、アカウントと差出人を見て internalRecheckNeeded (authRecheckNeeded) で決める。
 */
export const internalRecheckCandidate = sql`(${messages.senderCheck}->>'version' = ${sql.raw(`'${SENDER_CHECK_VERSION}'`)} and not (${messages.senderCheck} ? 'internal'))`;

export const headerBackfillPending = or(headersPending, senderCheckPending);

/** 同期するアカウント (信頼する判定サーバーを決めるのに使う列)。 */
export type AuthTrustSource = Partial<
  Pick<typeof accounts.$inferSelect, "provider" | "imapHost" | "email">
>;

/**
 * アカウントの、信頼する判定サーバー (authserv-id) の決め方。種類が分からなければ null
 * (どのヘッダーも信頼しない = 認証の結果は無いものとして扱う)。
 */
export function authTrustOf(account: AuthTrustSource): AuthTrust | null {
  if (!account.provider) return null;
  return {
    provider: account.provider,
    host: account.imapHost ?? null,
    address: account.email ?? null,
  };
}

/**
 * 取り込み済みのメールにヘッダーを補うとき、1 回分 (数百通の書き換え) ごとに空ける間。
 * 書き換えるたびに検索用の列と索引も作り直されるので、続けて流すと DB が重くなり、
 * 画面の一覧の読み込みが遅くなる。急がない作業なので、間を空けて少しずつ進める。
 */
export const HEADER_BACKFILL_PAUSE_MS = 2_000;

/** 補完 1 回分のあとに待つ。 */
export function headerBackfillPause(): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, HEADER_BACKFILL_PAUSE_MS),
  );
}

/** メーリングリストの情報と、送信元の認証結果。 */
export type HeaderInfo = ListInfo & {
  /** つなぎ先のサーバーが付けた認証結果。ヘッダーが無ければ null。 */
  authResults: AuthResults | null;
  /** 認証結果と表示名から決めた、差出人の確認結果。 */
  senderCheck: SenderCheck;
};

/**
 * ヘッダーの名前 (小文字) と値の組から、メーリングリストの情報と認証結果を取り出す。
 * headers は、同じ名前のヘッダーを上 (最後に受け取ったサーバーが付けたもの) から順に返す。
 * 認証結果は、送り主も偽のヘッダーを書き込めるので、アカウントの信頼する判定サーバーが
 * いちばん上から付けたものだけを使う (selectAuthResults)。無ければ認証の結果は無いものとする。
 */
export function headerInfoOf(
  headers: (name: string) => string[],
  from: Address[],
  trust: AuthTrust | null,
): HeaderInfo {
  const values = headers("authentication-results");
  const authResults = selectAuthResults(values, trust);
  // 組織内のメール (同じ Microsoft 365 の組織の中で送られたもの) は、認証が無くても注意にしない。
  // 調べる対象のメールにだけ、結果 (true / false) を記録する。
  const internal = internalCheckApplies(from[0], trust)
    ? isInternalSender(from[0], trust, headers(ORG_AUTH_AS_HEADER))
    : undefined;
  const senderCheck = checkSender(from[0], authResults, internal);
  // 判定結果が無いときは、画面で理由を示せるように、信頼しない判定サーバーの名前
  // (ヘッダー自体が無ければ null) を残す。
  if (!authResults) {
    senderCheck.ignoredAuthservId = ignoredAuthservId(values, trust);
  }
  return {
    listId: parseListId(headers("list-id")[0]),
    listUnsubscribe: parseListUnsubscribe(headers("list-unsubscribe")[0]),
    authResults,
    senderCheck,
  };
}

/** IMAP で取得したヘッダー部分 (折り返しあり) から、メーリングリストの情報と認証結果を取り出す。 */
export function parseListHeaders(
  headers: Buffer | undefined,
  from: Address[],
  trust: AuthTrust | null,
): HeaderInfo {
  const unfolded = (headers?.toString("latin1") ?? "").replace(
    /\r?\n[ \t]+/g,
    " ",
  );
  return headerInfoOf(
    (name) =>
      [...unfolded.matchAll(new RegExp(`^${name}:(.*)$`, "gim"))].map(
        (line) => line[1]?.trim() ?? "",
      ),
    from,
    trust,
  );
}

/** Microsoft Graph の internetMessageHeaders から、メーリングリストの情報と認証結果を取り出す。 */
export function listInfoFromGraph(
  headers: { name?: string | null; value?: string | null }[] | null | undefined,
  from: Address[],
  trust: AuthTrust | null,
): HeaderInfo {
  return headerInfoOf(
    (name) =>
      (headers ?? [])
        .filter((item) => item.name?.toLowerCase() === name)
        .map((item) => item.value ?? ""),
    from,
    trust,
  );
}
