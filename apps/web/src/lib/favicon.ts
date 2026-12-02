/**
 * タブのアイコン (ファビコン) の置き場と、読み込み直後に決めるスクリプト。
 * layout.tsx (サーバーで描く) から使うので、React のフックは置かない (切り替えは lib/page-title.ts)。
 */

/** 画面のアプリ。orbit は製品名の付かない Orbit 全体 (ログイン、管理画面など)。 */
export type PageBrand = "mail" | "calendar" | "orbit";

export const FAVICON_SVG_ID = "favicon-svg";
export const FAVICON_PNG_ID = "favicon-png";

/** ファビコンの置き場 (apps/web/public/icons)。 */
export function faviconHref(brand: PageBrand, kind: "svg" | "png"): string {
  return `/icons/favicon-${brand}.${kind}`;
}

/**
 * URL のパスから、読み込み直後に出すアプリを決める。FAVICON_SCRIPT にそのまま埋め込むので、
 * ほかの値や関数を参照しない。
 * - /calendar … カレンダー
 * - ログイン・パスワードの再設定・招待・新規登録・接続先サーバー・管理画面・OAuth の戻り先 … Orbit
 * - それ以外 (/mail、/settings、/contacts、/、古い形の /accounts/… など、Home が受けるパス) … メール
 */
export function brandForPath(pathname: string): PageBrand {
  const first = pathname.split("/")[1] || "";
  if (first === "calendar") return "calendar";
  const orbit = [
    "login",
    "forgot-password",
    "reset-password",
    "invite",
    "signup",
    "server",
    "admin",
    "oauth",
  ];
  return orbit.indexOf(first) >= 0 ? "orbit" : "mail";
}

/**
 * タブのアイコンの link を、URL のパスに合わせて head に入れるスクリプト (head の先頭近くに置く)。
 * link を React で描くと、React は読み込み後に同じ href の link を探し、見つからなければ既定の href の
 * link を足してしまう (このスクリプトが href を書き換えた後では見つからない)。そこで link はこの
 * スクリプトだけが作り、React には描かせない (React は head に後から入った要素をそのままにする)。
 * SVG を使えないブラウザー用に PNG も入れ、SVG を後に置く (使えるブラウザーは SVG を選ぶ)。
 * JavaScript が動かないときは、ブラウザーが既定で取りに来る /favicon.ico (Mail) になる。
 */
export const FAVICON_SCRIPT = `(function(){try{var b=(${brandForPath.toString()})(location.pathname);var a=function(id,type,ext,sizes){var l=document.createElement("link");l.setAttribute("id",id);l.setAttribute("rel","icon");l.setAttribute("type",type);if(sizes)l.setAttribute("sizes",sizes);l.setAttribute("href","/icons/favicon-"+b+"."+ext);document.head.appendChild(l)};a(${JSON.stringify(FAVICON_PNG_ID)},"image/png","png","48x48");a(${JSON.stringify(FAVICON_SVG_ID)},"image/svg+xml","svg")}catch(e){}})();`;
