import { invokeDesktop } from "@/lib/desktop/app";

/**
 * 1 回のクリックと 2 回のクリックで動きを分ける所で、1 回目のあと 2 回目を待つ時間 (ms)。
 *
 * デスクトップ版は OS の「ダブルクリックの間隔」に合わせる (アプリ側の
 * apps/desktop/src-tauri/src/pointer.rs の double_click_interval)。ブラウザーは OS の値を
 * 読めないので、既定の値を使う。
 */
export const DEFAULT_DOUBLE_CLICK_MS = 250;
/** OS の値として受け付ける範囲 (ms)。Windows で選べるのは 200〜900。 */
const MIN_DOUBLE_CLICK_MS = 100;
const MAX_DOUBLE_CLICK_MS = 5000;

let current = DEFAULT_DOUBLE_CLICK_MS;

/** いまの待ち時間 (ms)。loadDoubleClickMs で読むまでは既定の値。 */
export function doubleClickMs(): number {
  return current;
}

/** アプリ側から返った値を、待ち時間として使える値に直す。使えなければ null。 */
export function toDoubleClickMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < MIN_DOUBLE_CLICK_MS || value > MAX_DOUBLE_CLICK_MS) return null;
  return Math.round(value);
}

/**
 * OS の値を読み直す。設定は利用者がいつでも変えられるので、画面を出すたびとウィンドウへ
 * 戻るたびに呼ぶ。ブラウザーや古いアプリでは何も変わらない。
 */
export async function loadDoubleClickMs(
  read: () => Promise<unknown> = () =>
    invokeDesktop<number | null>("double_click_interval"),
): Promise<number> {
  const value = toDoubleClickMs(await read());
  if (value !== null) current = value;
  return current;
}
