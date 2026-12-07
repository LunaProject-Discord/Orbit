import { useEffect, useState, useSyncExternalStore } from "react";
import { type Account, fetchAccountPhoto } from "@/lib/api";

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

// ---------------------------------------------------------------------------
// 自分のアドレスの写真 (差出人のアイコン)
// ---------------------------------------------------------------------------

/** アドレス (小文字) → 写真のあるアカウント。アカウントの一覧を取るたびに作り直す。 */
let ownPhotos: ReadonlyMap<string, { id: string; hash: string }> = new Map();
const ownListeners = new Set<() => void>();

/**
 * 利用者のアカウントの一覧を知らせる (lib/offline の listAccounts が呼ぶ)。
 * 自分のアドレスの差出人や宛先に、そのアカウントの写真を出すために使う。
 */
export function setKnownAccounts(
  accounts: readonly Pick<Account, "id" | "email" | "photoHash">[],
): void {
  const next = new Map<string, { id: string; hash: string }>();
  for (const account of accounts) {
    const address = account.email.toLowerCase();
    // 同じアドレスのアカウントが複数あれば、先に並ぶものの写真を使う。
    if (account.photoHash && !next.has(address)) {
      next.set(address, { id: account.id, hash: account.photoHash });
    }
  }
  const same =
    next.size === ownPhotos.size &&
    [...next].every(([address, value]) => {
      const old = ownPhotos.get(address);
      return old?.id === value.id && old.hash === value.hash;
    });
  if (same) return;
  ownPhotos = next;
  for (const listener of ownListeners) listener();
}

function subscribeOwn(listener: () => void) {
  ownListeners.add(listener);
  return () => {
    ownListeners.delete(listener);
  };
}

/**
 * address が自分のアカウントのアドレスなら、そのアカウントの写真の URL。
 * 自分でないか写真が無ければ null、取っている間は undefined。
 * allowed が false (なりすましかもしれない差出人) なら探さない。
 */
export function useOwnAccountPhoto(
  address: string | null | undefined,
  allowed: boolean,
): string | null | undefined {
  const photos = useSyncExternalStore(
    subscribeOwn,
    () => ownPhotos,
    () => ownPhotos,
  );
  const own =
    allowed && address ? photos.get(address.toLowerCase()) : undefined;
  return useAccountPhoto(own?.id ?? "", own?.hash ?? null);
}

// ---------------------------------------------------------------------------
// 画像を載せる
// ---------------------------------------------------------------------------

/** 載せる画像の一辺の大きさ (px)。サーバーの上限 (256KB) に収まるよう JPEG にする。 */
export const UPLOAD_PHOTO_SIZE = 256;

/**
 * 選んだ画像を、真ん中で正方形に切り抜いて UPLOAD_PHOTO_SIZE に縮めた JPEG にする。
 * 透明な部分は白にする。画像として読めなければ投げる。
 */
export async function squarePhoto(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error("画像を読めませんでした。");
    const side = Math.min(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = UPLOAD_PHOTO_SIZE;
    canvas.height = UPLOAD_PHOTO_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像を縮められませんでした。");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, UPLOAD_PHOTO_SIZE, UPLOAD_PHOTO_SIZE);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (width - side) / 2,
      (height - side) / 2,
      side,
      side,
      0,
      0,
      UPLOAD_PHOTO_SIZE,
      UPLOAD_PHOTO_SIZE,
    );
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9),
    );
    if (!blob) throw new Error("画像を縮められませんでした。");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
