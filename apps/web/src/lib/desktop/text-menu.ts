/**
 * デスクトップ版 (Tauri) の右クリックメニュー。
 *
 * WebView (Windows の WebView2 など) が出す標準のメニューには「戻る」「最新の情報に更新」「印刷」
 * 「開発者ツール」など、アプリには要らない項目が並ぶ。デスクトップ版では標準のメニューを止め、
 * 文字を選んでいるとき・入力欄・リンクの上でだけ、アプリのメニュー
 * (components/desktop/text-context-menu.tsx) を出す。それ以外の場所では何も出さない。
 *
 * メール一覧やサイドバーのように独自の右クリックメニューを持つ場所は、
 * そちらが先に既定の動作を止めるので、ここでは何もしない。
 *
 * 文字を選んでいるときは「Google で検索」を出す。選んだ文字が URL やメールアドレスだけのときは、
 * 検索の代わりに、リンクの上と同じく「リンクを開く」を出す (リンクになっていない URL を開けるように)。
 * リンクの上で右クリックしたときも、検索は出さない。
 * ただし、リンクを無効にしている範囲 (迷惑メールの本文。LINKS_OFF_ATTRIBUTE を付ける) では、
 * 選んだ文字からはリンクを開かない。
 */

import { linkAccountOf } from "@/lib/external-links";
import { findLinks } from "@/lib/linkify";

/** 選んだ文字をリンクとして開かない範囲に付ける属性 (迷惑メールの本文など)。 */
export const LINKS_OFF_ATTRIBUTE = "data-orbit-links-off";

/** 右クリックした場所について、メニューに出す項目を決めるための情報。 */
export type TextMenuTarget = {
  /** 選んでいる文字。無ければ空文字。 */
  selectedText: string;
  /** 文字を入力できる欄 (input・textarea・contenteditable)。入力欄でなければ null。 */
  editable: EditableTarget | null;
  /** 外部へのリンクなどの URL。リンクの上でなければ null。 */
  linkUrl: string | null;
  /** 右クリックした文書。本文の枠 (iframe) の中のこともある。 */
  doc: Document;
  /** リンクがどのアカウントのものか (メール本文、予定)。分からなければ null。 */
  linkAccount?: string | null;
};

export type EditableTarget = {
  element: HTMLElement;
  /** 書き換えられない (読み取り専用) 欄。コピーとすべて選択だけを出す。 */
  readOnly: boolean;
  /** input / textarea で選んでいた範囲。メニューを押した後に選び直すために覚えておく。 */
  range: { start: number; end: number } | null;
};

/** 文字を入力する種類の input。チェックボックスやボタンなどは入力欄として扱わない。 */
const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "",
]);

type ElementLike = {
  nodeType?: number;
  tagName?: string;
  parentElement?: ElementLike | null;
  closest?: (selector: string) => ElementLike | null;
};

/** 本文の枠の中の要素は別の文書のものなので、instanceof ではなく形で確かめる。 */
function asElement(target: EventTarget | null): HTMLElement | null {
  const node = target as ElementLike | null;
  if (!node || typeof node.nodeType !== "number") return null;
  // 文字そのもの (Text) を右クリックしたときは、それを含む要素を見る。
  const element = node.nodeType === 1 ? node : (node.parentElement ?? null);
  return element && typeof element.closest === "function"
    ? (element as unknown as HTMLElement)
    : null;
}

function editableOf(element: HTMLElement): EditableTarget | null {
  const tag = element.tagName.toLowerCase();
  if (tag === "textarea" || tag === "input") {
    const field = element as HTMLInputElement | HTMLTextAreaElement;
    if (
      tag === "input" &&
      !TEXT_INPUT_TYPES.has((field.getAttribute("type") ?? "").toLowerCase())
    ) {
      return null;
    }
    let range: EditableTarget["range"] = null;
    try {
      // number などは選択範囲を読めない (例外になる)。
      if (field.selectionStart !== null && field.selectionEnd !== null) {
        range = { start: field.selectionStart, end: field.selectionEnd };
      }
    } catch {
      range = null;
    }
    return {
      element: field,
      readOnly: field.readOnly || field.disabled,
      range,
    };
  }
  const host = element.closest<HTMLElement>(
    '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
  );
  if (!host) return null;
  return { element: host, readOnly: false, range: null };
}

/** input / textarea で選んでいる文字。 */
function fieldSelection(editable: EditableTarget | null): string | null {
  if (!editable?.range) return null;
  const { element, range } = editable;
  if (!("value" in element)) return null;
  // パスワードの欄の文字はコピーさせない (ブラウザーの標準の動作と同じ)。
  if ((element.getAttribute("type") ?? "").toLowerCase() === "password") {
    return "";
  }
  return String(element.value).slice(range.start, range.end);
}

/**
 * 選んだ文字が、前後の空白を除いて 1 つの URL かメールアドレスだけなら、そのリンク先。
 * 「www.」で始まるものは https:// を補い、メールアドレスは mailto: にする (lib/linkify.ts と同じ規則)。
 */
