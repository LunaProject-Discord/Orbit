import { resolveSrv } from "node:dns/promises";
import { pinnedDispatcher, resolvesToPrivateAddress } from "@orbit/core";
import type { SrvRecord } from "./autoconfig.js";

/**
 * メールアドレスのドメインに CalDAV サーバーがありそうかを、パスワードを送らずに調べる (RFC 6764)。
 *
 * 1. SRV レコード _caldavs._tcp.<ドメイン> (TLS の CalDAV)
 * 2. https://<ドメイン>/.well-known/caldav に認証なしで PROPFIND し、CalDAV らしい応答
 *    (DAV ヘッダーに calendar-access がある、または転送の先で 207 / 401) が返るか
 *
 * ここで見つけるのは「ありそう」という候補だけ。本当に使えるかは、追加するときに
 * メールと同じユーザー名とパスワードでログインして確かめる。
 */

/** PROPFIND の結果。取得できなければ null。 */
export type CaldavProbeResult = {
  status: number;
  /** DAV ヘッダーの値。 */
  dav: string | null;
  /** 転送 (3xx) を 1 回以上たどった。 */
  redirected: boolean;
};

export type CaldavDiscoveryDeps = {
  resolveSrv: (name: string) => Promise<SrvRecord[]>;
  probe: (url: string) => Promise<CaldavProbeResult | null>;
};

const MAX_REDIRECTS = 3;

/** 見つかった CalDAV の起点の URL。無ければ null。 */
export async function discoverCaldav(
  domain: string,
  deps: CaldavDiscoveryDeps,
): Promise<string | null> {
  const [srv, probed] = await Promise.all([
    deps.resolveSrv(`_caldavs._tcp.${domain}`).catch(() => []),
    deps.probe(`https://${domain}/.well-known/caldav`).catch(() => null),
  ]);
  const record = [...srv]
    .filter((item) => item.name && item.name !== "." && item.port > 0)
    .sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0];
  if (record) {
    const host = record.name.toLowerCase().replace(/\.$/, "");
    return `https://${host}${record.port === 443 ? "" : `:${record.port}`}/`;
  }
  if (probed && looksLikeCaldav(probed)) return `https://${domain}/`;
  return null;
}

function looksLikeCaldav(result: CaldavProbeResult): boolean {
  if (result.dav?.toLowerCase().includes("calendar-access")) return true;
  // 転送の先でログインを求められた (CalDAV のサーバーへ転送する .well-known のよくある形)。
  return result.redirected && (result.status === 207 || result.status === 401);
}

/**
 * 実際の PROPFIND。allowPrivate が false なら、内部ネットワークを指すホストには
 * 接続しない (転送先も確かめる)。本文は読まずに捨てる。
 */
export function createCaldavProbe({
  allowPrivate,
  timeoutMs = 6_000,
  fetchImpl = fetch,
}: {
  allowPrivate: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): CaldavDiscoveryDeps["probe"] {
  return async (url) => {
    const signal = AbortSignal.timeout(timeoutMs);
    let target = url;
    let redirected = false;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = new URL(target);
      if (parsed.protocol !== "https:") return null;
      if (!allowPrivate) {
        const isPrivate = await resolvesToPrivateAddress(parsed.hostname).catch(
          () => null,
        );
        if (isPrivate !== false) return null;
      }
      const response = await fetchImpl(target, {
        method: "PROPFIND",
        headers: { depth: "0" },
        redirect: "manual",
        signal,
        // 確かめたあとで名前の指す先を変えられないよう、接続時にも確かめる。
        ...(allowPrivate ? {} : { dispatcher: pinnedDispatcher() }),
      } as RequestInit);
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return null;
        target = new URL(location, target).toString();
        redirected = true;
        continue;
      }
      return {
        status: response.status,
        dav: response.headers.get("dav"),
        redirected,
      };
    }
    return null;
  };
}

export function defaultCaldavDiscoveryDeps(
  allowPrivate: boolean,
): CaldavDiscoveryDeps {
  return {
    resolveSrv: (name) => resolveSrv(name),
    probe: createCaldavProbe({ allowPrivate }),
  };
}
