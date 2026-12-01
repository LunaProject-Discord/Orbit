import type { RemoteImageMode } from "@orbit/core/remote-images";

/**
 * メール 1 通の外部の画像を、どこまで表示するか。
 * - none: 外部の画像を読み込まない (本文の枠の CSP は img-src data:)。
 * - filtered: 読み込むが、追跡用と判定した画像は本文から外す (CSP は data: https:)。
 * - all: すべて読み込む。
 */
export type ImageLevel = "none" | "filtered" | "all";

const ORDER: Record<ImageLevel, number> = { none: 0, filtered: 1, all: 2 };

/** 高いほうの段階。 */
export function higherImageLevel(a: ImageLevel, b: ImageLevel): ImageLevel {
  return ORDER[a] >= ORDER[b] ? a : b;
}

export type ImageLevelInput = {
  /** 外部の画像の設定。 */
  mode: RemoteImageMode;
  /** メール自身が迷惑メールのフォルダにあるか。 */
  junk: boolean;
  /** 差出人が「画像を常に表示する差出人」に当たるか。 */
  senderAllowed: boolean;
  /** 差出人の確認 (senderCheck) に警告があるか。 */
  senderWarned: boolean;
};

/**
 * メールを開いたときの段階。
 * - all の設定: all。
 * - auto: 迷惑メールのフォルダのメールは none、それ以外は filtered。
 * - confirm: 許可した差出人で、迷惑メールのフォルダになく、差出人の確認に警告が無ければ filtered。
 *   それ以外は none (From は偽装できるので、警告のあるメールでは許可を使わない)。
 */
export function initialImageLevel({
  mode,
  junk,
  senderAllowed,
  senderWarned,
}: ImageLevelInput): ImageLevel {
  if (mode === "all") return "all";
  if (junk) return "none";
  if (mode === "auto") return "filtered";
  return senderAllowed && !senderWarned ? "filtered" : "none";
}

/**
 * none から「このメールの画像を表示」を押した後に、今後も表示するかを聞くか。
 * confirm の設定で、迷惑メールでなく、警告が無く、差出人のアドレスがあり、まだ許可していないときだけ。
 */
export function shouldAskToRemember({
  mode,
  junk,
  senderAllowed,
  senderWarned,
  address,
}: ImageLevelInput & { address: string | null | undefined }): boolean {
  return (
    mode === "confirm" && !junk && !senderWarned && !senderAllowed && !!address
  );
}
