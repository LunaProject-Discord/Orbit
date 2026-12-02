import {
  cssUrls,
  isKnownTrackerUrl,
  normalizeImageUrl,
  srcsetUrls,
} from "@orbit/core/remote-images";

/**
 * 本文の HTML から、開封を知らせる追跡用の画像を外す (外部の画像の設定 auto / confirm で表示するとき)。
 *
 * 外すのは次のもの:
 * 1. サーバーがフィルタリングリストと照合して当たった URL (MessageDetail.imageCheck.blocked)。
 * 2. メール配信サービスの開封確認の URL (isKnownTrackerUrl)。
 * 3. 1x1 のような小さな画像や、見えないようにした画像 (img と input type=image だけ)。
 * 1 と 2 は、画像として読み込まれうる場所 (img の src / srcset、picture の source、background 属性、
 * video の poster、SVG の image、style 属性と <style> の url()) のすべてに当てる。
 *
 * 本文は DOMParser で読む (この文書は画像を読み込まない)。外すものが無ければ、元の文字列をそのまま返す。
 */

export type TrackingFilterResult = {
  /** 追跡用の画像を外した本文。外すものが無ければ、渡した文字列そのもの。 */
  html: string;
  /** 外した画像の数。 */
  removed: number;
};

/** 祖先をたどって、見えないようにしてあるかを調べる段数。 */
const HIDDEN_ANCESTOR_DEPTH = 3;

/** 小さな画像とみなす大きさ (px)。 */
const TINY = 3;

/** cssUrls と同じ形の url(...)。置き換える場所を知るために使う。 */
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;

/** 追跡用の画像を外す。blocked は imageCheck.blocked (normalizeImageUrl を通した URL)。 */
export function filterTrackingImages(
  html: string,
  blocked: readonly string[] = [],
): TrackingFilterResult {
  if (typeof DOMParser === "undefined") return { html, removed: 0 };
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blockedSet = new Set(blocked);
  /** 1 と 2 に当たる URL か。 */
  const isTracker = (raw: string | null): boolean => {
    if (!raw) return false;
    const url = normalizeImageUrl(raw);
    return url !== null && (blockedSet.has(url) || isKnownTrackerUrl(url));
  };
  const anyTracker = (srcset: string | null) =>
    srcset !== null && srcsetUrls(srcset).some(isTracker);
  /** メール側のスタイルが、見えなくした要素を !important で見えるようにしうるか。 */
  const overridable = [...doc.querySelectorAll("style")].some((style) =>
    /(?:display|visibility|opacity)\s*:[^;}]*!important/i.test(
      style.textContent ?? "",
    ),
  );
  let removed = 0;

  // img (と input type=image) は、URL か形で判定し、src と srcset を取り除く (要素は残す)。
  for (const element of doc.querySelectorAll("img, input")) {
    if (
      element.localName === "input" &&
      element.getAttribute("type")?.trim().toLowerCase() !== "image"
    ) {
      continue;
    }
    const src = element.getAttribute("src");
    const srcset =
      element.localName === "img" ? element.getAttribute("srcset") : null;
    const remote =
      (src !== null && normalizeImageUrl(src) !== null) ||
      (srcset !== null &&
        srcsetUrls(srcset).some((url) => normalizeImageUrl(url) !== null));
    if (!remote) continue;
    if (
      isTracker(src) ||
      anyTracker(srcset) ||
      isTinyImage(element) ||
      isHiddenImage(element, overridable)
    ) {
      element.removeAttribute("src");
      element.removeAttribute("srcset");
      removed += 1;
    }
  }
  // picture の source。外すと、picture の中の img か、ほかの source が使われる。
  for (const source of doc.querySelectorAll("picture > source[srcset]")) {
    if (anyTracker(source.getAttribute("srcset"))) {
      source.removeAttribute("srcset");
      removed += 1;
    }
  }
  // 画像として読み込まれる属性。
  const attributes: readonly (readonly [selector: string, name: string])[] = [
    ["[background]", "background"],
    ["video[poster]", "poster"],
  ];
  for (const [selector, name] of attributes) {
    for (const element of doc.querySelectorAll(selector)) {
      if (isTracker(element.getAttribute(name))) {
        element.removeAttribute(name);
        removed += 1;
      }
    }
  }
  // SVG の image (HTML の中の <image> は img になるので、SVG の中のものだけが残る)。
  for (const image of doc.querySelectorAll("image")) {
    let hit = false;
    for (const name of ["href", "xlink:href"]) {
      if (isTracker(image.getAttribute(name))) {
        image.removeAttribute(name);
        hit = true;
      }
    }
    if (hit) removed += 1;
  }
  // style 属性と <style> の url()。当たった url() だけを空にする。
  const clean = (css: string): string | null => {
    if (!cssUrls(css).some(isTracker)) return null;
    return css.replace(CSS_URL, (whole, double, single, bare) => {
      if (!isTracker(double ?? single ?? bare ?? "")) return whole;
      removed += 1;
      return 'url("")';
    });
  };
  for (const element of doc.querySelectorAll("[style]")) {
    const next = clean(element.getAttribute("style") ?? "");
    if (next !== null) element.setAttribute("style", next);
  }
  for (const style of doc.querySelectorAll("style")) {
    const next = clean(style.textContent ?? "");
    if (next !== null) style.textContent = next;
  }

  if (removed === 0) return { html, removed: 0 };
  return { html: serializeForBody(doc), removed };
}

