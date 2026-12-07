/**
 * 本文 (作成画面・署名) のリンクの行き先の決まり。
 *
 * - 残してよいのは http(s) / mailto / tel だけ (javascript: などは外す)。
 * - 以前の作成画面は、リンク先に「tel:…」と入れても前に https:// を付けてしまっていた
 *   (https://tel:…)。保存済みの署名や下書きに残っているので、送る前に直す。
 */

const SAFE_HREF = /^(?:https?:|mailto:|tel:)/i;

/** https:// を誤って付けられた mailto: / tel: を元に戻す。 */
export function repairHref(href: string): string {
  return href.trim().replace(/^https?:\/\/(?=(?:mailto|tel):)/i, "");
}

/** 本文に残してよいリンク先なら、直したものを返す。残せないなら null。 */
export function safeHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const repaired = repairHref(href);
  return SAFE_HREF.test(repaired) ? repaired : null;
}

/** 電話番号らしい入力か (数字が 5 桁以上で、数字・空白・+-().・だけ)。 */
function looksLikePhone(text: string): boolean {
  return /^\+?[\d\s().-]+$/.test(text) && (text.match(/\d/g)?.length ?? 0) >= 5;
}

/**
 * リンクの入力欄に書かれた値を、リンク先にする。
 * スキームがあればそのまま (tel: は空白などを除く)、電話番号なら tel:、
 * メールアドレスなら mailto:、それ以外は https:// を補う。
 */
export function linkHrefFromInput(input: string): string {
  const raw = repairHref(input);
  if (!raw) return "";
  const tel = /^tel:([\s\S]*)$/i.exec(raw);
  if (tel) return `tel:${(tel[1] ?? "").replace(/[\s().-]/g, "")}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^:]+:\d/.test(raw)) return raw;
  if (looksLikePhone(raw)) return `tel:${raw.replace(/[\s().-]/g, "")}`;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(raw)) return `mailto:${raw}`;
  return `https://${raw}`;
}
