import { useEffect, useState, useSyncExternalStore } from "react";
import {
  fetchSenderIcon,
  fetchSenderIconsBatch,
  isVerifiedSender,
  type SenderCheck,
  type SenderIconBatchResult,
  SenderIconBatchUnsupported,
  type SenderIconSource,
} from "@/lib/api";
import { useSenderIconGravatar } from "@/lib/sender-icon-settings";
import {
  clearStoredIcons,
  loadStoredIcons,
  type StoredIcon,
  saveStoredIcon,
} from "@/lib/sender-icon-store";

/**
 * 差出人のアイコンを探す取得元を、探す順に決める。アイコンは認証の結果にかかわらず出し、
 * 認証の結果はアイコンの右下に重ねる印 (SenderAvatar の badge) で示す。
 * - BIMI のロゴ: 送信元の確認 (DMARC) が取れていて注意が無いメールだけ (BIMI の決まり。
 *   なりすましのメールに本物のロゴを出さない)。まず証明書 (VMC・CMC) を確かめたロゴ (bimi)、
 *   無ければ証明書の無いレコードの l= のロゴ (bimi-logo、確認済みの印は出さない)。
 * - Gravatar: 設定 (どの端末でも共通) で許したときだけ (アドレスのハッシュが Gravatar に送られるため)。
 *   サーバーも設定を確かめ、オフなら頼まれても使わない。
 * - ドメインのファビコン。
 * contact は、宛先や宛先の候補など、メールの差出人でない相手。確認結果が無いので、
 * 証明書で確かめられる BIMI と Gravatar だけを使う。
 */
export function senderIconSources(
  check: SenderCheck | null | undefined,
  gravatar: boolean,
  contact = false,
): SenderIconSource[] {
  if (contact) return gravatar ? ["bimi", "gravatar"] : ["bimi"];
  const sources: SenderIconSource[] = [];
  // 証明書の無いロゴ (bimi-logo) は誰でも置けるので、確認済みの印は出さず、アイコンとしてだけ使う。
  if (isVerifiedSender(check)) sources.push("bimi", "bimi-logo");
  if (gravatar) sources.push("gravatar");
  sources.push("favicon");
  return sources;
}

export type SenderIcon = { url: string; source: SenderIconSource | null };

/**
 * 取得の済んだアイコン (見つからなかったものは icon が null) と、取得したときの世代。
 * checked が false のものは、端末の控え (前に開いたとき) から出したもので、
 * この起動ではまだサーバーに確かめていない。hash はサーバーの iconHash。
 */
type Entry = {
  icon: SenderIcon | null;
  generation: number;
  hash: string | null;
  checked: boolean;
};

/** 取得の済んだアイコン。キーは「アドレス|取得元」。 */
const resolved = new Map<string, Entry>();
const pending = new Map<string, Promise<SenderIcon | null>>();
const MAX_ENTRIES = 1000;
/** 置き換えた画像の URL を捨てるまでの時間 (表示中の画像が切り替わるのを待つ)。 */
const REVOKE_DELAY_MS = 30_000;
/**
 * 1 件ずつ取りに行く (サーバーも外部へ取りに行く) ときに同時に問い合わせる数。サーバーが覚えている
 * ものはまとめて (fetchSenderIconsBatch) 受け取るので、ここに来るのは初めての差出人だけ。
 * 外部への取得は数秒かかることがあり、ほかの API の通信を詰まらせないよう少なめにする。
 */
const MAX_CONCURRENT = 3;
/** まとめて探す一度の件数 (サーバーの上限は 200)。 */
const BATCH_SIZE = 100;
let running = 0;
const waiting: (() => void)[] = [];

/**
 * 利用者が更新した回数。これより前の世代に取得したアイコンは、次に表示するときに取り直す
 * (取り直すまでは前の画像を出しておく)。
 */
let generation = 0;
const listeners = new Set<() => void>();

/**
 * 差出人のアイコンを取り直す (利用者がフォルダやアカウントを更新したとき)。
 * この端末で取得済みのアイコンを、表示したものから順に、ブラウザーとサーバーの控えを使わずに
 * 取り直す (サーバーは、1 時間以内に取得したものは取り直さない)。
 */
