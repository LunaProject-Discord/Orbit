import type { ComposeDraft } from "@/lib/compose";

/**
 * 作成画面を新しいウィンドウで開くときに、書き始めの内容をそのウィンドウへ直接渡す (デスクトップ版)。
 *
 * 以前は、内容を下書きとしてサーバーに保存し終えてからウィンドウを開き、新しいウィンドウは
 * 下書きの一覧をサーバーから取得してから作成画面を出していた (通信 2 往復ぶん待つ)。
 * ウィンドウどうしは同じ localStorage を使うので、内容をそこへ置いてすぐにウィンドウを開き、
 * 新しいウィンドウは受け取った内容で作成画面をすぐに出す。保存は、新しいウィンドウが受け持つ。
 */

const OFFER_PREFIX = "orbit.compose-handoff.v1.";
/** 受け取ったウィンドウが、読み込み直しに備えて控えておく場所 (sessionStorage)。 */
const KEPT_PREFIX = "orbit.compose-handoff.kept.v1.";
/** 渡してから受け取られるまでの猶予。過ぎたものは、開けなかったウィンドウの残りとして捨てる。 */
const OFFER_TTL_MS = 60_000;

export type ComposeHandoff = {
  draft: ComposeDraft;
  /** まだ保存していない変更がある (受け取った側が保存する)。 */
  dirty: boolean;
  /** サーバーに保存済みの下書きなら、その版。まだ保存していなければ null。 */
  revision: number | null;
  /** サーバーに最後に保存された日時 (ISO 8601)。まだ保存していなければ null。 */
  savedAt: string | null;
};

type Stored = ComposeHandoff & { at: number };

function parse(raw: string | null, id: string): Stored | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Stored> | null;
    if (
      !value ||
      typeof value !== "object" ||
      typeof value.at !== "number" ||
      typeof value.dirty !== "boolean" ||
      !value.draft ||
      typeof value.draft !== "object" ||
      value.draft.idempotencyKey !== id ||
      !(value.revision === null || typeof value.revision === "number") ||
      !(value.savedAt === null || typeof value.savedAt === "string")
    ) {
      return null;
    }
    return value as Stored;
  } catch {
    return null;
  }
}

/** 受け取られないまま残った、古い内容を捨てる。 */
function sweep(now: number): void {
  try {
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(OFFER_PREFIX)) continue;
      const id = key.slice(OFFER_PREFIX.length);
      const stored = parse(window.localStorage.getItem(key), id);
      if (!stored || now - stored.at > OFFER_TTL_MS) stale.push(key);
    }
    for (const key of stale) window.localStorage.removeItem(key);
  } catch {
    // 片付けられなくても困らない。
  }
}

/**
 * 新しいウィンドウへ渡す内容を置く。置けなければ (保存領域が使えない、内容が大きすぎる) false。
 * false のときは、これまでどおりサーバーに保存してから開く。
 */
export function offerComposeHandoff(
  handoff: ComposeHandoff,
  now = Date.now(),
): boolean {
  sweep(now);
  try {
    const stored: Stored = { ...handoff, at: now };
    window.localStorage.setItem(
      `${OFFER_PREFIX}${handoff.draft.idempotencyKey}`,
      JSON.stringify(stored),
    );
    return true;
  } catch {
    return false;
  }
}

/** 置いた内容を取り下げる (ウィンドウを開けなかったとき)。 */
export function withdrawComposeHandoff(id: string): void {
  try {
    window.localStorage.removeItem(`${OFFER_PREFIX}${id}`);
  } catch {
    // 残っても、猶予を過ぎれば捨てられる。
  }
}

/**
 * 渡された内容を受け取る (1 度だけ)。受け取った内容は、このウィンドウを読み込み直したときの
 * ために控えておく (keptComposeHandoff)。渡されていなければ null。
 */
export function takeComposeHandoff(
  id: string,
  now = Date.now(),
): ComposeHandoff | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(`${OFFER_PREFIX}${id}`);
    if (raw) window.localStorage.removeItem(`${OFFER_PREFIX}${id}`);
  } catch {
    return null;
  }
  const stored = parse(raw, id);
  if (!stored || now - stored.at > OFFER_TTL_MS) return null;
  try {
    window.sessionStorage.setItem(
      `${KEPT_PREFIX}${id}`,
      JSON.stringify(stored),
    );
  } catch {
    // 控えられなくても、読み込み直さなければ困らない。
  }
  const { at: _at, ...handoff } = stored;
  return handoff;
}

/**
 * このウィンドウが前に受け取った内容 (読み込み直したあと、サーバーにも端末にも下書きが
 * 無いときに使う。何も書かないうちは、下書きをサーバーに保存していないため)。
 */
export function keptComposeHandoff(id: string): ComposeHandoff | null {
  try {
    const stored = parse(
      window.sessionStorage.getItem(`${KEPT_PREFIX}${id}`),
      id,
    );
    if (!stored) return null;
    const { at: _at, ...handoff } = stored;
    return handoff;
  } catch {
    return null;
  }
}
