import { serializeForBody } from "@/lib/tracking-images";

/**
 * 迷惑メールの本文のリンクを無効にする (押しても開かない)。
 *
 * - a / area (SVG の a を含む) の href と xlink:href を外し、元の URL を data-orbit-link と title に移す。
 *   URL はポインターを合わせると title で見え、押したときはアプリの側が data-orbit-link を読んで知らせる。
 * - 自動で開く仕組み (meta refresh) は、本文の枠の CSP とは別に効くので外す。
 * - フォームは本文の枠の sandbox (allow-forms なし) で送信できないので、そのままにする。
 *
 * 本文は DOMParser で読む (この文書は画像などを読み込まない)。無効にするものが無ければ、元の文字列をそのまま返す。
 */

export type DisabledLinksResult = {
  /** リンクを無効にした本文。無効にするものが無ければ、渡した文字列そのもの。 */
  html: string;
  /** 無効にしたリンクの数。 */
  disabled: number;
};

/** 無効にしたリンクに付ける属性 (元の URL)。 */
export const DISABLED_LINK_ATTRIBUTE = "data-orbit-link";

const XLINK = "http://www.w3.org/1999/xlink";

export function disableLinks(html: string): DisabledLinksResult {
  if (typeof DOMParser === "undefined") return { html, disabled: 0 };
  const doc = new DOMParser().parseFromString(html, "text/html");
  let disabled = 0;
  let changed = false;
  for (const element of doc.querySelectorAll("a, area")) {
    const href =
      element.getAttribute("href") ?? element.getAttributeNS(XLINK, "href");
    if (href === null) continue;
    element.removeAttribute("href");
    element.removeAttributeNS(XLINK, "href");
    for (const name of ["target", "ping", "download"]) {
      element.removeAttribute(name);
    }
    const url = href.trim();
    changed = true;
    // ページ内の移動 (#…) や空のリンクは、外へ出ないので数えないが、押せないことは同じにする。
    if (url === "" || url.startsWith("#")) continue;
    element.setAttribute(DISABLED_LINK_ATTRIBUTE, url);
    element.setAttribute("title", url);
    disabled += 1;
  }
  for (const meta of doc.querySelectorAll("meta[http-equiv]")) {
    if (meta.getAttribute("http-equiv")?.trim().toLowerCase() === "refresh") {
      meta.remove();
      changed = true;
    }
  }
  if (!changed) return { html, disabled: 0 };
  return { html: serializeForBody(doc), disabled };
}

/** 無効にしたリンクの見た目。押せないことが分かるよう、点線の下線と矢印以外のカーソルにする。 */
export const DISABLED_LINK_STYLE = `[${DISABLED_LINK_ATTRIBUTE}]{text-decoration:underline dotted!important;cursor:not-allowed}`;

type ClosestLike = {
  closest?: (
    selector: string,
  ) => { getAttribute?: (name: string) => string | null } | null;
};

/** クリックされた場所を含む、無効にしたリンクの元の URL。本文の枠の中の要素なので形で確かめる。 */
export function disabledLinkOf(target: EventTarget | null): string | null {
  const element = target as ClosestLike | null;
  if (typeof element?.closest !== "function") return null;
  const link = element.closest(`[${DISABLED_LINK_ATTRIBUTE}]`);
  const url = link?.getAttribute?.(DISABLED_LINK_ATTRIBUTE);
  return typeof url === "string" && url !== "" ? url : null;
}
