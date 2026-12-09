import type { ImageLevel } from "@/lib/remote-image-level";

/**
 * メールを開いたときに外部の画像をどこまで表示したか (メールの ID ごと)。
 * 返信・転送で元のメールを見た目のまま引用するとき、作成画面で画像を読み込むかを決めるのに使う。
 * 開いていないメール (通知からの返信など) は分からないので、読み込まない側に倒す。
 */
const levels = new Map<string, ImageLevel>();
const LIMIT = 200;

export function rememberImageLevel(messageId: string, level: ImageLevel) {
  levels.delete(messageId);
  levels.set(messageId, level);
  if (levels.size > LIMIT) {
    const oldest = levels.keys().next().value;
    if (oldest !== undefined) levels.delete(oldest);
  }
}

/** 作成画面で、引用した外部の画像を読み込んでよいか。 */
export function quoteLoadsImages(messageId: string): boolean {
  const level = levels.get(messageId);
  return level !== undefined && level !== "none";
}

export function resetImageLevelsForTest() {
  levels.clear();
}