export function reloadSenderIcons() {
  generation++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentGeneration = () => generation;

// ---------------------------------------------------------------------------
// 端末の控え (IndexedDB)
// ---------------------------------------------------------------------------

/** 控えから読んだもの (まだ表示していないもの)。表示するときに resolved へ移す。 */
const stored = new Map<string, StoredIcon>();
let storeReady = false;
/** 控えの読み込み。モジュールを読んだときに始め、アイコンを探す前に待つ。 */
const storeLoading: Promise<void> =
  typeof window === "undefined"
    ? Promise.resolve()
    : loadStoredIcons()
        .then((icons) => {
          for (const icon of icons) {
            if (!resolved.has(icon.key)) stored.set(icon.key, icon);
          }
        })
        .catch(() => {})
        .finally(() => {
          storeReady = true;
        });

/** 取得済みのもの。無ければ、端末の控えから (まだ確かめていないものとして) 出す。 */
function known(key: string): Entry | undefined {
  const entry = resolved.get(key);
  if (entry) return entry;
  const saved = stored.get(key);
  if (!saved) return undefined;
  stored.delete(key);
  const restored: Entry = {
    icon:
      saved.bytes && saved.contentType
        ? {
            url: URL.createObjectURL(
              new Blob([saved.bytes], { type: saved.contentType }),
            ),
            source: saved.source,
          }
        : null,
    // 前の起動で取得したもの。この起動で更新されていれば取り直す。
    generation: 0,
    hash: saved.hash,
    checked: false,
  };
  remember(key, restored);
  return restored;
}

function persist(
  key: string,
  icon: { blob: Blob; source: SenderIconSource | null } | null,
  hash: string | null,
) {
  void (async () => {
    await saveStoredIcon({
      key,
      source: icon?.source ?? null,
      contentType: icon?.blob.type || null,
      bytes: icon ? await icon.blob.arrayBuffer() : null,
      hash,
      savedAt: Date.now(),
    });
  })().catch(() => {});
}

/** ログアウトしたときに、端末の控えと覚えているアイコンを消す。 */
export async function clearSenderIcons(): Promise<void> {
  stored.clear();
  for (const entry of resolved.values()) revokeLater(entry.icon?.url);
  resolved.clear();
  await clearStoredIcons();
}

// ---------------------------------------------------------------------------
// 取得
// ---------------------------------------------------------------------------

async function slot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await task();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function revokeLater(url: string | undefined) {
  if (url) setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

function remember(key: string, entry: Entry) {
  const previous = resolved.get(key);
  if (previous) {
    if (previous.icon?.url !== entry.icon?.url) revokeLater(previous.icon?.url);
    // 入れ直して、新しいものとして並べる。
    resolved.delete(key);
  } else if (resolved.size >= MAX_ENTRIES) {
    // いちばん古いものから捨てる (Map は入れた順に並ぶ)。
    const oldest = resolved.keys().next().value;
    if (oldest !== undefined) {
      revokeLater(resolved.get(oldest)?.icon?.url);
      resolved.delete(oldest);
    }
  }
  resolved.set(key, entry);
}

type BatchItem = {
  address: string;
  sources: SenderIconSource[];
  known?: string;
  resolve: (result: SenderIconBatchResult) => void;
  reject: (error: unknown) => void;
};

/** 次にまとめて問い合わせるもの。同じ描画で表示された行の分を 1 回の通信にまとめる。 */
let batchQueue: BatchItem[] = [];
let batchScheduled = false;
/** サーバーがまとめて探す受け口を持たない (古い版)。以後は 1 件ずつ取りに行く。 */
let batchUnsupported = false;

function flushBatch() {
  batchScheduled = false;
  const items = batchQueue;
  batchQueue = [];
  for (let index = 0; index < items.length; index += BATCH_SIZE) {
    const chunk = items.slice(index, index + BATCH_SIZE);
    fetchSenderIconsBatch(
      chunk.map(({ address, sources, known }) => ({
        address,
        sources,
        ...(known ? { known } : {}),
      })),
    ).then(
      (results) => {
        for (const [at, item] of chunk.entries()) {
          const result = results[at];
          if (result) item.resolve(result);
          else item.reject(new Error("missing"));
        }
      },
      (error: unknown) => {
        if (error instanceof SenderIconBatchUnsupported)
          batchUnsupported = true;
        for (const item of chunk) item.reject(error);
      },
    );
  }
}

function askBatch(
  address: string,
  sources: SenderIconSource[],
  known: string | null,
): Promise<SenderIconBatchResult> {
  return new Promise((resolve, reject) => {
    batchQueue.push({
      address,
      sources,
      ...(known ? { known } : {}),
      resolve,
      reject,
    });
    if (!batchScheduled) {
      batchScheduled = true;
      setTimeout(flushBatch, 0);
    }
  });
}

function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) {
    bytes[index] = text.charCodeAt(index);
  }
  return bytes;
}

/** 1 件ずつ取りに行く (サーバーが覚えていなければ、サーバーが外部へ取りに行く)。 */
async function fetchOne(
  key: string,
  address: string,
  sources: SenderIconSource[],
  refresh: boolean,
  wanted: number,
): Promise<SenderIcon | null> {
  const result = await slot(() =>
    fetchSenderIcon(address, sources, { refresh }),
  );
  const icon = result
    ? { url: URL.createObjectURL(result.blob), source: result.source }
    : null;
  const hash = result ? result.hash : "none";
  remember(key, { icon, generation: wanted, hash, checked: true });
  persist(key, result, hash);
  return icon;
}

