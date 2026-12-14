import { MicrosoftOAuthError } from "@orbit/core";
import { GraphError } from "./graph-client.js";

/**
 * 一時的な失敗が続いても、この時間までは画面にエラーを出さずに再試行だけを続ける。
 * Microsoft Graph は、特定のメールボックスだけ数分ほど 503 を返すことがある。
 */
export const TRANSIENT_GRACE_MS = 3 * 60_000;
/** 受信トレイ以外のフォルダが、この時間ずっと同期できなければ画面に知らせる。 */
export const FOLDER_GRACE_MS = 10 * 60_000;
/** 同じメールの取得にこの回数続けて失敗したら、しばらく後回しにする。 */
const ITEM_MAX_FAILURES = 3;
/** 後回しにしたメールを、もう一度試すまでの時間。 */
const ITEM_RETRY_MS = 30 * 60_000;

/**
 * 時間をおけば直る見込みのある失敗か (Microsoft 側の障害や制限、通信の失敗、時間切れ)。
 * こうした失敗は、続いたときだけ画面に出す。
 */
export function isTransientError(error: unknown): boolean {
  if (error instanceof GraphError) {
    return error.status === 429 || error.serverFault;
  }
  if (error instanceof MicrosoftOAuthError) {
    return error.status === 429 || error.status >= 500;
  }
  if (!(error instanceof Error)) return false;
  return (
    error.message === "fetch failed" ||
    error.name === "TimeoutError" ||
    error.name === "AbortError"
  );
}

/**
 * 取得に失敗し続けるメールを覚えておき、しばらく後回しにする。
 * 1 通だけ Microsoft 側で壊れているようなときに、それより後のメールの取得まで止めないため。
 * ワーカーを再起動すると忘れる (もう一度試すだけなので困らない)。
 */
export class ItemFailures {
  private readonly items = new Map<string, { count: number; until: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** 失敗を数える。後回しにすることになったら true。 */
  record(id: string): boolean {
    const item = this.items.get(id) ?? { count: 0, until: 0 };
    item.count++;
    const skip = item.count >= ITEM_MAX_FAILURES;
    if (skip) item.until = this.now() + ITEM_RETRY_MS;
    this.items.set(id, item);
    return skip;
  }

  /** 取得できた。失敗の数を忘れる。 */
  clear(id: string) {
    this.items.delete(id);
  }

  /** いま後回しにしているメール。 */
  skipped(): string[] {
    const now = this.now();
    const ids: string[] = [];
    for (const [id, item] of this.items) {
      if (item.until > now) ids.push(id);
    }
    return ids;
  }
}
