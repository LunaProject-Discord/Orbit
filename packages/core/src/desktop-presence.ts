/**
 * デスクトップ版を使っている間は、スマホ (Android アプリの FCM、スマホのブラウザーの Web Push) へ
 * 通知を送らない (Discord と同じ考え方)。
 *
 * - デスクトップ版は、パソコンで最後に操作 (キーボード・マウスなど) があった時刻を、
 *   1 分ほどごとにサーバーへ知らせる (POST /v1/presence/desktop)。
 * - サーバーは、最後の操作から「止める時間」(利用者の設定、分) がたっていなければ、
 *   スマホへの通知を送らない。席を外して止める時間がたてば、スマホにも届く。
 * - 止める時間が 0 (オフ) なら、いつもスマホにも送る。
 */

/** 設定で選べる「止める時間」(分)。0 はオフ (いつもスマホにも送る)。 */
export const DESKTOP_QUIET_MINUTES_OPTIONS: readonly number[] = [
  0, 1, 3, 5, 10, 15, 30,
];

/** 保存していないときの止める時間 (分)。 */
export const DEFAULT_DESKTOP_QUIET_MINUTES = 5;

/** デスクトップ版が操作を知らせる間隔の目安 (ミリ秒)。 */
export const DESKTOP_PRESENCE_INTERVAL_MS = 60_000;

/** デスクトップ版が知らせる「最後の操作からの秒数」として受け付ける上限。 */
export const MAX_DESKTOP_IDLE_SECONDS = 24 * 60 * 60;

/** API の道筋 (Android アプリのリマインダーの受け口も使う)。 */
export const PRESENCE_DESKTOP_PATH = "/v1/presence/desktop";
export const PRESENCE_MOBILE_QUIET_PATH = "/v1/presence/mobile-quiet";

/** 保存した値を読む。null や知らない値は標準の値。 */
export function readDesktopQuietMinutes(value: unknown): number {
  return typeof value === "number" &&
    DESKTOP_QUIET_MINUTES_OPTIONS.includes(value)
    ? value
    : DEFAULT_DESKTOP_QUIET_MINUTES;
}

/**
 * いまスマホへの通知を止めるか。最後の操作 (activeAt) から minutes 分たっていなければ止める。
 * 時計のずれで activeAt が少し先になっていても、止める扱いにする。
 */
export function isMobileQuiet(input: {
  activeAt: Date | number | null | undefined;
  minutes: number;
  now: number;
}): boolean {
  if (!input.activeAt || input.minutes <= 0) return false;
  const at =
    typeof input.activeAt === "number"
      ? input.activeAt
      : input.activeAt.getTime();
  if (!Number.isFinite(at)) return false;
  return input.now - at < input.minutes * 60_000;
}

/**
 * スマホ (やタブレット) のブラウザーの User-Agent か。Web Push の送り先のうち、
 * デスクトップ版を使っている間に止めるものを見分ける。分からないもの (null) はスマホではない扱い。
 * iPadOS の Safari はパソコンの Mac と同じ User-Agent を名乗るので、見分けられない。
 */
export function isMobileUserAgent(
  userAgent: string | null | undefined,
): boolean {
  if (!userAgent) return false;
  return /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle|Opera Mini|IEMobile/i.test(
    userAgent,
  );
}
