import {
  CaldavAuthError,
  CaldavClient,
  CaldavHostError,
  CaldavHttpError,
  CaldavXmlError,
} from "@orbit/core";

/** CalDAV に入れなかった理由。 */
export type CaldavFailure =
  | "auth_failed"
  | "host_not_allowed"
  | "host_not_found"
  | "invalid_url"
  | "not_caldav"
  | "connection_failed";

export type CaldavVerifyResult =
  | { ok: true }
  | { ok: false; reason: CaldavFailure };

export type CaldavVerifyOptions = {
  /** 開発用。内部ネットワークへの接続を許す。 */
  allowPrivateHosts: boolean;
  fetchImpl?: typeof fetch;
  isPrivateHost?: (host: string) => Promise<boolean>;
  /** 全体の待ち時間 (ミリ秒)。既定は 30 秒。 */
  timeoutMs?: number;
};

/**
 * CalDAV サーバーにログインでき、カレンダーのホーム (またはカレンダー) が見つかるかを確かめる。
 * iCloud は caldav.icloud.com から利用者ごとの pNN-caldav.icloud.com へ移る (CaldavClient が追う)。
 */
export async function verifyCaldav(
  startUrl: string,
  username: string,
  password: string,
  options: CaldavVerifyOptions,
): Promise<CaldavVerifyResult> {
  const client = new CaldavClient({
    username,
    password,
    allowPrivateHosts: options.allowPrivateHosts,
    ...(options.fetchImpl ? { fetchFn: options.fetchImpl } : {}),
    ...(options.isPrivateHost ? { isPrivateHost: options.isPrivateHost } : {}),
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  try {
    const found = await client.discover(startUrl);
    if (found.homeUrls[0]) await client.listCalendars(found.homeUrls[0]);
    return { ok: true };
  } catch (error) {
    if (error instanceof CaldavAuthError)
      return { ok: false, reason: "auth_failed" };
    if (error instanceof CaldavHostError)
      return { ok: false, reason: error.reason };
    if (error instanceof CaldavHttpError || error instanceof CaldavXmlError) {
      return { ok: false, reason: "not_caldav" };
    }
    return { ok: false, reason: "connection_failed" };
  }
}

/** 入力された URL を http(s) の URL にする。使えなければ null。 */
export function normalizeCaldavUrl(
  input: string,
  allowHttp: boolean,
): string | null {
  const trimmed = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  // パスワードを平文で送らないよう、http は開発用 (内部への接続を許すとき) だけにする。
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) {
    return null;
  }
  if (url.username || url.password) return null;
  url.hash = "";
  return url.toString();
}
