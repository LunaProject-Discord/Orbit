import { useEffect, useState } from "react";
import { fetchAccountPhoto } from "@/lib/api";

/**
 * アカウントのプロフィール写真 (Account.photoHash) を画像の URL にする。
 * 取った写真は、この起動の間はメモリに持つ (サイドバーや設定など、同じ写真を何か所にも出すため)。
 * URL に hash を付けて取るので、開き直したときはブラウザーの HTTP の控えから出る。
 */

/** 取れた写真の URL (blob:)。写真が無かった・取れなかったものは null。キーは「ID|hash」。 */
const resolved = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

function keyOf(accountId: string, hash: string) {
  return `${accountId}|${hash}`;
}

function load(accountId: string, hash: string): Promise<string | null> {
  const key = keyOf(accountId, hash);
  const known = resolved.get(key);
  if (known !== undefined) return Promise.resolve(known);
  let request = pending.get(key);
  if (!request) {
    request = fetchAccountPhoto(accountId, hash)
      .then((blob) => (blob ? URL.createObjectURL(blob) : null))
      .catch(() => null)
      .then((url) => {
        // 同じアカウントの古い写真は、もう使わない。
        for (const [other, value] of resolved) {
          if (other.startsWith(`${accountId}|`) && other !== key) {
            resolved.delete(other);
            if (value) {
              const old = value;
              // 表示中の画像が切り替わるのを待ってから捨てる。
              setTimeout(() => URL.revokeObjectURL(old), 30_000);
            }
          }
        }
        resolved.set(key, url);
        return url;
      })
      .finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

/**
 * アカウントの写真の URL。写真が無ければ null、取っている間は undefined。
 * hash が null や undefined (写真が無い、古いサーバー) なら null。
 */
export function useAccountPhoto(
  accountId: string,
  hash: string | null | undefined,
): string | null | undefined {
  const key = hash ? keyOf(accountId, hash) : null;
  const [state, setState] = useState<{
    key: string | null;
    url: string | null | undefined;
  }>(() => ({ key, url: key ? resolved.get(key) : null }));
  useEffect(() => {
    if (!hash || !key) return;
    const known = resolved.get(key);
    if (known !== undefined) {
      setState({ key, url: known });
      return;
    }
    let alive = true;
    void load(accountId, hash).then((url) => {
      if (alive) setState({ key, url });
    });
    return () => {
      alive = false;
    };
  }, [accountId, hash, key]);
  if (!key) return null;
  if (state.key === key) return state.url;
  return resolved.get(key);
}

/** アカウントのマークに写真を出すか (アイコンを選んでおらず、写真を使う設定で、写真がある)。 */
export function showsAccountPhoto(account: {
  icon: string | null;
  photoIcon?: boolean;
  photoHash?: string | null;
}): boolean {
  return (
    account.icon === null &&
    account.photoIcon !== false &&
    typeof account.photoHash === "string"
  );
}
