/**
 * メール本文の文書 (本文の枠の中) を、アプリの側から安全に扱えるようにする。
 *
 * 本文の枠ではスクリプトは動かないが、アプリの側は枠の文書 (contentDocument) を直接読む。
 * HTML には、要素の name / id がそのまま文書のプロパティになる仕組みがあり、メールに
 * <img name="body"> のような要素があると doc.body などが要素に置き換わって、表示の処理が止まる。
 * また、リンクの target="_self" は、枠の中に相手のサイトをそのまま表示させる。
 * どちらも読み込みのたびにここで外す。
 */

/** name / id が文書のプロパティになる要素。 */
const NAMED_ON_DOCUMENT = "img, form, embed, object, iframe";

/**
 * 枠の文書に対する呼び出しは、文書のプロパティを経由せず、プロトタイプのメソッドを直接使う
 * (プロパティのほうは、メールの要素に置き換えられているかもしれない)。
 */
function queryAll(doc: Document, selector: string): Element[] {
  return Array.from(
    Document.prototype.querySelectorAll.call(
      doc,
      selector,
    ) as NodeListOf<Element>,
  );
}

/** 文書のプロパティと同じ名前か (body、URL、addEventListener など)。 */
function shadowsDocument(name: string | null): boolean {
  return name !== null && name !== "" && name in Document.prototype;
}

export function hardenBodyDocument(doc: Document): void {
  for (const element of queryAll(doc, NAMED_ON_DOCUMENT)) {
    if (shadowsDocument(element.getAttribute("name"))) {
      element.removeAttribute("name");
    }
    if (shadowsDocument(element.getAttribute("id"))) {
      element.removeAttribute("id");
    }
  }
  // リンクとフォームは、必ず新しいタブ (アプリでは既定のブラウザー) で開く。
  for (const element of queryAll(
    doc,
    "a[target], area[target], form[target], base[target]",
  )) {
    if (element.getAttribute("target") !== "_blank") {
      element.setAttribute("target", "_blank");
    }
  }
}

type ClosestLike = { closest?: (selector: string) => unknown };

/** クリックされた場所が、押すと移動するリンクの中か。本文の枠の中の要素なので形で確かめる。 */
export function isInsideLink(target: EventTarget | null): boolean {
  const element = target as ClosestLike | null;
  if (typeof element?.closest !== "function") return false;
  return element.closest("a[href], area[href]") != null;
}