function load(
  key: string,
  address: string,
  sources: SenderIconSource[],
): Promise<SenderIcon | null> {
  const running = pending.get(key);
  if (running) return running;
  const wanted = generation;
  const promise = (async () => {
    await storeLoading;
    // 更新の前に取得したものは、控えを使わずに取り直す。初めて表示するものは控えを使う
    // (更新のたびに、見たことのない差出人の分まで相手のサーバーへ問い合わせないため)。
    const before = known(key);
    const refresh = before !== undefined && before.generation < wanted;
    if (refresh || batchUnsupported) {
      return fetchOne(key, address, sources, refresh, wanted);
    }
    let result: SenderIconBatchResult;
    try {
      result = await askBatch(address, sources, before?.hash ?? null);
    } catch {
      return fetchOne(key, address, sources, false, wanted);
    }
    switch (result.status) {
      case "unknown":
        return fetchOne(key, address, sources, false, wanted);
      case "same": {
        const icon = resolved.get(key)?.icon ?? before?.icon ?? null;
        remember(key, {
          icon,
          generation: wanted,
          hash: result.hash,
          checked: true,
        });
        return icon;
      }
      case "none":
        remember(key, {
          icon: null,
          generation: wanted,
          hash: result.hash,
          checked: true,
        });
        persist(key, null, result.hash);
        return null;
      case "found": {
        const blob = new Blob([decodeBase64(result.data)], {
          type: result.contentType,
        });
        const icon = { url: URL.createObjectURL(blob), source: result.source };
        remember(key, {
          icon,
          generation: wanted,
          hash: result.hash,
          checked: true,
        });
        persist(key, { blob, source: result.source }, result.hash);
        return icon;
      }
    }
  })()
    // 通信できないときなどは覚えずに (前に取れていたものがあればそれを出し)、次に表示したときに取り直す。
    .catch(() => resolved.get(key)?.icon ?? null)
    .finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}

/**
 * 差出人のアイコンの URL (端末の中の blob: URL)。無い、まだ取れていない、
 * または enabled が false なら null で、呼び出し側は人のアイコンを出す。
 */
export function useSenderIcon(
  address: string | null | undefined,
  check: SenderCheck | null | undefined,
  enabled: boolean,
  /** 差出人でない相手 (宛先、宛先の候補)。senderIconSources を参照。 */
  contact = false,
  /** BIMI のロゴだけを探す (アイコンを出さないときに、送信元の印のためだけに確かめる)。 */
  bimiOnly = false,
): SenderIcon | null {
  const senderIconGravatar = useSenderIconGravatar();
  const wantedGeneration = useSyncExternalStore(
    subscribe,
    currentGeneration,
    () => 0,
  );
  const sources: SenderIconSource[] =
    enabled && address
      ? bimiOnly
        ? isVerifiedSender(check)
          ? ["bimi"]
          : []
        : senderIconSources(check, senderIconGravatar, contact)
      : [];
  const key =
    address && sources.length > 0
      ? `${address.toLowerCase()}|${sources.join(",")}`
      : null;
  const [icon, setIcon] = useState<{
    key: string;
    icon: SenderIcon | null;
  } | null>(() => {
    // 端末の控えを読み終えていれば、最初の描画から出す。
    const entry = key && storeReady ? known(key) : undefined;
    return key && entry ? { key, icon: entry.icon } : null;
  });
  useEffect(() => {
    if (!key || !address) return;
    let alive = true;
    const run = () => {
      const entry = known(key);
      if (entry) setIcon({ key, icon: entry.icon });
      // 今の世代で、この起動でサーバーに確かめたものなら、取り直さない。
      if (entry?.checked && entry.generation >= wantedGeneration) return;
      void load(
        key,
        address,
        key.split("|")[1]?.split(",") as SenderIconSource[],
      ).then((result) => {
        if (alive) setIcon({ key, icon: result });
      });
    };
    if (storeReady) run();
    else
      void storeLoading.then(() => {
        if (alive) run();
      });
    return () => {
      alive = false;
    };
  }, [key, address, wantedGeneration]);
  if (!key) return null;
  if (icon?.key === key) return icon.icon;
  return resolved.get(key)?.icon ?? null;
}

/**
 * 差出人のロゴを BIMI (証明書 VMC・CMC 付き) で確かめられたか。確かめられたときだけ、
 * 送信元を確認済みの印を出す (DMARC の合格だけでは、似せたドメインでも合格するため出さない)。
 * iconShown は、同じ差出人のアイコンを出しているか。出していればその取得結果を使い、
 * 出していなければ BIMI のロゴだけを確かめる。
 */
export function useBimiVerified(
  address: string | null | undefined,
  check: SenderCheck | null | undefined,
  iconShown: boolean,
): boolean {
  const icon = useSenderIcon(address, check, true, false, !iconShown);
  return icon?.source === "bimi";
}
