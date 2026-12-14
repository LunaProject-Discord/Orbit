/**
 * アプリ (スマホアプリ、デスクトップ版) の中で、外部へのリンクを OS の既定のブラウザーで開く。
 *
 * ブラウザーで開いた Web 版では、リンクは新しいタブで開くので何もしなくてよい。
 * アプリの WebView には「新しいタブ」が無く、次のようになる。
 *
 * - Android: 新しいウィンドウを開く操作は、いちばん外側の画面の移動に置き換わる。
 *   メール本文の枠 (sandbox 付きの iframe) からは外側の画面を移動できないので、押しても何も起きない。
 * - デスクトップ版: 新しいウィンドウの要求をアプリ側で受けてブラウザーへ渡しているが、
 *   OS ごとの WebView の違いに左右される。
 *
 * そこで、リンクのクリックをこのアプリの側で受け取り、いちばん外側の画面から外部の URL へ移動する。
 * 外部の URL への移動は、アプリ側 (Capacitor の launchIntent、Tauri の on_navigation) が止めて、
 * 既定のブラウザーやメールソフトへ渡す (Google / Microsoft のログイン画面を開くのと同じ道筋)。
 */

import { invokeDesktop, isDesktopApp } from "@/lib/desktop/app";
import {
  appLinkProfileChoice,
  linkOpenArgs,
  linkProfileChoice,
} from "@/lib/link-profiles";
import { isNativeApp } from "@/lib/native/app";
import { peekSidebar } from "@/lib/offline";

/**
 * リンクがどのアカウントのものかを示す属性。メールの本文 (article) や予定の詳細に付け、
 * デスクトップ版ではそのアカウントに選んだブラウザーのプロファイルで開く (lib/link-profiles.ts)。
 */
export const LINK_ACCOUNT_ATTRIBUTE = "data-link-account";

type NodeLike = {
  closest?: (
    selector: string,
  ) => { getAttribute?: (name: string) => string | null } | null;
  parentElement?: NodeLike | null;
  ownerDocument?: { defaultView?: { frameElement?: unknown } | null } | null;
  defaultView?: { frameElement?: unknown } | null;
};

/**
 * 要素 (または文書) を含む範囲の、リンクのアカウント ID。本文の枠 (iframe) の中なら枠の外をたどる。
 * 見つからなければ null。
 */
export function linkAccountOf(node: unknown): string | null {
  let current = node as NodeLike | null;
  for (let depth = 0; current && depth < 4; depth++) {
    // 文書なら、その文書を表示している枠 (iframe) から探す。
    if (typeof current.closest !== "function") {
      const view = current.defaultView ?? current.ownerDocument?.defaultView;
      current = (view?.frameElement as NodeLike | null | undefined) ?? null;
      continue;
    }
    const value = current
      .closest(`[${LINK_ACCOUNT_ATTRIBUTE}]`)
      ?.getAttribute?.(LINK_ACCOUNT_ATTRIBUTE);
    if (value) return value;
    current =
      (current.ownerDocument?.defaultView?.frameElement as
        | NodeLike
        | null
        | undefined) ?? null;
  }
  return null;
}

/** アカウントのアドレス (端末に控えてあるアカウントの一覧から)。 */
function accountAddress(accountId: string): string | null {
  try {
    return (
      peekSidebar()?.accounts.find((account) => account.id === accountId)
        ?.email ?? null
    );
  } catch {
    return null;
  }
}

/** リンクのクリックをアプリの側で受け取って、外のブラウザーへ渡す必要があるか。 */
export function handlesExternalLinks(): boolean {
  return isNativeApp() || isDesktopApp();
}

/**
 * 外のブラウザーやメールソフトで開く URL か。
 * このアプリ自身の画面 (同じオリジン) と、http(s) / mailto / tel 以外は対象にしない。
 */
export function externalUrl(href: string, appOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === "mailto:" || url.protocol === "tel:") return url.href;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.origin === appOrigin ? null : url.href;
}

type LinkLike = { href?: unknown };
type ClosestLike = { closest?: (selector: string) => LinkLike | null };

/**
 * クリックされた場所を含むリンクの、外部の URL。外部へのリンクでなければ null。
 * 本文の枠の中の要素は別の文書のものなので、instanceof ではなく形で確かめる。
 */
export function externalLinkOf(
  target: EventTarget | null,
  appOrigin: string,
): string | null {
  const element = target as ClosestLike | null;
  if (typeof element?.closest !== "function") return null;
  const link = element.closest("a[href], area[href]");
  return typeof link?.href === "string"
    ? externalUrl(link.href, appOrigin)
    : null;
}

/**
 * 文書の中のリンクのクリックを受け取り、外部へのリンクなら open へ渡す。
 * アプリの画面にも、メール本文の枠の中の文書にも使う。戻り値で解除する。
 */
export function interceptExternalLinks(
  doc: Document,
  open: (url: string, accountId: string | null) => void = openExternally,
  appOrigin: string = window.location.origin,
): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const url = externalLinkOf(event.target, appOrigin);
    if (!url) return;
    event.preventDefault();
    open(url, linkAccountOf(event.target));
  };
  doc.addEventListener("click", onClick);
  return () => doc.removeEventListener("click", onClick);
}

/**
 * 外部の URL を既定のブラウザーで開く。
 *
 * デスクトップ版では、アプリ側のコマンド (open_external_url) に直接渡す。画面を移動させて
 * on_navigation で止める道筋だと、http:// の URL は WebView2 が先に https:// へ切り替えようとし、
 * 相手が対応していないと「このサイトでは、安全な接続がサポートされていません」の警告を出すため。
 * コマンドが無い古いアプリと、スマホアプリでは、いちばん外側の画面から外部の URL へ移動する
 * (アプリ側が止めて、既定のブラウザーで開く)。
 *
 * accountId を渡すと、デスクトップ版ではそのアカウントに選んだブラウザーのプロファイルで開く
 * (自動なら同じアドレスでサインインしているプロファイル。無ければ既定のブラウザー)。
 * アカウントで選んでいないときと、accountId が無いときは、アプリ全体の設定に従う。
 */
export function openExternally(
  url: string,
  accountId: string | null = null,
  invoke: typeof invokeDesktop = invokeDesktop,
  navigate: (url: string) => void = (to) => window.location.assign(to),
): void {
  if (!isDesktopApp()) {
    navigate(url);
    return;
  }
  // アカウントに結び付かないリンクは、アプリ全体の設定で開く。
  const args = accountId
    ? linkOpenArgs(linkProfileChoice(accountId), accountAddress(accountId))
    : linkOpenArgs(appLinkProfileChoice(), null);
  void invoke<boolean>("open_external_url", { url, ...args }).then((opened) => {
    if (opened !== true) navigate(url);
  });
}