/**
 * 書き換えた文書を、本文の枠の <body> の中にそのまま入れられる文字列に戻す。
 * 元の HTML を <body> の中に入れたとき、メール側の <html …> と <body …> の属性は外側の要素に
 * 合流し、<head> の中身 (<style> など) は body の中に入る。それと同じ結果になる形にする。
 */
export function serializeForBody(doc: Document): string {
  const startTag = (element: Element) => {
    const copy = element.cloneNode(false) as Element;
    return copy.outerHTML.replace(/<\/[^>]+>$/, "");
  };
  const root = doc.documentElement;
  const head = doc.head?.innerHTML ?? "";
  const body = doc.body;
  return [
    root.attributes.length > 0 ? startTag(root) : "",
    body && body.attributes.length > 0 ? startTag(body) : "",
    head,
    body?.innerHTML ?? "",
  ].join("");
}

type Length = number | "other" | undefined;

/** 幅や高さの指定を読む。px (単位なしを含む) なら数、それ以外の指定 (% など) は other。 */
function readLength(value: string | null | undefined): Length {
  if (value === null || value === undefined) return undefined;
  const text = value.trim().toLowerCase();
  if (text === "") return undefined;
  const match = /^(\d+(?:\.\d+)?)(?:px)?(?:\s*!important)?$/.exec(text);
  return match ? Number(match[1]) : "other";
}

/** inline style の 1 つの指定の値 (最後のもの)。 */
function styleValue(element: Element, property: string): string | undefined {
  const style = element.getAttribute("style");
  if (!style) return undefined;
  let found: string | undefined;
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    if (part.slice(0, colon).trim().toLowerCase() === property) {
      found = part.slice(colon + 1).trim();
    }
  }
  return found;
}

/**
 * 1x1 のような小さな画像か。幅と高さが両方とも 3px 以下か、片方が 1px 以下でもう片方の指定が無い。
 * inline style の指定は、属性より優先する (CSS と同じ)。幅 100% で高さ 1 の区切り線のような画像は外さない。
 */
function isTinyImage(element: Element): boolean {
  const width =
    readLength(styleValue(element, "width")) ??
    readLength(element.getAttribute("width"));
  const height =
    readLength(styleValue(element, "height")) ??
    readLength(element.getAttribute("height"));
  const small = (value: Length, limit: number) =>
    typeof value === "number" && value <= limit;
  if (small(width, TINY) && small(height, TINY)) return true;
  return (
    (small(width, 1) && height === undefined) ||
    (small(height, 1) && width === undefined)
  );
}

/** inline style や hidden 属性で、見えないようにしてあるか。 */
function hiddenByMarkup(element: Element, overridable: boolean): boolean {
  if (element.hasAttribute("hidden")) return true;
  // メール側のスタイルで見えるようにしうる要素 (スマホ向けの部分など) は、見えないものと決めない。
  if (
    overridable &&
    (element.hasAttribute("class") || element.hasAttribute("id"))
  ) {
    return false;
  }
  const value = (property: string) =>
    styleValue(element, property)
      ?.replace(/\s*!important$/i, "")
      .trim()
      .toLowerCase();
  const opacity = value("opacity");
  return (
    value("display") === "none" ||
    value("visibility") === "hidden" ||
    (opacity !== undefined && opacity !== "" && Number(opacity) === 0)
  );
}

/** 自分か、近い祖先が見えないようにしてある画像か。 */
function isHiddenImage(element: Element, overridable: boolean): boolean {
  let node: Element | null = element;
  for (let depth = 0; node && depth <= HIDDEN_ANCESTOR_DEPTH; depth += 1) {
    if (node.localName === "body" || node.localName === "html") break;
    if (hiddenByMarkup(node, overridable)) return true;
    node = node.parentElement;
  }
  return false;
}