export function selectionLink(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const parts = findLinks(trimmed);
  const only = parts.length === 1 ? parts[0] : undefined;
  return only?.kind === "link" && only.text === trimmed ? only.href : null;
}

/**
 * 右クリックした場所の情報。
 * linkOf はリンクの URL を返す関数 (外部へのリンクだけを対象にするかどうかは呼ぶ側が決める)。
 * urlOf を渡すと、選んだ文字が URL のときにも、それを urlOf に通した URL をリンクとして扱う
 * (null を返したものは開かない)。
 */
export function describeTextMenuTarget(
  target: EventTarget | null,
  doc: Document,
  linkOf: (target: EventTarget | null) => string | null,
  urlOf?: (href: string) => string | null,
): TextMenuTarget {
  const element = asElement(target);
  const editable = element ? editableOf(element) : null;
  const selectedText =
    fieldSelection(editable) ?? doc.getSelection()?.toString() ?? "";
  let linkUrl: string | null = null;
  if (!editable) {
    linkUrl = linkOf(target);
    if (!linkUrl && urlOf && !element?.closest(`[${LINKS_OFF_ATTRIBUTE}]`)) {
      const href = selectionLink(selectedText);
      linkUrl = href ? urlOf(href) : null;
    }
  }
  return {
    selectedText,
    editable,
    linkUrl,
    doc,
    linkAccount: linkUrl ? linkAccountOf(element ?? doc) : null,
  };
}

/** 検索に使う文字。空白をまとめ、長すぎるものは切る (URL が長くなりすぎないように)。 */
export function searchQuery(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 500).join("");
}

/** 選んだ文字を Google で検索する URL。 */
export function googleSearchUrl(text: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(searchQuery(text))}`;
}

/** メニューに出す項目。 */
export type TextMenuItem =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll"
  | "emoji"
  | "openLink"
  | "copyLink"
  | "searchWeb";

/** 出す項目の並び。null は区切り線。何も出さないときは空の配列。 */
export function textMenuItems(target: TextMenuTarget): (TextMenuItem | null)[] {
  const items: (TextMenuItem | null)[] = [];
  const hasSelection = target.selectedText.length > 0;
  // 空白だけを選んでいるときと、リンク (リンクの上、または選んだ文字が URL やメールアドレスだけ) の
  // ときは、検索を出さない (リンクを無効にしている迷惑メールの本文で URL を選んだときも同じ)。
  const searchable =
    searchQuery(target.selectedText).length > 0 &&
    !target.linkUrl &&
    selectionLink(target.selectedText) === null;
  if (target.editable) {
    if (!target.editable.readOnly) items.push("undo", "redo", null, "cut");
    items.push("copy");
    if (!target.editable.readOnly) items.push("paste");
    items.push(null, "selectAll");
    if (searchable) items.push(null, "searchWeb");
    // 絵文字を選ぶ画面を開き、選んだ絵文字を右クリックした位置に入れる。
    if (!target.editable.readOnly) items.push(null, "emoji");
    return items;
  }
  if (target.linkUrl) items.push("openLink", "copyLink");
  if (hasSelection) {
    if (items.length > 0) items.push(null);
    items.push("copy");
    if (searchable) items.push("searchWeb");
  }
  return items;
}

/** 選んでいる文字が無いと押せない項目。 */
export function needsSelection(item: TextMenuItem): boolean {
  return item === "cut" || item === "copy";
}

/**
 * 右クリックされたら呼ぶ関数。座標はいちばん外側の画面の中での位置。
 * メニューを出す部品が登録する。
 */
type Opener = (target: TextMenuTarget, x: number, y: number) => void;

let opener: Opener | null = null;

export function setTextMenuOpener(next: Opener | null): void {
  opener = next;
}

/**
 * 文書の右クリックを受け取り、標準のメニューの代わりにアプリのメニューを出す。
 * frame を渡すと、その枠 (本文の iframe) の位置の分だけ座標をずらす。
 * urlOf は describeTextMenuTarget と同じ (選んだ文字の URL を開くかどうか)。戻り値の関数で解除する。
 */
export function attachTextMenu(
  doc: Document,
  linkOf: (target: EventTarget | null) => string | null,
  frame?: HTMLIFrameElement,
  urlOf?: (href: string) => string | null,
): () => void {
  const onContextMenu = (event: MouseEvent) => {
    // 一覧やサイドバーの独自のメニューが受け取った右クリック。
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!opener) return;
    const target = describeTextMenuTarget(event.target, doc, linkOf, urlOf);
    if (textMenuItems(target).length === 0) return;
    const offset = frame?.getBoundingClientRect();
    // 本文を拡大している (枠に transform が掛かっている) ときは、その倍率も掛ける。
    const scale =
      frame && offset && frame.offsetWidth > 0
        ? offset.width / frame.offsetWidth
        : 1;
    opener(
      target,
      event.clientX * scale + (offset?.left ?? 0),
      event.clientY * scale + (offset?.top ?? 0),
    );
  };
  doc.addEventListener("contextmenu", onContextMenu);
  return () => doc.removeEventListener("contextmenu", onContextMenu);
}
