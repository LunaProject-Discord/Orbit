/**
 * 本文の文字の中の URL とメールアドレスを見つけて、リンクにする。
 *
 * テキストのメールは、そのままではリンクが 1 つも無い。HTML のメールでも、テキストを HTML に
 * 包んだだけのもの (Exchange が変換したものなど) は、URL が <a> になっていないことがある。
 * そこで、表示するときに次のものをリンクにする。
 *
 * - http:// / https:// / ftp:// で始まる URL (日本語のすぐ後ろに続くものも拾う)
 * - www. で始まるホスト名 (https:// を補う)
 * - メールアドレス (mailto: を付ける。前に mailto: と書いてあればそれも含める)
 *
 * URL の終わりは、空白と、URL に使えない文字 (< > " や日本語などの ASCII 以外) の手前。
 * そのうえで、文の区切りとして後ろに付いた句読点 (. , ; : ! ? ' " *) と、URL の中に対応する
 * 開きかっこが無い閉じかっこを外す (「(https://example.com/a_(b))」の最後の ) は外し、中の ) は残す)。
 * ASCII 以外の文字は URL に含めない (日本語の文がすぐ後ろに続くことが多いため)。
 * 日本語のドメイン名やパスをそのまま書いた URL は、ASCII の部分までがリンクになる。
 */

/** 本文の文字を、ふつうの文字とリンクに分けたもの。 */
export type LinkPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

/** URL に含める文字 (空白、制御文字、< > " ` { } | \ ^ と ASCII 以外を除く)。 */
const URL_CHARS = '[^\\s\\x00-\\x20<>"`{}|\\\\^\\x7f-\\uffff]';
const SCHEME_URL = `(?<![A-Za-z0-9+.-])(?:https?|ftp)://${URL_CHARS}+`;
const WWW_URL = `(?<![A-Za-z0-9._%+@/-])www\\.${URL_CHARS}+`;
const EMAIL =
  "(?<![A-Za-z0-9._%+-])(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\\.[A-Za-z]{2,63}(?![A-Za-z0-9-])";
const LINK_PATTERN = new RegExp(
  `(${SCHEME_URL})|(${WWW_URL})|(${EMAIL})`,
  "gi",
);

/** 後ろに付いていたら外す、文の区切りの記号。 */
const TRAILING_PUNCTUATION = /[.,;:!?'"*]$/;
const BRACKETS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** URL の後ろの、文の区切りと対応しない閉じかっこを外す。 */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (last === undefined) return url;
    if (TRAILING_PUNCTUATION.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    const open = BRACKETS[last];
    if (open) {
      const opens = url.split(open).length - 1;
      const closes = url.split(last).length - 1;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    return url;
  }
}

/** リンク先として使える URL か (ホスト名があり、URL として読めるもの)。 */
function validHref(href: string): boolean {
  try {
    const url = new URL(href);
    // ホスト名が空のもの (「https://.」など) は外す。末尾の ] は IPv6 のアドレス。
    return /[A-Za-z0-9\]]$/.test(url.hostname);
  } catch {
    return false;
  }
}

/** 見つけた文字に、リンク先を付ける。リンクにしないときは null。 */
function toLink(
  text: string,
  kind: "url" | "www" | "email",
): { text: string; href: string } | null {
  if (kind === "email") {
    const address = text.replace(/^mailto:/i, "");
    return { text, href: `mailto:${address}` };
  }
  const trimmed = trimUrl(text);
  if (kind === "www") {
    // 「www.」の後ろにホスト名の続きが無いものは外す。
    if (!/^www\.[A-Za-z0-9-]+\.[A-Za-z0-9-]/i.test(trimmed)) return null;
    const href = `https://${trimmed}`;
    return validHref(href) ? { text: trimmed, href } : null;
  }
  if (!/^[a-z]+:\/\/[^/?#]/i.test(trimmed)) return null;
  return validHref(trimmed) ? { text: trimmed, href: trimmed } : null;
}

/** 文字の中に、リンクにできそうなものがあるか (速く判定するための下調べ)。 */
export function mayContainLinks(text: string): boolean {
  return /:\/\/|www\.|@/i.test(text);
}

/** 文字を、ふつうの文字とリンクに分ける。リンクが無ければ 1 つの text だけを返す。 */
export function findLinks(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  if (!mayContainLinks(text)) {
    return text ? [{ kind: "text", text }] : [];
  }
  let last = 0;
  LINK_PATTERN.lastIndex = 0;
  for (
    let match = LINK_PATTERN.exec(text);
    match;
    match = LINK_PATTERN.exec(text)
  ) {
    const kind = match[1] ? "url" : match[2] ? "www" : "email";
    const link = toLink(match[0], kind);
    if (!link) continue;
    if (match.index > last) {
      parts.push({ kind: "text", text: text.slice(last, match.index) });
    }
    parts.push({ kind: "link", ...link });
    last = match.index + link.text.length;
    // 外した句読点やかっこの後ろから、続きを探す。
    LINK_PATTERN.lastIndex = last;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** リンクにしない要素 (すでにリンクのもの、フォームの部品、スクリプトなど)。 */
const SKIP_ELEMENTS = new Set([
  "a",
  "area",
  "button",
  "textarea",
  "select",
  "option",
  "script",
  "style",
  "noscript",
  "template",
  "title",
  "head",
  "svg",
  "math",
  "iframe",
  "object",
]);

/**
 * HTML の本文の中で、<a> になっていない URL とメールアドレスを <a> にする。
 * 書き換えるものが無ければ、元の文字列をそのまま返す。
 * 結果は本文の枠の <body> の中にそのまま入れられる形 (serialize で戻す)。
 */
export function linkifyHtml(
  html: string,
  serialize: (doc: Document) => string,
): string {
  if (typeof DOMParser === "undefined" || !mayContainLinks(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  if (!body) return html;
  const targets: { node: Text; parts: LinkPart[] }[] = [];
  const walker = doc.createTreeWalker(body, 0x4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const value = text.data;
    if (!mayContainLinks(value)) continue;
    let skip = false;
    for (
      let parent = text.parentElement;
      parent && parent !== body;
      parent = parent.parentElement
    ) {
      if (SKIP_ELEMENTS.has(parent.localName)) {
        skip = true;
        break;
      }
    }
    if (skip) continue;
    const parts = findLinks(value);
    if (parts.some((part) => part.kind === "link")) {
      targets.push({ node: text, parts });
    }
  }
  if (targets.length === 0) return html;
  for (const { node, parts } of targets) {
    const fragment = doc.createDocumentFragment();
    for (const part of parts) {
      if (part.kind === "text") {
        fragment.append(doc.createTextNode(part.text));
      } else {
        const anchor = doc.createElement("a");
        anchor.setAttribute("href", part.href);
        anchor.setAttribute("rel", "noopener noreferrer");
        anchor.textContent = part.text;
        fragment.append(anchor);
      }
    }
    node.replaceWith(fragment);
  }
  return serialize(doc);
}
